using System.Text.Json;

namespace Pepper.RenderPool;

sealed partial class Worker
{
    readonly ApprovalFiles media;
    long nextScan;
    (Candidate Source, RenderChildren Child)? probing;
    readonly Dictionary<string, long> probeAfter = new();
    (Task<Candidate?> Task, CancellationTokenSource Stop, string Revision)? scan;

    // Only the read-only NAS walk runs outside the worker lock. A single scan
    // owns the stability observations. Never pass it live queue collections.
    Candidate? PollScan()
    {
        if (scan is { } pending)
        {
            if (!pending.Task.IsCompleted) return null;
            scan = null;
            using var stop = pending.Stop;
            if (stop.IsCancellationRequested || pending.Revision != control!.Revision)
            {
                _ = pending.Task.Exception;
                return null;
            }
            return pending.Task.GetAwaiter().GetResult();
        }
        var blocked = queue.Jobs.Values.Where(j => j.State is not ("complete" or "skipped"))
            .Select(j => ApprovalFiles.Folder(j.Source.Alias)).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var known = queue.Jobs.Keys.ToHashSet(StringComparer.Ordinal);
        var delays = new Dictionary<string, long>(probeAfter);
        var cancel = new CancellationTokenSource();
        scan = (Task.Run(() => media.Scan(blocked, known, delays, cancel.Token)), cancel, control!.Revision);
        return null;
    }

    void DiscoverApprovals()
    {
        if (active is not null || (Now < nextScan && scan?.Task.IsCompleted != true && probing?.Child.Done != true)) return;
        nextScan = Now + 5000;
        var candidates = new List<Candidate>();
        if (probing is { } probe)
        {
            if (!probe.Child.Done) return;
            probing = null;
            using var child = probe.Child;
            if (child.Result() is not null) candidates.Add(probe.Source);
            else
            {
                // Incomplete MP4s (e.g. no moov atom yet) stay discoverable, without
                // occupying a generation or blocking newer material in the folder.
                probeAfter[probe.Source.Alias] = Now + profile.StabilityMs;
            }
        }
        else
        {
            var source = PollScan();
            if (source is not null)
            {
                probeAfter.Remove(source.Alias);
                probing = (source, new RenderChildren(media.Scripts, "validate-source",
                    "--input", media.Resolve(source.Alias)));
            }
        }
        // A worker may have died between discovery and enqueue.
        candidates.AddRange(queue.Jobs.Values.Where(j => j.State == "waiting-for-stable-input").Select(j => j.Source));
        if (candidates.Count == 0) return;
        using var scheduler = store.TryHandle("scheduler");
        if (scheduler is null) return;
        Refresh(scheduler);
        foreach (var source in candidates)
        {
            var id = Contract.JobKey(profile.Workspace, source);
            if (!queue.Jobs.TryGetValue(id, out var existing))
            {
                var folder = ApprovalFiles.Folder(source.Alias);
                if (queue.Jobs.Values.Any(j => ApprovalFiles.Blocks(j, folder) ||
                    j.Aliases.Contains(source.Alias) && j.Source.ExportId == source.ExportId &&
                    j.Source.RefreshId == source.RefreshId)) continue;
                queue.Append(scheduler, queue.New("discovered", id, source));
            }
            else if (existing.State != "waiting-for-stable-input") continue;
            queue.Append(scheduler, queue.New("enqueue", id, source));
        }
    }

    void Fence(Attempt a)
    {
        store.Verify(a.Handle);
        store.Verify(a.Exports!);
        if (a.Job.State != "claimed" || a.Job.Owner != a.Owner)
            throw new Unresolved("Approval owner changed");
    }

    bool Record(Attempt a, string kind, string? detail = null, string? reason = null, string? hash = null)
    {
        using var scheduler = store.TryHandle("scheduler");
        if (scheduler is null) return false;
        Refresh(scheduler);
        Fence(a);
        queue.Append(scheduler, queue.New(kind, a.Job.Id, owner: a.Owner, detail: detail, reason: reason, hash: hash),
            a.Handle);
        Log($"{kind} {a.Job.Id[..8]} generation {a.Owner.Generation}");
        nextBeat = 0;
        return true;
    }

