namespace Pepper.RenderPool;

sealed class Job(Entry discovery)
{
    public string Id => discovery.JobId!;
    public Candidate Source => discovery.Source!;
    public long Enqueued { get; set; }
    public List<string> Aliases { get; } = [discovery.Source!.Alias];
    public int Priority { get; set; }
    public string? Preferred { get; set; }
    public Owner? Owner { get; set; }
    public string State { get; set; } = "waiting-for-stable-input";
    public string? ResultHash { get; set; }
    public string? Reason { get; set; }
    public Preparation? Prepared { get; set; }
    public Publication? Publication { get; set; }
    public int Applied { get; set; }
    public int NextSlot { get; set; } = 1;
}

sealed class Queue(Store store, string workspace)
{
    public Dictionary<string, Job> Jobs { get; } = new(StringComparer.Ordinal);
    public Dictionary<string, WorkerStatus> Workers { get; } = new(StringComparer.Ordinal);
    public Dictionary<string, (bool Paused, bool Draining)> Modes { get; } = new(StringComparer.Ordinal);
    public Dictionary<string, CommandAck> Acks { get; } = new(StringComparer.Ordinal);
    public string? LastWinner { get; private set; }
    public long Through { get; private set; }
    long knownThrough;
    string? missingPath;
    long missingSince;
    string? uncertainDecision;

    Unresolved Missing(string path, string description)
    {
        if (missingPath != path)
        {
            missingPath = path;
            missingSince = Environment.TickCount64;
        }
        return new(Environment.TickCount64 - missingSince >= 15000
            ? $"{description} requires reconciliation" : $"{description} is awaiting visibility");
    }

    public void Refresh(FileStream scheduler)
    {
        knownThrough = Math.Max(knownThrough, store.Hint());
        while (true)
        {
            var entry = store.Find<Entry>(Store.LedgerPath(Through + 1));
            if (entry is null)
            {
                if (Through < knownThrough)
                    throw Missing(Store.LedgerPath(Through + 1), "An announced queue record");
                missingPath = null;
                return;
            }
            Accept(scheduler, entry);
        }
    }

    public void Append(FileStream scheduler, Entry entry, FileStream? jobHandle = null)
    {
        Contract.Require(entry.Sequence == Through + 1, "Unexpected writer sequence");
        Decision(entry); // Validate before producing an intent.
        var target = Store.LedgerPath(entry.Sequence);
        var stage = store.Stage(target, entry);
        if (jobHandle is not null) store.Verify(jobHandle);
        store.Verify(scheduler);
        // A new writer cannot act on a stale prefix. Every action first occupies
        // this exact immutable position and a server-side no-replace move fences it.
        try
        {
            if (!store.Promote(stage, target))
            {
                knownThrough = Math.Max(knownThrough, entry.Sequence);
                throw new Unresolved("Queue position already occupied, journal reconciliation required");
            }
        }
        catch (System.ComponentModel.Win32Exception error) when (error.NativeErrorCode is 5 or 32)
        {
            knownThrough = Math.Max(knownThrough, entry.Sequence);
            throw new Unresolved("Queue promotion uncertain, journal reconciliation required");
        }
        knownThrough = entry.Sequence;
        store.Announce(entry.Sequence);
        Accept(scheduler, entry);
    }

    public Entry New(string kind, string? jobId = null, Candidate? source = null, Owner? owner = null,
        string? parent = null, string? hash = null, string? reason = null, WorkerStatus? worker = null,
        CommandAck? ack = null, string? detail = null) =>
        new(Contract.Schema, workspace, Through + 1, DateTimeOffset.UtcNow, kind,
            jobId, source, owner, parent, hash, reason, worker, ack, detail);

    public string DecisionPath(Entry entry) => Decision(entry) ??
        throw new InvalidDataException("Expected a job decision");

