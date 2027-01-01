using System.Text.Json;

namespace Pepper.RenderPool;

sealed partial class Worker
{
    record Control(string Schema, string Workspace, string Mode, string Revision, string Ticket);
    record Request(string Action, string Revision, string Password, string? JobId = null);
    const string Protocol = "pepper.approvals/1";
    Control? control;
    FileStream registration = null!;

    string PoolPath => Path.Combine(store.Root, Store.Pool);
    string ControlPath => Path.Combine(PoolPath, "control.json");

    // Readers hold the fence through discovery, claim and publication. A transition
    // requires exclusive access and compares the revision shown by Pepper.
    FileStream Access(bool exclusive) => new(Path.Combine(PoolPath, "control.lock"),
        FileMode.Open, FileAccess.Read, exclusive ? FileShare.None : FileShare.Read);
    FileStream? TryReadFence()
    {
        try { return Access(false); }
        catch (IOException e) when ((e.HResult & 65535) == 32) { return null; }
    }

    Control ReadControl()
    {
        Store.CheckDirectoryChain(PoolPath);
        Contract.Require(File.ReadAllText(Path.Combine(PoolPath, "workspace")) == profile.Workspace,
            "Workspace changed");
        Store.CheckRegularFile(ControlPath);
        var value = store.Find<Control>(Store.Pool + "/control.json");
        if (value is null || value.Schema != Protocol || value.Workspace != profile.Workspace ||
            !Contract.IsId(value.Revision) || !Contract.IsId(value.Ticket) ||
            value.Mode is not ("disabled" or "active" or "draining"))
            throw new InvalidDataException("Invalid control record");
        return value;
    }
    bool Permitted(Control state)
    {
        var path = Path.Combine(PoolPath, "handover", state.Ticket + ".txt");
        Store.CheckDirectoryChain(Path.GetDirectoryName(path)!);
        if (!File.Exists(path)) return false;
        if (state.Mode == "disabled" && Math.Abs((DateTime.UtcNow - File.GetLastWriteTimeUtc(path)).TotalMinutes) > 15)
            return false;
        Store.CheckRegularFile(path);
        return File.ReadAllText(path).Trim() == $"{Protocol} {state.Workspace} {state.Ticket} approval-flow-watcher stopped";
    }

    void SaveControl(Control value)
    {
        var temp = store.Stage(Store.Pool + "/control.json", value);
        File.Move(Path.Combine(store.Root, temp), ControlPath, true);
        control = ReadControl();
        Contract.Require(control == value, "Control readback failed");
    }

    void Apply(Request request)
    {
        lock (sync)
        {
            if (request.Password is null || Contract.Hash(request.Password) != "d4ae460df79c91260082fc943e4d99d21c10431a5d72c4ad9e77e4643bc5e545" || unavailable != null)
                throw new InvalidOperationException();
            if (request.Action == "retry")
            {
                using var read = Access(false);
                var state = ReadControl();
                if (state.Mode != "active" || !Permitted(state) || state.Revision != request.Revision ||
                    request.JobId == null || !queue.Jobs.TryGetValue(request.JobId, out var job) ||
                    job.Publication != null || job.State != "failed" ||
                    Submit(new(Contract.Schema, profile.Workspace, Contract.Id(), "retry", JobId: job.Id,
                        ExpectedGeneration: job.Owner?.Generation), "advanced")?.Outcome != "applied")
                    throw new InvalidOperationException();
                return;
            }
            if (request.Action is "pause" or "resume" or "drain")
            {
                using var read = Access(false);
                if (ReadControl().Revision != request.Revision) throw new InvalidOperationException();
                if (Submit(new(Contract.Schema, profile.Workspace, Contract.Id(), request.Action,
                    profile.WorkerId, session), "standard")?.Outcome != "applied") throw new InvalidOperationException();
                return;
            }
            using var fence = Access(true);
            using var scheduler = store.TryHandle("scheduler") ?? throw new IOException();
            Refresh(scheduler);
            var prior = ReadControl();
            if (prior.Revision != request.Revision) throw new InvalidOperationException();
            var next = (prior.Mode, request.Action) switch
            {
                ("disabled", "activate") when Permitted(prior) &&
                    queue.Workers.Values.Count(w => Availability(w) == "ready") == 2 => "active",
                ("active", "deactivate") => "draining",
                ("draining", "resumePool") when Permitted(prior) => "active",
                ("draining", "release") when !queue.Jobs.Values.Any(j => j.State == "claimed" ||
                    j.Publication != null && j.State != "complete") => "disabled",
                _ => throw new InvalidOperationException()
            };
            store.Verify(scheduler);
            if (next == "disabled")
            {
                // Forget only never-started work. On a later handover discovery
                // will see what the legacy watcher actually left in exports.
                queue.Append(scheduler, queue.New("handover"));
            }
            SaveControl(prior with { Mode = next, Revision = Contract.Id(),
                Ticket = next == "disabled" ? Contract.Id() : prior.Ticket });
        }
    }

