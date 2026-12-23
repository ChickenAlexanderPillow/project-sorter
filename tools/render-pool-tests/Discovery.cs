using System.Diagnostics;
using Pepper.RenderPool;

var activity = new Hardware.AdobeActivity();
void Expect(string expected, long at, long cpu = 0, ulong bytes = 0, double? encoder = 0, string ids = "a")
{
    var actual = activity.Observe(new(ids, cpu, bytes, at), encoder);
    if (actual != expected) throw new Exception($"At {at} expected {expected}, got {actual}");
}
Expect("idle", 0, ids: "");
for (int i = 1; i <= 6; i++) Expect(i == 6 ? "idle" : "unknown", i * 2000, i * 10, (ulong)i * 500);
Expect("unknown", 14000, 70, 3500, 1);
Expect("unknown", 16000, 80, 4000);
Expect("unknown", 18000, 1400, 4500);
Expect("unknown", 20000, 1410, 500000);
Expect("unknown", 22000, 1420, 510000, null);
Expect("unknown", 34000, 1430, 520000);
Expect("unknown", 36000, 1440, 530000, ids: "b");
Expect("idle", 38000, ids: "");
Console.WriteLine("Adobe activity checks passed");
await Worker.CheckDiscovery(args.Contains("--observe"), args.Contains("--complete"));

namespace Pepper.RenderPool
{
    sealed partial class Worker
    {
        public static async Task CheckDiscovery(bool observe, bool complete)
        {
            var temp = Directory.CreateTempSubdirectory("PepperDiscovery-").FullName;
            var root = Path.Combine(temp, "The Huddle", "Production");
            var exports = Directory.CreateDirectory(Path.Combine(root, "Show", "Sample_HUDDLE", "03_EXPORTS"));
            var input = Path.Combine(exports.FullName, "01_EPISODE_ASSEMBLY.mp4");
            using var fixture = Process.Start(new ProcessStartInfo(Path.Combine(AppContext.BaseDirectory, "ffmpeg.exe"))
            {
                UseShellExecute = false, CreateNoWindow = true,
                ArgumentList = { "-v", "error", "-f", "lavfi", "-i", "color=size=320x180", "-f", "lavfi",
                    "-i", "anullsrc", "-t", "1", "-c:v", "libx264", "-c:a", "aac", input }
            })!;
            await fixture.WaitForExitAsync();
            Contract.Require(fixture.ExitCode == 0, "Fixture creation failed");
            var workspace = Initialize(root);
            var id = Contract.Id();
            var worker = new Worker(new(workspace, root, id, 5000, 500, 100), temp);
            using var registration = new FileStream(Path.Combine(worker.PoolPath, "locks", id + ".worker"),
                FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            worker.registration = registration;
            var control = worker.ReadControl();
            File.WriteAllText(Path.Combine(worker.PoolPath, "handover", control.Ticket + ".txt"),
                $"{Protocol} {workspace} {control.Ticket} approval-flow-watcher stopped");
            worker.SaveControl(control with { Mode = "active" });
            var mux = input + "._00_";
            File.WriteAllText(mux, "still muxing");
            for (int i = 0; i < 4; i++)
            {
                Contract.Require(worker.media.Scan(new(), new(), new(), CancellationToken.None) == null,
                    "Adobe mux stream must prevent approval discovery");
                await Task.Delay(100);
            }
            File.Delete(mux);
            // No hardware sampler runs, so this worker must discover but never claim.
            for (int i = 0; i < 100 && worker.queue.Jobs.Count == 0; i++)
            {
                worker.nextScan = 0;
                worker.Tick();
                await Task.Delay(100);
            }
            Contract.Require(worker.queue.Jobs.Values.Single().State == "queued" &&
                worker.active == null && File.Exists(input), "Expected unclaimed queued MP4");
            Console.WriteLine("Stable MP4 queued while Adobe unknown, original retained");
            if (!observe && !complete) return;
            using var stop = new CancellationTokenSource();
            var sampling = worker.hardware.Run(stop.Token);
            try
            {
                for (int i = 0; i < 20 && worker.active == null; i++)
                {
                    await Task.Delay(2000);
                    worker.Tick();
                    Console.WriteLine(worker.hardware.Current);
                }
                Contract.Require(worker.active != null && worker.hardware.Current.Adobe == "idle",
                    "Expected local claim after quiet period on an idle NVIDIA PC");
                Console.WriteLine("Isolated approval claimed after idle detection");
                if (!complete) return;
                for (int i = 0; i < 360 && worker.active != null; i++)
                {
                    await Task.Delay(250);
                    worker.Tick();
                }
                var job = worker.queue.Jobs.Values.Single();
                Contract.Require(job.State == "complete" && job.Publication is { } output &&
                    worker.media.Hash(output.Pending) == job.Source.Fingerprint &&
                    worker.media.Hash(output.Video) == output.OutputHash, "Approval publication or readback failed");
                Console.WriteLine("Isolated approval published and both media hashes verified");
            }
            finally
            {
                worker.Abandon();
                await stop.CancelAsync();
                try { await sampling; } catch (OperationCanceledException) { }
            }
        }
    }
}