    string? Decision(Entry entry)
    {
        Contract.Require(entry.Schema == Contract.Schema && entry.Workspace == workspace &&
            entry.Sequence == Through + 1 && entry.RecordedUtc != default, "Incompatible journal or broken sequence");
        Job? job = entry.JobId is not null ? Jobs.GetValueOrDefault(entry.JobId) : null;
        switch (entry.Kind)
        {
            case "handover":
                Contract.Require(entry.Owner == null && entry.JobId == null && entry.Source == null &&
                    !Jobs.Values.Any(j => j.State == "claimed" || j.Publication != null && j.State != "complete"),
                    "Unfinished publication at handover");
                return null;
            case "discovered":
            case "enqueue":
            case "alias":
                Contract.Require(entry.Source is not null && entry.Owner is null && entry.Worker is null && entry.Ack is null,
                    "Malformed discovery");
                var source = entry.Source!;
                store.Validate(source);
                Contract.Require(entry.JobId == Contract.JobKey(workspace, source) &&
                    (entry.Kind switch
                    {
                        "discovered" => job is null,
                        "enqueue" => job is { State: "waiting-for-stable-input" } && job.Aliases.Contains(source.Alias),
                        _ => job is not null && !job.Aliases.Contains(source.Alias)
                    }),
                    "Duplicate or foreign discovery");
                return null;
            case "worker":
                var worker = entry.Worker;
                Contract.Require(worker is not null && entry.JobId is null && entry.Ack is null && entry.Owner is null,
                    "Malformed worker status");
                ValidateWorker(worker!);
                return null;
            case "command":
                var ack = entry.Ack;
                Contract.Require(ack is not null && entry.JobId is null && entry.Worker is null && entry.Owner is null &&
                    !Acks.ContainsKey(ack.Command.Id) && ack.Outcome == CommandOutcome(ack.Command, ack.Actor, ack.Authority),
                    "Invalid command outcome");
                return null;
        }

        var owner = entry.Owner;
        Contract.Require(job is not null && owner is not null && entry.Source is null && entry.Worker is null &&
            entry.Ack is null && Contract.IsId(owner.AttemptId) && Contract.IsId(owner.WorkerId) &&
            Contract.IsId(owner.SessionId) && owner.Generation > 0, "Invalid attempt decision");
        var prior = job!.Owner;
        if (entry.Kind == "claim")
        {
            Contract.Require(job.State is "queued" or "claimed" &&
                owner!.Generation == (prior?.Generation ?? 0) + 1 && entry.ParentAttempt == prior?.AttemptId &&
                owner.AttemptId != prior?.AttemptId && Workers.GetValueOrDefault(owner.WorkerId)?.SessionId == owner.SessionId &&
                !Jobs.Values.Any(other => other != job && other.State == "claimed" &&
                    other.Owner?.WorkerId == owner.WorkerId) && entry.ResultHash is null &&
                entry.Reason == (job.State == "claimed" ? "previous-owner-excluded" : null),
                "Broken claim chain or occupied worker");
        }
        else if (entry.Kind is "prepared" or "publication" or "applied")
        {
            Contract.Require(job.State == "claimed" && owner == prior && entry.ParentAttempt is null &&
                entry.ResultHash is null && entry.Detail is not null, "Unowned publication intent");
            ApprovalFiles.ValidateIntent(job, entry);
        }
        else
        {
            Contract.Require(job.State == "claimed" && owner == prior && entry.ParentAttempt is null &&
                (entry.Kind == "complete" && entry.Reason is null && job.Publication is { } publication &&
                    job.Applied == publication.Moves.Length && entry.ResultHash == publication.OutputHash ||
                 entry.Kind == "failed" && entry.ResultHash is null && entry.Reason is "renderer-failed" or "source-changed" ||
                 entry.Kind == "needs-review" && entry.ResultHash is null &&
                    entry.Reason == "approval-conflict" ||
                 entry.Kind == "skipped" && entry.ResultHash is null &&
                    entry.Reason == "already-processed" && job.Prepared is null),
                "Completion by another owner, invalid result or terminal job");
        }
        return Store.DecisionPath(job.Id, job.NextSlot);
    }

