using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace Pepper.RenderPool;

// A worker owns its entire Node/FFmpeg tree. The job handle is never inherited.
// Abrupt worker termination closes the last handle and kills even grandchildren.
sealed class RenderChildren : IDisposable
{
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr CreateJobObjectW(IntPtr attributes, IntPtr name);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr info, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    public static void BindLifetime()
    {
        var job = CreateJobObjectW(0, 0);
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, x64. BasicLimitInformation.LimitFlags at byte 16.
        Contract.Require(IntPtr.Size == 8 && job != 0, "Windows x64 job object required");
        var info = Marshal.AllocHGlobal(144);
        try
        {
            Marshal.Copy(new byte[144], 0, info, 144);
            Marshal.WriteInt32(info, 16, 0x2000); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(job, 9, info, 144) ||
                !AssignProcessToJobObject(job, Process.GetCurrentProcess().Handle))
                throw new Win32Exception(Marshal.GetLastWin32Error());
        }
        finally { Marshal.FreeHGlobal(info); }
        // Deliberately owned for the lifetime of this process.
    }

    readonly Process process;
    readonly Task<string> stdout;
    readonly Task<string> stderr;
    volatile int encodedPercent;
    public int EncodedPercent => encodedPercent;

    async Task<string> ReadRenderOutput(StreamReader reader)
    {
        var output = new System.Text.StringBuilder();
        while (await reader.ReadLineAsync() is { } line)
        {
            if (line.StartsWith("encoded-percent=", StringComparison.Ordinal) &&
                int.TryParse(line.AsSpan("encoded-percent=".Length), out var percent) && percent is >= 0 and <= 100)
                encodedPercent = percent;
            else output.AppendLine(line);
        }
        return output.ToString();
    }
    readonly Stopwatch clock = Stopwatch.StartNew();
    public string Action { get; }
    public bool Done => process.HasExited || clock.Elapsed.TotalHours >= 3;

    public RenderChildren(string scripts, string action, params string[] args)
    {
        Action = action;
        var start = new ProcessStartInfo(Path.Combine(scripts, "node.exe")) { UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true, WorkingDirectory = scripts };
        start.Environment.Clear();
        start.Environment["PATH"] = Environment.SystemDirectory;
        foreach (var name in new[] { "SystemRoot", "ProgramFiles", "ProgramW6432", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA" })
            start.Environment[name] = Environment.GetEnvironmentVariable(name);
        start.Environment["NODE_OPTIONS"] = "--import=" + new Uri(Path.Combine(scripts, "quiet.mjs")).AbsoluteUri;
        start.Environment["PEPPER_FFMPEG"] = Path.Combine(scripts, "ffmpeg.exe");
        start.Environment["PEPPER_FFPROBE"] = Path.GetFullPath(Path.Combine(scripts, "../media-tools/ffprobe.exe"));
        start.Environment["FRAMEIO_MODE"] = "disabled";
        start.Environment["SOURCE_HASH_MODE"] = "sha256";
        start.Environment["VIDEO_ENCODER"] = "auto";
        start.Environment["NVENC_PRESET"] = "p4";
        var planner = action is "prepare" or "publication";
        start.ArgumentList.Add(Path.Combine(scripts, action == "thumbnail" ? "thumbnail.mjs" :
            planner ? "approval.mjs" : "renderer.mjs"));
        start.ArgumentList.Add(action);
        foreach (var arg in args) start.ArgumentList.Add(arg);
        if (!planner && action != "thumbnail")
        {
            start.ArgumentList.Add("--ffmpeg");
            start.ArgumentList.Add(Path.Combine(scripts, "ffmpeg.exe"));
            start.ArgumentList.Add("--ffprobe");
            start.ArgumentList.Add(Path.GetFullPath(Path.Combine(scripts, "../media-tools/ffprobe.exe")));
        }
        process = Process.Start(start) ?? throw new IOException("Node failed to start");
        stdout = action == "render" ? ReadRenderOutput(process.StandardOutput) : process.StandardOutput.ReadToEndAsync();
        stderr = process.StandardError.ReadToEndAsync();
    }

    public string? Result()
    {
        if (!process.HasExited) return null;
        var lines = stdout.GetAwaiter().GetResult().Split('\n', StringSplitOptions.RemoveEmptyEntries);
        if (process.ExitCode != 0 || lines.Length == 0)
        {
            // Diagnostic output stays in the role's local log, never in queue records.
            Console.Error.WriteLine($"{Action} failed: {stderr.GetAwaiter().GetResult()}");
            return null;
        }
        if (Action == "render")
        {
            foreach (var line in lines)
            {
                using var doc = JsonDocument.Parse(line);
                var item = doc.RootElement;
                if (item.TryGetProperty("stage", out var stage) && stage.GetString() == "encoding")
                    Worker.Log($"encoded {item.GetProperty("encoder")} {item.GetProperty("preset")}");
                if (item.TryGetProperty("phase", out var phase) && phase.GetString() == "gpu unavailable; falling back to CPU")
                    Worker.Log("nvenc-fallback");
            }
        }
        return lines[^1];
    }

    public void Dispose()
    {
        if (!process.HasExited) process.Kill(true);
        process.Dispose();
    }
}
