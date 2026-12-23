using System.Diagnostics;
using System.ComponentModel;

namespace Pepper.RenderPool;

sealed partial class Worker
{
    sealed record Seen(string Session, long Sequence, long At, bool Fresh);
    sealed record Pulse(Owner Owner, long Sequence, long At);
    sealed class Attempt(Job job, Owner owner, FileStream handle) : IDisposable
    {
        public Job Job { get; } = job;
        public Owner Owner { get; } = owner;
        public FileStream Handle { get; } = handle;
        public Stopwatch Clock { get; } = Stopwatch.StartNew();
        public string Stage { get; set; } = "running";
        public int Progress { get; set; }
        public string? ResultHash { get; set; }
        public FileStream? Exports { get; set; }
        public RenderChildren? Child { get; set; }
        public bool Reconciled { get; set; }
        public string? PendingKind { get; set; }
        public string? PendingDetail { get; set; }
        public string? Failure { get; set; }
        public string? MarkerPhase { get; set; }
        public long MarkerAt { get; set; }
        public bool Verified { get; set; }
        public void Dispose()
        {
            Child?.Dispose();
            Exports?.Dispose();
            Handle.Dispose();
        }
    }

    readonly object sync = new();
    readonly Profile profile;
    readonly string local;
    readonly Store store;
    readonly Queue queue;
    readonly Hardware hardware = new();
    readonly Dictionary<string, Seen> heads = new(StringComparer.Ordinal);
    readonly Dictionary<string, Pulse> pulses = new(StringComparer.Ordinal);
    readonly Dictionary<string, long> preferences = new(StringComparer.Ordinal);
    readonly string session = Contract.Id();
    Attempt? active;
    long nextBeat;
    string? unavailable = "starting";
    bool observed;
    (bool Paused, bool Draining) savedMode;

    public Worker(Profile profile, string local)
    {
        this.profile = profile;
        this.local = local;
        store = new(Store.SharedRoot(profile.Workspace, profile.Location), profile.Workspace);
        media = new(store, profile);
        queue = new(store, profile.Workspace);
        var mode = Path.Combine(local, "state", "mode.json");
        if (File.Exists(mode))
        {
            Store.CheckRegularFile(mode);
            var saved = Contract.Decode<PersistedMode>(File.ReadAllBytes(mode));
            Contract.Require(saved.Worker == profile.WorkerId, "Foreign local mode");
            savedMode = (saved.Paused, saved.Draining);
        }
    }

    public static void Log(string message) => Console.Error.WriteLine($"{DateTimeOffset.UtcNow:O} {message}");
    long Now => Environment.TickCount64;
    long StaleMs => profile.BeatMs * 3L;

    public async Task Run(CancellationToken cancellation)
    {
        using var samples = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
        var sampling = hardware.Run(samples.Token);
        try
        {
            while (!cancellation.IsCancellationRequested)
            {
                lock (sync)
                {
                    try
                    {
                        if (Tick()) SetUnavailable(null);
                    }
                    catch (Unresolved error)
                    {
                        // Existing job handles and private artifacts are kept while
                        // verifying a known write. Neither success nor retry is inferred.
                        SetUnavailable(error.Message);
                    }
                    catch (Exception error) when (error is IOException or Win32Exception or UnauthorizedAccessException)
                    {
                        if (unavailable != "Workspace I/O failed or offline")
                            Log($"workspace-io {error.GetType().Name} 0x{error.HResult:x8} native={(error as Win32Exception)?.NativeErrorCode}");
                        SetUnavailable("Workspace I/O failed or offline");
                        Abandon();
                    }
                    catch (Exception error) when (error is InvalidDataException or System.Text.Json.JsonException)
                    {
                        if (unavailable != "Workspace history failed validation")
                            Log($"history-invalid {error.GetType().Name} {error.HResult:x8}");
                        SetUnavailable("Workspace history failed validation");
                        Abandon();
                    }
                }
                await Task.Delay(profile.PollMs, cancellation);
            }
        }
        finally
        {
            lock (sync) Abandon();
            samples.Cancel();
            if (scan is { } pending)
            {
                await ((Task)pending.Task).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
                pending.Stop.Dispose();
            }
            try { await sampling; }
            catch (OperationCanceledException) when (samples.IsCancellationRequested) { }
        }
    }

    void SetUnavailable(string? reason)
    {
        if (reason != unavailable) Log(reason is null ? "workspace available" : $"workspace unavailable: {reason}");
        unavailable = reason;
    }