    static void ValidateSample(WorkerStatus worker)
    {
        Contract.Require(worker.Role == worker.WorkerId &&
            worker.Name.Length is > 0 and <= 80 && !worker.Name.Any(char.IsControl) &&
            Contract.IsId(worker.WorkerId) && Contract.IsId(worker.SessionId) && worker.Version == "pepper.approvals/1" &&
            worker.Capability == "approval.review" && worker.ObservedUtc != default &&
            worker.Adobe is "idle" or "exporting" or "unknown" &&
            worker.AdobeOrigin is "observed" && worker.Progress is >= 0 and <= 100 &&
            worker.Stage is "idle" or "claimed" or "running" or "validating" or "publishing" &&
            worker.Load.Origin is "observed" &&
            (worker.Load.Cpu is null or (>= 0 and <= 100)) &&
            (worker.Load.Encoder is null or (>= 0 and <= 100)) &&
            (worker.Load.FreeMiB is null or >= 0) &&
            worker.Load.Reason is null or "metrics-unavailable",
            "Invalid worker status");
    }

    // Journal session registration once. Keep liveness in replaceable files,
    // so restarts never replay a whole day of five-second samples.
    public void Sample(FileStream scheduler, WorkerStatus row)
    {
        ValidateSample(row);
        var target = $"{Store.Pool}/workers/{row.WorkerId}.json";
        var staged = store.Stage(target, row);
        store.Verify(scheduler);
        File.Move(Path.Combine(store.Root, staged), Path.Combine(store.Root, target), true);
        Workers[row.WorkerId] = row;
    }

    public void ReadSamples()
    {
        foreach (var prior in Workers.Values.ToArray())
        {
            var row = store.Find<WorkerStatus>($"{Store.Pool}/workers/{prior.WorkerId}.json");
            if (row == null || row.SessionId != prior.SessionId || row.Sequence <= prior.Sequence) continue;
            ValidateSample(row);
            Contract.Require(row.WorkerId == prior.WorkerId, "Foreign heartbeat");
            Workers[row.WorkerId] = row;
        }
    }

    void ValidateWorker(WorkerStatus worker)
    {
        ValidateSample(worker);
        var previous = Workers.GetValueOrDefault(worker.WorkerId);
        Contract.Require(!Workers.Values.Any(other => other.Role == worker.Role && other.WorkerId != worker.WorkerId) &&
            (previous?.SessionId == worker.SessionId ? worker.Sequence == previous.Sequence + 1 : worker.Sequence == 1) &&
            (worker.JobId is null || Jobs.GetValueOrDefault(worker.JobId) is { State: "claimed", Owner: { } owner } &&
            owner.WorkerId == worker.WorkerId && owner.SessionId == worker.SessionId), "Invalid worker session or attempt");
    }

    // Repair is replay of the already committed intent. It never selects a worker
    // or creates a new generation and may run while the previous owner still holds its lock.
    void Accept(FileStream scheduler, Entry entry)
    {
        var decision = Decision(entry);
        if (decision is not null)
        {
            var checkedEntry = store.Find<Entry>(decision);
            if (checkedEntry is null)
            {
                if (uncertainDecision == decision) throw Missing(decision, "An immutable job decision");
                var stage = store.Stage(decision, entry);
                store.Verify(scheduler);
                try
                {
                    if (store.Promote(stage, decision)) checkedEntry = entry;
                }
                catch (System.ComponentModel.Win32Exception error) when (error.NativeErrorCode is 5 or 32)
                {
                    // Confirm an uncertain promotion by reading the slot.
                }
                if (checkedEntry is null)
                {
                    uncertainDecision = decision;
                    throw Missing(decision, "An immutable job decision");
                }
            }
            Contract.Require(checkedEntry == entry, "Job slot conflicts with the journal intent");
            uncertainDecision = null;
        }

        switch (entry.Kind)
        {
            case "handover":
                foreach (var jobId in Jobs.Values.Where(j => j.Owner == null).Select(j => j.Id).ToArray())
                    Jobs.Remove(jobId);
                break;
            case "discovered":
                Jobs.Add(entry.JobId!, new Job(entry));
                break;
            case "enqueue":
                var job = Jobs[entry.JobId!];
                job.Enqueued = entry.Sequence;
                job.State = "queued";
                break;
            case "alias":
                Jobs[entry.JobId!].Aliases.Add(entry.Source!.Alias);
                break;
            case "worker":
                Workers[entry.Worker!.WorkerId] = entry.Worker;
                break;
            case "command":
                ApplyCommand(entry.Ack!);
                break;
            default:
                ApplyDecision(entry);
                break;
        }
        Through = entry.Sequence;
        missingPath = null;
    }

