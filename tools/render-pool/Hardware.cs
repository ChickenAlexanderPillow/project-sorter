using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;

namespace Pepper.RenderPool;

record Observation(Metrics Metrics, string Adobe, long SampledAt, double? Gpu = null);
sealed class Hardware
{
    [StructLayout(LayoutKind.Sequential)]
    struct MemoryStatus
    {
        public uint Size, Load;
        public ulong Total, Available, PageTotal, PageAvailable, VirtualTotal, VirtualAvailable, Extended;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool GetSystemTimes(out long idle, out long kernel, out long user);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool GlobalMemoryStatusEx(ref MemoryStatus value);

    static readonly Observation Unavailable = new(new(null, null, null, "observed", "metrics-unavailable"), "unknown", 0);
    Observation current = Unavailable;
    public Observation Current
    {
        get
        {
            var sample = Volatile.Read(ref current);
            return sample.SampledAt != 0 && Environment.TickCount64 - sample.SampledAt < 10000 ? sample : Unavailable;
        }
    }

    public async Task Run(CancellationToken cancellation)
    {
        long priorIdle = 0, priorTotal = 0;
        double? cpu = null, encoder = null;
        while (!cancellation.IsCancellationRequested)
        {
            var memory = new MemoryStatus { Size = (uint)Marshal.SizeOf<MemoryStatus>() };
            int? free = GlobalMemoryStatusEx(ref memory) ? (int)(memory.Available / 1048576) : null;
            double? cpuSample = null;
            if (GetSystemTimes(out var idle, out var kernel, out var user))
            {
                var total = kernel + user;
                if (priorTotal != 0 && total > priorTotal)
                    cpuSample = Math.Clamp(100.0 * (1.0 - (double)(idle - priorIdle) / (total - priorTotal)), 0, 100);
                priorTotal = total;
                priorIdle = idle;
            }
            cpu = Smooth(cpu, cpuSample);
            var (gpu, encoderSample) = await QueryGpu(cancellation);
            encoder = Smooth(encoder, encoderSample);
            var adobe = await QueryAdobe(encoderSample, cancellation);
            var reason = cpu is null || encoder is null || free is null ? "metrics-unavailable" : null;
            Volatile.Write(ref current, new(new(cpu, encoder, free, "observed", reason), adobe, Environment.TickCount64, gpu));
            await Task.Delay(2000, cancellation);
        }
    }

    static double? Smooth(double? previous, double? sample) =>
        sample is null ? null : previous is null ? sample : 0.4 * sample + 0.6 * previous;

    static async Task<(double?, double?)> QueryGpu(CancellationToken cancellation)
    {
        var tool = Path.Combine(Environment.SystemDirectory, "nvidia-smi.exe");
        var lines = await ReadTool(tool, ["--query-gpu=utilization.gpu,utilization.encoder", "--format=csv,noheader,nounits"], cancellation);
        if (lines is null) return (null, null);
        var samples = lines.Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Select(line => line.Split(',')).ToArray();
        double? Peak(int index)
        {
            if (samples.Length == 0) return null;
            double peak = 0;
            foreach (var row in samples)
            {
                if (row.Length != 2 || !double.TryParse(row[index], CultureInfo.InvariantCulture, out var value)
                    || !(value is >= 0 and <= 100)) return null;
                peak = Math.Max(peak, value);
            }
            return peak;
        }
        return (Peak(0), Peak(1));
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IoCounters
    {
        public ulong Reads, Writes, Other, ReadBytes, WriteBytes, OtherBytes;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetProcessIoCounters(Microsoft.Win32.SafeHandles.SafeProcessHandle handle, out IoCounters counters);

    internal readonly record struct AdobeSample(string Processes, long CpuMs, ulong Written, long At);
    internal sealed class AdobeActivity
    {
        AdobeSample? previous;
        long quietMs;

        public string Observe(AdobeSample? sample, double? encoder)
        {
            var prior = previous;
            previous = sample;
            // Encoder utilisation alone misses software exports. Require consecutive
            // quiet intervals for the same processes, including their start times.
            if (encoder == 0 && sample is { } now && prior is { } last &&
                now.Processes == last.Processes && now.At - last.At is > 0 and < 10000 &&
                now.CpuMs >= last.CpuMs && now.Written >= last.Written)
            {
                var elapsed = now.At - last.At;
                // Less than a quarter of one core and roughly 64 KiB/s of writes.
                if (4 * (now.CpuMs - last.CpuMs) < elapsed && now.Written - last.Written < (ulong)elapsed * 65)
                {
                    quietMs += elapsed;
                    return quietMs >= 10000 ? "idle" : "unknown";
                }
            }
            quietMs = 0;
            return sample is { Processes: "" } ? "idle" : "unknown";
        }
    }

    readonly AdobeActivity activity = new();
    async Task<string> QueryAdobe(double? encoder, CancellationToken cancellation)
    {
        var pids = new List<int>();
        var identities = new List<string>();
        long cpu = 0;
        ulong written = 0;
        try
        {
            foreach (var name in new[] { "Adobe Premiere Pro", "Adobe Media Encoder" })
            {
                var processes = Process.GetProcessesByName(name);
                try
                {
                    foreach (var process in processes)
                    {
                        if (!GetProcessIoCounters(process.SafeHandle, out var io)) return activity.Observe(null, encoder);
                        identities.Add($"{process.Id}:{process.StartTime.Ticks}");
                        pids.Add(process.Id);
                        cpu += (long)process.TotalProcessorTime.TotalMilliseconds;
                        written += io.WriteBytes;
                    }
                }
                finally { foreach (var process in processes) process.Dispose(); }
            }
        }
        catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            return activity.Observe(null, encoder);
        }
        var state = activity.Observe(new(string.Join(',', identities.Order()), cpu, written, Environment.TickCount64), encoder);
        if (pids.Count == 0 || encoder == 0) return state;

        // A positive encoder sample for a known Adobe PID is evidence. Zero or
        // missing samples cannot rule out software encoding or a missed burst.
        var patterns = string.Join('|', pids.Select(pid => $"pid_{pid}_"));
        var script = "(Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -ErrorAction Stop).CounterSamples" +
            $" | Where-Object {{ $_.InstanceName -match '^(?:{patterns})' -and " +
            "$_.InstanceName -match 'engtype_VideoEncode$' -and $_.CookedValue -gt 0.1 }" +
            " | ForEach-Object { 'encoding' }";
        var tool = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe");
        var result = await ReadTool(tool, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], cancellation);
        return result?.Contains("encoding", StringComparison.Ordinal) == true ? "exporting" : "unknown";
    }

    static async Task<string?> ReadTool(string path, string[] args, CancellationToken cancellation)
    {
        try
        {
            var start = new ProcessStartInfo(path) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true,
                RedirectStandardError = true };
            foreach (var arg in args) start.ArgumentList.Add(arg);
            using var process = Process.Start(start)!;
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
            limit.CancelAfter(3000);
            try
            {
                var output = process.StandardOutput.ReadToEndAsync(limit.Token);
                var error = process.StandardError.ReadToEndAsync(limit.Token);
                await process.WaitForExitAsync(limit.Token);
                await error;
                return process.ExitCode == 0 ? await output : null;
            }
            catch (OperationCanceledException)
            {
                if (!process.HasExited) process.Kill();
                await process.WaitForExitAsync();
                cancellation.ThrowIfCancellationRequested();
                return null;
            }
        }
        catch (System.ComponentModel.Win32Exception) { return null; }
    }
}