    void Abandon()
    {
        scan?.Stop.Cancel();
        probing?.Child.Dispose();
        probing = null;
        active?.Dispose();
        active = null;
        nextBeat = 0;
    }

    void Refresh(FileStream scheduler)
    {
        queue.Refresh(scheduler);
        queue.ReadSamples();
        var now = Now;
        foreach (var row in queue.Workers.Values)
        {
            if (heads.TryGetValue(row.WorkerId, out var seen) && seen.Session == row.SessionId && seen.Sequence == row.Sequence)
                continue;
            heads[row.WorkerId] = new(row.SessionId, row.Sequence, now,
                observed || row.WorkerId == profile.WorkerId && row.SessionId == session);
        }
        observed = true;
        foreach (var job in queue.Jobs.Values.Where(job => job.State == "claimed"))
        {
            var owner = job.Owner!;
            var row = queue.Workers.GetValueOrDefault(owner.WorkerId);
            var sequence = row?.SessionId == owner.SessionId && row.JobId == job.Id ? row.Sequence : 0;
            if (!pulses.TryGetValue(job.Id, out var pulse) || pulse.Owner != owner || pulse.Sequence != sequence)
                pulses[job.Id] = new(owner, sequence, now);
        }
    }

    // Temporary desktop drain never changes the persisted pause decision.
    bool closing;
    public bool Hold(bool value)
    {
        lock (sync)
        {
            closing = value;
            return active is not null;
        }
    }

    bool Tick()
    {
        using var access = TryReadFence();
        if (access == null) return false;
        var state = ReadControl();
        control = state;
        using (var scheduler = store.TryHandle("scheduler"))
        {
            if (scheduler is null) return false;
            try { store.Verify(registration); }
            catch (IOException) { throw new InvalidOperationException("Registration lost. Restart worker."); }
            Refresh(scheduler);
            if (active is not null && (active.Job.State != "claimed" || active.Job.Owner != active.Owner))
            {
                Log(active.Job.Owner == active.Owner ? "reconciled accepted attempt outcome" : "rejected superseded attempt");
                Abandon();
            }
            var mode = queue.Modes.GetValueOrDefault(profile.WorkerId);
            SaveMode(mode);
            if (Now >= nextBeat) Heartbeat(scheduler, mode);
        }

        if (state.Mode == "disabled" || !Permitted(state))
        {
            if (active != null || probing != null || scan is { Stop.IsCancellationRequested: false }) Abandon();
            return true;
        }
        if (closing || state.Mode == "draining")
        {
            scan?.Stop.Cancel();
            probing?.Child.Dispose();
            probing = null;
            if (active is not null) Advance(active);
            // Recover already claimed work under the same fences. Never start queued work while draining.
            else if (!closing && hardware.Current.Adobe == "idle") Pick();
            return true;
        }
        var modeNow = queue.Modes.GetValueOrDefault(profile.WorkerId);
        if (active == null && (modeNow.Paused || modeNow.Draining))
        {
            scan?.Stop.Cancel();
            probing?.Child.Dispose();
            probing = null;
            return true;
        }
        // Stable exports can enter the shared queue even when only a peer can render.
        DiscoverApprovals();
        if (active is not null) Advance(active);
        else if (hardware.Current.Adobe == "idle") Pick();
        return true;
    }

    void SaveMode((bool Paused, bool Draining) mode)
    {
        if (mode == savedMode) return;
        var directory = Path.Combine(local, "state");
        Store.CheckDirectoryChain(directory);
        var temp = Path.Combine(directory, $"mode-{Contract.Id()}.tmp");
        var target = Path.Combine(directory, "mode.json");
        if (File.Exists(target)) Store.CheckRegularFile(target);
        WriteLocal(temp, Contract.Encode(new PersistedMode(profile.WorkerId, mode.Paused, mode.Draining)));
        File.Move(temp, target, true);
        savedMode = mode;
    }