    void ApplyDecision(Entry entry)
    {
        var job = Jobs[entry.JobId!];
        job.NextSlot++;
        if (entry.Kind is "prepared" or "publication" or "applied")
        {
            ApprovalFiles.ApplyIntent(job, entry);
            return;
        }
        job.State = entry.Kind == "claim" ? "claimed" : entry.Kind;
        job.ResultHash = entry.ResultHash;
        job.Reason = entry.Reason;
        job.Owner = entry.Owner;
        if (entry.Kind == "claim") LastWinner = entry.Owner!.WorkerId;
    }

    public bool ValidCommand(Command command) => command.Schema == Contract.Schema && command.Workspace == workspace &&
        Contract.IsId(command.Id) && command.Action is "pause" or "resume" or "drain" or "retry" or "priority" or "reassign" &&
        (command.WorkerId is null || Contract.IsId(command.WorkerId)) &&
        (command.SessionId is null || Contract.IsId(command.SessionId)) &&
        (command.JobId is null || Contract.IsHash(command.JobId)) &&
        (command.ExpectedGeneration is null or >= 0) &&
        (command.PreferredWorker is null || Contract.IsId(command.PreferredWorker)) &&
        (command.Priority is null or (>= -10 and <= 10));

    public string CommandOutcome(Command command, string actor, string authority)
    {
        Contract.Require(ValidCommand(command) && Workers.ContainsKey(actor) && authority is "standard" or "advanced",
            "Malformed command");
        if (command.Action is "pause" or "resume" or "drain")
        {
            if (command.WorkerId != actor) return "forbidden";
            return command.SessionId == Workers[actor].SessionId ? "applied" : "stale-session";
        }

        if (command.Action is "priority" or "reassign" && authority != "advanced") return "forbidden";
        if (command.JobId is null || !Jobs.TryGetValue(command.JobId, out var job)) return "unknown-job";
        if (command.ExpectedGeneration != (job.Owner?.Generation ?? 0)) return "stale-generation";
        return command.Action switch
        {
            "retry" => job.State == "failed" ? "applied" : "not-failed",
            "priority" => job.State == "queued" && command.Priority is not null ? "applied" : "not-editable",
            "reassign" => job.State == "queued" &&
                (command.PreferredWorker is null || Workers.ContainsKey(command.PreferredWorker)) ? "applied" : "not-editable",
            _ => throw new InvalidDataException("Unsupported command")
        };
    }

    void ApplyCommand(CommandAck ack)
    {
        var command = ack.Command;
        Acks.Add(command.Id, ack);
        if (ack.Outcome != "applied") return;
        switch (command.Action)
        {
            case "pause":
            case "drain":
            case "resume":
                Modes[ack.Actor] = (command.Action == "pause", command.Action == "drain");
                break;
            case "retry":
                var job = Jobs[command.JobId!];
                job.State = "queued";
                job.Reason = null;
                break;
            case "priority":
                Jobs[command.JobId!].Priority = command.Priority!.Value;
                break;
            case "reassign":
                Jobs[command.JobId!].Preferred = command.PreferredWorker;
                break;
        }
    }
}