    void Report(Attempt a, string stage, int progress, string phase)
    {
        a.Stage = stage;
        a.Progress = progress;
        if (a.MarkerPhase == phase && Now - a.MarkerAt < 15000) return;
        var path = media.Resolve(ApprovalFiles.Marker(a.Job), true);
        var input = a.Job.Prepared!.Canonical;
        var temp = path + "." + Contract.Id() + ".part";
        WriteLocal(temp, Contract.Encode(new
        {
            source_filename = Path.GetFileName(input), output_filename = ApprovalFiles.ReviewName(input),
            started_at = DateTimeOffset.UtcNow - a.Clock.Elapsed, phase, job = a.Job.Id, attempt = a.Owner.AttemptId
        }));
        Fence(a);
        File.Move(temp, path, true); // Pepper display only. Never used for coordination.
        a.MarkerAt = Now;
        a.MarkerPhase = phase;
        nextBeat = 0;
    }

    void Finish(Attempt a)
    {
        if (a.Job.Prepared is not null && a.MarkerPhase is not null)
        {
            var marker = media.Resolve(ApprovalFiles.Marker(a.Job));
            Fence(a);
            File.Delete(marker);
        }
        var kind = a.Failure switch
        {
            null => "complete",
            "already-processed" => "skipped",
            "approval-conflict" => "needs-review",
            _ => "failed"
        };
        if (Record(a, kind, reason: a.Failure, hash: a.Failure is null ? a.Job.Publication!.OutputHash : null))
        {
            if (a.Failure is null)
            {
                var key = ApprovalFiles.ClientFolder(a.Job.Source.Alias);
                _ = Task.Run(() => HintThumbnail(key));
            }
            Abandon();
        }
    }

    // Publication is already committed. A lost hint is recovered from watcher state.
    void HintThumbnail(string key)
    {
        try
        {
            if (!new[] { "_HUDDLE", "_EXHIBITOR", "_PRODUCT" }.Any(s => key.EndsWith(s, StringComparison.OrdinalIgnoreCase))
                || !File.Exists(Path.Combine(store.Root, ".pepper", "native-thumbnail.json"))) return;
            var inbox = Path.Combine(PoolPath, "thumbnail-inbox");
            Store.CheckDirectoryChain(Directory.CreateDirectory(inbox).FullName);
            var hint = Path.Combine(inbox, $"native-{Guid.NewGuid():N}");
            File.WriteAllText(hint + ".tmp", key);
            File.Move(hint + ".tmp", hint + ".json");
        }
        catch (Exception error) { Log($"Thumbnail hint deferred to recovery ({error.GetType().Name})"); }
    }

    void ProcessCandidate(Attempt a)
    {
        try
        {
            Fence(a);
            if (a.Failure is not null) { Finish(a); return; }
            AdvanceReview(a);
        }
        catch (ApprovalConflict error)
        {
            Log($"approval held: {error.Message}");
            a.Failure = "approval-conflict";
            Finish(a);
        }
    }