    void Heartbeat(FileStream scheduler, (bool Paused, bool Draining) mode)
    {
        if (active is not null) store.Verify(active.Handle);
        var previous = queue.Workers.GetValueOrDefault(profile.WorkerId);
        var source = hardware.Current;
        var row = new WorkerStatus(profile.WorkerId, profile.WorkerId, Environment.MachineName, session,
            Protocol, "approval.review", previous?.SessionId == session ? previous.Sequence + 1 : 1,
            DateTimeOffset.UtcNow, source.Metrics, source.Adobe, "observed",
            mode.Paused, mode.Draining, active?.Job.Id, active?.Stage ?? "idle", active?.Progress ?? 0);
        if (previous?.SessionId != session)
            queue.Append(scheduler, queue.New("worker", worker: row), active?.Handle);
        else queue.Sample(scheduler, row);
        nextBeat = Now + profile.BeatMs;
        heads[profile.WorkerId] = new(session, row.Sequence, Now, true);
    }

    bool IsStale(Job job) => pulses.TryGetValue(job.Id, out var pulse) &&
        pulse.Owner == job.Owner && Now - pulse.At >= StaleMs;

    string Availability(WorkerStatus row, Job? candidate = null)
    {
        if (!heads.TryGetValue(row.WorkerId, out var seen) || !seen.Fresh || Now - seen.At >= StaleMs)
            return "offline";
        var mode = queue.Modes.GetValueOrDefault(row.WorkerId);
        if (mode.Paused) return "paused";
        if (mode.Draining) return "draining";
        if (queue.Jobs.Values.Any(job => job != candidate && job.State == "claimed" && job.Owner?.WorkerId == row.WorkerId))
            return "busy";
        if (row.Adobe == "exporting") return "exporting";
        if (row.Adobe != "idle") return "adobe-unknown";
        if (row.Load is not { Cpu: not null, Encoder: not null, FreeMiB: not null }) return "metrics-unavailable";
        if (row.Load.FreeMiB < 2048) return "insufficient-memory";
        return "ready";
    }

    static double Score(WorkerStatus worker) => worker.Load.Encoder!.Value * 0.65 + worker.Load.Cpu!.Value * 0.35;

    WorkerStatus? Rank(Job job)
    {
        var eligible = queue.Workers.Values.Where(row => Availability(row, job) == "ready").ToArray();
        if (job.Preferred is { } preferred && queue.Workers.TryGetValue(preferred, out var row))
        {
            if (eligible.Contains(row)) return row;
            if (Availability(row, job) == "offline")
            {
                // A recent preference gets one grace period. It cannot prevent
                // failover indefinitely or override a live export or pause.
                if (!preferences.TryGetValue(job.Id + preferred, out var when)) preferences[job.Id + preferred] = when = Now;
                if (Now - when < StaleMs) return null;
            }
        }
        if (eligible.Length == 0) return null;
        var best = eligible.Min(Score);
        return eligible.Where(row => Score(row) <= best + 5)
            .OrderBy(row => row.WorkerId == queue.LastWinner)
            .ThenBy(row => row.Role, StringComparer.Ordinal).First();
    }

    IEnumerable<Job> Ordered() => queue.Jobs.Values
        .Where(job => (control?.Mode == "active" && job.State == "queued") || (job.State == "claimed" && IsStale(job)))
        .OrderByDescending(job => job.Priority).ThenBy(job => job.Enqueued);

    void Pick()
    {
        var held = new HashSet<string>(StringComparer.Ordinal);
        foreach (var candidate in Ordered().ToArray())
        {
            if (Rank(candidate)?.WorkerId != profile.WorkerId) continue;
            // Exclusive job first; never open any job lock under the scheduler.
            var lease = store.TryHandle(candidate.Id);
            if (lease is null)
            {
                held.Add(candidate.Id);
                continue;
            }
            FileStream? exports = null;
            try
            {
                if ((exports = media.AcquireExportsLock(candidate)) is null)
                {
                    held.Add(candidate.Id);
                    continue;
                }
                using var scheduler = store.TryHandle("scheduler");
                if (scheduler is null) return;
                Refresh(scheduler);
                var job = Ordered().FirstOrDefault(job => !held.Contains(job.Id) && Rank(job)?.WorkerId == profile.WorkerId);
                if (job != candidate || Rank(job)?.SessionId != session || hardware.Current.Adobe != "idle") continue;
                var owner = new Owner(profile.WorkerId, session, (job.Owner?.Generation ?? 0) + 1, Contract.Id());
                var recovery = job.State == "claimed";
                var better = queue.Workers.Values.Where(row => row.WorkerId != profile.WorkerId)
                    .Select(row => $"{row.Name} {Availability(row, job)}").FirstOrDefault() ?? "peer unregistered";
                var selected = Rank(job)!;
                queue.Append(scheduler, queue.New("claim", job.Id, owner: owner, parent: job.Owner?.AttemptId,
                    reason: recovery ? "previous-owner-excluded" : null), lease);
                Log($"{selected.Name} claimed {job.Id[..8]} generation {owner.Generation} " +
                    $"at load score {Score(selected):F1} ({better})");
                active = new(job, owner, lease) { Exports = exports };
                exports = null;
                lease = null;
                nextBeat = 0;
                return;
            }
            finally { exports?.Dispose(); lease?.Dispose(); }
        }
    }