    static string WorkspaceSuffix()
    {
        var configured = Environment.GetEnvironmentVariable("PEPPER_WORKSPACE_SUFFIX");
        if (string.IsNullOrWhiteSpace(configured)) return @"\The Huddle\Production";
        var suffix = configured.Trim().Replace('/', '\\').TrimEnd('\\');
        return suffix.StartsWith('\\') ? suffix : @"\" + suffix.TrimStart('\\');
    }

    static string Initialize(string root)
    {
        Store.CheckDirectoryChain(root);
        var suffix = WorkspaceSuffix();
        Contract.Require(Path.TrimEndingDirectorySeparator(root).EndsWith(suffix, StringComparison.OrdinalIgnoreCase),
            "The approval watcher only covers " + suffix.TrimStart('\\'));
        var pool = root;
        foreach (var name in Store.Pool.Split('/'))
        {
            pool = Directory.CreateDirectory(Path.Combine(pool, name)).FullName;
            Store.CheckDirectoryChain(pool);
        }
        using var init = new FileStream(Path.Combine(pool, "init.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        var identity = Path.Combine(pool, "workspace");
        if (!File.Exists(identity))
        {
            if (Directory.EnumerateFileSystemEntries(pool).Any(p => Path.GetFileName(p) != "init.lock"))
                throw new InvalidDataException();
            var workspace = Contract.Id();
            foreach (var name in new[] { "workers", "journal", "jobs", "locks", "handover", "attempts" })
                Directory.CreateDirectory(Path.Combine(pool, name));
            File.WriteAllBytes(Path.Combine(pool, "control.lock"), [1]);
            File.WriteAllBytes(Path.Combine(pool, "notify.bin"), new byte[16]);
            var storage = new Store(root, workspace);
            var target = Store.Pool + "/control.json";
            Contract.Require(storage.Promote(storage.Stage(target,
                new Control(Protocol, workspace, "disabled", Contract.Id(), Contract.Id())), target), "Initialization failed");
            File.WriteAllText(identity, workspace);
        }
        Store.CheckRegularFile(identity);
        return File.ReadAllText(identity);
    }

    public static async Task<int> Serve(string root, string local, string id)
    {
        RenderChildren.BindLifetime();
        Console.SetIn(new StreamReader(Console.OpenStandardInput(), System.Text.Encoding.UTF8));
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new System.Text.UTF8Encoding(false)) { AutoFlush = true });
        Directory.CreateDirectory(Path.Combine(local, "state"));
        using var instance = new FileStream(Path.Combine(local, "worker.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        var workspace = Initialize(root);
        using var registration = new FileStream(Path.Combine(root, Store.Pool, "locks", id + ".worker"),
            FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None, 1, FileOptions.WriteThrough);
        var worker = new Worker(new(workspace, root, id, 5000, 500, 20000), local);
        worker.registration = registration;
        using var stop = new CancellationTokenSource();
        var loop = Task.Run(() => worker.Run(stop.Token));
        var thumbnails = Task.Run(() => worker.RunThumbnails(stop.Token));
        var input = Task.Run(Console.ReadLine);
        string? error = null;
        while (!loop.IsCompleted)
        {
            if (input.IsCompleted)
            {
                var line = await input;
                if (line is null) break;
                error = null;
                try { worker.Apply(Contract.Decode<Request>(System.Text.Encoding.UTF8.GetBytes(line))); }
                catch { error = "Change refused. Check password, handover and worker status."; }
                input = Task.Run(Console.ReadLine);
            }
            var status = worker.Snapshot();
            var state = worker.control;
            bool ready = false;
            try { ready = state != null && worker.Permitted(state); } catch (IOException) {}
            Console.WriteLine(JsonSerializer.Serialize(new { status.WorkerId, status.Available, status.Workers, gpu = worker.hardware.Current.Gpu,
                jobs = status.Jobs.Where(j => j.State is not ("complete" or "skipped")).Select(j => new {
                    j.Id, j.State, j.Stage, j.Progress, workerId = j.Owner?.WorkerId,
                    name = Path.GetFileName(j.Aliases[0]), client = ApprovalFiles.ClientFolder(j.Aliases[0])
                }),
                completed = status.Jobs.Reverse().Where(j => j.State == "complete").Take(30).Select(j => new {
                    j.Id, j.State, j.Progress, name = Path.GetFileName(j.Aliases[0]),
                    client = ApprovalFiles.ClientFolder(j.Aliases[0]),
                    output = j.Result?.StartsWith("media/", StringComparison.Ordinal) == true ? j.Result[6..] : null
                }),
                mode = status.Available ? state?.Mode : null, state?.Revision, ready, error }, Contract.Json));

            error = null;
            await Task.WhenAny(input, Task.Delay(1500), loop);
        }
        while (!loop.IsCompleted && worker.Hold(true)) await Task.Delay(500);
        stop.Cancel();
        try { await thumbnails; } catch (OperationCanceledException) {}
        try { await loop; } catch (OperationCanceledException) {}
        return 0;
    }
}