    void AdvanceReview(Attempt a)
    {
        var files = media;
        var job = a.Job;
        var owner = a.Owner;
        var source = job.Source;
        var plan = job.Prepared;
        var publication = job.Publication;
        if (a.Child is { } child)
        {
            if (!child.Done)
            {
                // Reserve the last fifth for validation, publication and readback.
                if (child.Action == "render") a.Progress = 10 + child.EncodedPercent * 70 / 100;
                if (a.MarkerPhase is not null) Report(a, a.Stage, a.Progress, a.MarkerPhase);
                return;
            }
            var result = child.Result();
            a.Child = null;
            child.Dispose();
            if (result is null)
            {
                a.Failure = child.Action == "render" ? "renderer-failed" : "approval-conflict";
                Finish(a);
                return;
            }
            if (child.Action == "render")
            {
                using var doc = JsonDocument.Parse(result);
                a.ResultHash = doc.RootElement.GetProperty("output_sha256").GetString();
            }
            else if (child.Action == "validate")
            {
                using var doc = JsonDocument.Parse(result);
                if (doc.RootElement.GetProperty("output_sha256").GetString() != publication!.OutputHash)
                    throw new ApprovalConflict("Review hash mismatch");
                a.Verified = true;
            }
            else
            {
                a.PendingDetail = result;
                a.PendingKind = child.Action;
            }
        }

        // Re-read an accepted intent after a lost acknowledgement before
        // interpreting any cached child output as a different kind of plan.
        if (plan is not null && a.PendingKind == "prepare" || publication is not null) a.PendingDetail = null;
        files.Fresh(job);
        if (plan is null)
        {
            if (a.PendingDetail is null)
            {
                files.Preflight(job, owner.AttemptId);
                a.Child = new(files.Scripts, "prepare", files.Root, source.Alias,
                    owner.AttemptId, source.RefreshId ?? "", source.Fingerprint);
                return;
            }
            var prepared = JsonSerializer.Deserialize<Preparation>(a.PendingDetail, Contract.Json)!;
            if (prepared.Skipped) { a.Failure = "already-processed"; Finish(a); return; }
            if (Record(a, "prepared", a.PendingDetail)) a.PendingDetail = null;
            return;
        }

        if (publication is null)
        {
            if (a.MarkerPhase is null)
            {
                files.Preflight(job, owner.AttemptId);
                if (source.Alias != plan.Canonical)
                {
                    files.Move(new("normalize", source.Alias, plan.Canonical, source.Fingerprint), () => Fence(a));
                }
                Report(a, "running", 10, "Preparing approval copy");
            }
            if (!plan.Existing && a.ResultHash is null)
            {
                Report(a, "running", 10, "Rendering approval copy");
                a.Child = new(files.Scripts, "render",
                    "--force", "--defer-publish", "--input", files.Resolve(plan.Canonical),
                    "--output-dir", Path.Combine(files.Root, Store.Pool, "attempts", owner.AttemptId),
                    "--project", plan.Project, "--client", plan.Client);
                return;
            }
            if (a.PendingDetail is null)
            {
                Report(a, "validating", 80, "Validating staged review copy");
                a.Child = new(files.Scripts, "publication", files.Root, source.Alias,
                    owner.AttemptId, source.RefreshId ?? "", source.Fingerprint, JsonSerializer.Serialize(plan, Contract.Json));
                return;
            }
            var proposed = JsonSerializer.Deserialize<Publication>(a.PendingDetail, Contract.Json)!;
            if (!plan.Existing && proposed.OutputHash != a.ResultHash) throw new ApprovalConflict("Render changed");
            if (Record(a, "publication", a.PendingDetail)) a.PendingDetail = null;
            return;
        }

        Report(a, "publishing", 90, "Publishing to APPROVAL");
        var moves = publication.Moves;
        var next = job.Applied < moves.Length ? moves[job.Applied] : null;
        var visible = plan.Existing || moves.Take(job.Applied).Any(m => m.Kind == "video");
        if (visible && !a.Verified)
        {
            Report(a, "publishing", 95, "Verifying published review copy");
            a.Child = new(files.Scripts, "validate", "--input", files.Resolve(publication.Video));
            return;
        }
        if (next is not null)
        {
            // An interrupted writer may have moved the next file without recording it.
            // Confirm previously acknowledged bytes before continuing after takeover.
            if (!a.Reconciled)
            {
                if (moves.Take(job.Applied).Any(m => files.Hash(m.To) != m.Hash))
                    throw new ApprovalConflict("Prior transfer changed");
                a.Reconciled = true;
            }
            files.Move(next, () => Fence(a));
            Record(a, "applied", job.Applied.ToString());
            return;
        }
        if (!a.Verified || files.Hash(publication.Video) != publication.OutputHash ||
            files.Hash(publication.Pending) != source.Fingerprint ||
            // Compare every recorded digest, reading each large destination once in this check.
            moves.Any(m => m.Hash != (m.To == publication.Video ? publication.OutputHash :
                m.To == publication.Pending ? source.Fingerprint : files.Hash(m.To))))
            throw new ApprovalConflict("Publication changed");
        Finish(a);
    }
}