    static void WriteLocal(string path, byte[] bytes)
    {
        Store.CheckDirectoryChain(Path.GetDirectoryName(path)!);
        using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        stream.Write(bytes);
        stream.Flush(true);
    }

    void Advance(Attempt attempt) => ProcessCandidate(attempt);

    public CommandAck? Submit(Command command, string authority)
    {
        lock (sync)
        {
            if (!queue.ValidCommand(command)) throw new ArgumentException("Invalid command fields");
            using var scheduler = store.TryHandle("scheduler") ?? throw new Unresolved("Scheduler busy");
            Refresh(scheduler);
            if (queue.Acks.TryGetValue(command.Id, out var duplicate))
            {
                if (duplicate.Command != command || duplicate.Actor != profile.WorkerId || duplicate.Authority != authority)
                    throw new ArgumentException("Command ID already belongs to another request");
                return duplicate;
            }

            if (queue.Workers.GetValueOrDefault(profile.WorkerId)?.SessionId != session)
                throw new Unresolved("Worker registration is awaiting visibility");
            var ack = new CommandAck(command, profile.WorkerId, authority,
                queue.CommandOutcome(command, profile.WorkerId, authority));
            queue.Append(scheduler, queue.New("command", ack: ack));
            SaveMode(queue.Modes.GetValueOrDefault(profile.WorkerId));
            nextBeat = 0;
            return ack;
        }
    }

    public StatusView Snapshot()
    {
        lock (sync)
        {
            var observation = hardware.Current;
            var rows = queue.Workers.Values.OrderBy(row => row.Role).Select(row =>
            {
                var mode = row.WorkerId == profile.WorkerId ? savedMode : queue.Modes.GetValueOrDefault(row.WorkerId);
                return new WorkerView(row, unavailable is null ? Availability(row) : "unavailable", mode.Paused, mode.Draining);
            }).ToArray();
            var jobs = queue.Jobs.Values.OrderBy(job => job.Enqueued).Select(job =>
            {
                var worker = job.Owner is null ? null : queue.Workers.GetValueOrDefault(job.Owner.WorkerId);
                var reportsJob = job.State == "claimed" && worker?.JobId == job.Id && worker.SessionId == job.Owner?.SessionId;
                var interrupted = job.State == "claimed" && IsStale(job);
                var stage = reportsJob ? worker!.Stage : job.State == "claimed" ? "claimed" : null;
                var progress = job.State == "complete" ? 100 : reportsJob ? worker!.Progress : 0;
                var waiting = job.State switch
                {
                    "waiting-for-stable-input" => "input-stability",
                    "queued" => Waiting(),
                    _ => interrupted ? "awaiting-confirmed-exclusion" : null
                };
                return new JobView(job.Id, "approval.review", job.Source.SourceId, job.Source.ExportId,
                    job.Source.RefreshId, job.Source.Fingerprint, job.Aliases.ToArray(), interrupted ? "interrupted" : job.State,
                    job.Enqueued, job.Priority, job.Preferred, job.Owner,
                    job.ResultHash is null ? null : job.Publication?.Video,
                    job.ResultHash, job.Reason, waiting, stage, progress);
            }).ToArray();
            return new(Contract.Schema, profile.Workspace, profile.WorkerId, session, unavailable is null, unavailable,
                queue.Through, observation.Metrics, observation.Adobe, "observed", rows, jobs, queue.Acks.Values.ToArray());
        }
    }

    string Waiting()
    {
        if (unavailable is not null) return "workspace-unavailable";
        var reasons = queue.Workers.Values.Select(row => Availability(row)).Distinct().ToArray();
        return reasons.Contains("ready") ? "awaiting-scheduler" : reasons.Length == 1 ? reasons[0] : "no-eligible-worker";
    }
}

record PersistedMode(string Worker, bool Paused, bool Draining);
