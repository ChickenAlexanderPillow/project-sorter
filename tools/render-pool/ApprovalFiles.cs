using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Pepper.RenderPool;

record Preparation(string Canonical, string Project, string Client, string Stamp, string? StateHash,
    string? IdentityHash, string? RefreshHash, bool Existing, bool Skipped = false);
record Transfer(string Kind, string From, string To, string Hash);
record Publication(Transfer[] Moves, string OutputHash, string Video, string Pending);
sealed class ApprovalConflict(string reason) : Exception(reason);

sealed class ApprovalFiles(Store store, Profile profile)
{
    const string Export = "/03_EXPORTS";
    const string Refresh = "/.pepper-approval-refresh.json";
    const string State = "/_state/approval-watcher.json";
    static readonly DateTime Cutoff = new(2026, 10, 15, 16, 3, 23, DateTimeKind.Utc);
    static readonly HashSet<string> Video = new(StringComparer.OrdinalIgnoreCase)
        { ".mp4", ".mov", ".mxf", ".m4v", ".webm", ".avi" };
    readonly Dictionary<string, (string Stamp, long Since, int Polls)> observations = new(StringComparer.OrdinalIgnoreCase);
    public string Scripts => AppContext.BaseDirectory;
    public string Root => store.Root;
    public static string Folder(string alias) => alias[..(alias.IndexOf(Export + "/", StringComparison.Ordinal) + Export.Length)];
    public static string ClientFolder(string alias) => Folder(alias)["media/".Length..^Export.Length];
    public static string ReviewName(string input) => Path.GetFileNameWithoutExtension(input) + "_APPROVAL_1080p_WM_TC.mp4";
    public static string Marker(Job job) => Folder(job.Source.Alias) + "/APPROVAL/JSON/.staging/" +
        ReviewName(job.Prepared!.Canonical) + ".progress.json";
    static bool Component(string name) => name.Length is > 0 and <= 200 && !name.EndsWith('.') && !name.EndsWith(' ') &&
        name.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 &&
        !Regex.IsMatch(name, @"^(CON|PRN|AUX|NUL|COM[0-9Â¹Â²Â³]|LPT[0-9Â¹Â²Â³]) *(\.|$)", RegexOptions.IgnoreCase);

    public static bool IsAlias(string alias)
    {
        var parts = alias.Split('/');
        var index = Array.IndexOf(parts, "03_EXPORTS");
        return index >= 3 && parts[0] == "media" && parts.All(Component) &&
            parts.Skip(1).Take(index - 1).All(p => !Excluded(p)) &&
            (parts.Length == index + 2 || parts.Length == index + 4 &&
                parts[index + 1] == "APPROVAL" && parts[index + 2] == "PENDING") &&
            IsSource(parts[^1]);
    }

    static bool IsSource(string name) => name.EndsWith(".mp4", StringComparison.OrdinalIgnoreCase) &&
        !Regex.IsMatch(name, @"_APPROVAL(?:_|\.|$)", RegexOptions.IgnoreCase);
    static void Check(bool ok, string reason)
    {
        if (!ok) throw new ApprovalConflict(reason);
    }

    // Walk components before creating anything. Never create through a junction.
    public string Resolve(string relative, bool mkdir = false)
    {
        var parts = relative.Split('/');
        Contract.Require(parts.Length > 1 && parts[0] is "media" or "attempts" && parts.All(Component), "Unsafe media path");
        var current = parts[0] == "media" ? Root : Path.Combine(Root, Store.Pool);
        Store.CheckDirectoryChain(current);
        for (var i = parts[0] == "media" ? 1 : 0; i < parts.Length - 1; i++)
        {
            current = Path.Combine(current, parts[i]);
            if (mkdir) Directory.CreateDirectory(current);
            var attributes = File.GetAttributes(current);
            Contract.Require((attributes & (FileAttributes.ReparsePoint | FileAttributes.Directory)) ==
                FileAttributes.Directory, "Unsafe media directory");
        }
        var path = Path.Combine(current, parts[^1]);
        try { Store.CheckRegularFile(path); }
        catch (FileNotFoundException) { }
        return path;
    }

    public string? Hash(string relative)
    {
        try
        {
            using var input = new FileStream(Resolve(relative), FileMode.Open, FileAccess.Read, FileShare.Read,
                Video.Contains(Path.GetExtension(relative)) ? 1024 * 1024 : 4096, FileOptions.SequentialScan);
            return Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant();
        }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    static bool Excluded(string name) => name.StartsWith('.') ||
        name.ToUpperInvariant() is "PENDING" or "_SUPERSEDED" or "_PROCESSING" or "_STATE" or "AUDIO"
            or "04_FINAL" or "APPROVAL" or "03_EXPORTS";

    static IEnumerable<string> Clients(string parent, CancellationToken stop)
    {
        foreach (var child in Dirs(parent))
        {
            stop.ThrowIfCancellationRequested();
            if (Directory.Exists(Path.Combine(child, "03_EXPORTS"))) yield return child;
            else foreach (var nested in Clients(child, stop)) yield return nested;
        }
    }

    static IEnumerable<string> Dirs(string dir)
    {
        Store.CheckDirectoryChain(dir);
        return Directory.EnumerateDirectories(dir).Where(d => Component(Path.GetFileName(d)) &&
            !Excluded(Path.GetFileName(d)) &&
            (File.GetAttributes(d) & FileAttributes.ReparsePoint) == 0);
    }

    IEnumerable<string> Files(string dir)
    {
        var path = Path.GetDirectoryName(Resolve(dir + "/placeholder"))!;
        return Directory.EnumerateFiles(path).Select(f => Path.GetFileName(f));
    }

    bool HasFinal(string folder)
    {
        try { return Files(folder[..^Export.Length] + "/04_FINAL").Any(f => Video.Contains(Path.GetExtension(f))); }
        catch (Exception e) when (e is DirectoryNotFoundException or FileNotFoundException) { return false; }
    }

    bool Intermediate(string alias)
    {
        var stem = Regex.Escape(Path.GetFileNameWithoutExtension(alias));
        return Files(alias[..alias.LastIndexOf('/')]).Any(name =>
            Regex.IsMatch(name, "^" + stem + @"(?:\.\d+\.\d+\.m4v|\.mp4\._\d+_?)$", RegexOptions.IgnoreCase));
    }

    static string Evidence(FileInfo file) => $"{file.CreationTimeUtc.Ticks}-{file.LastWriteTimeUtc.Ticks}-{file.Length}";
    public static bool Blocks(Job job, string folder) =>
        job.State is not ("complete" or "skipped") &&
        Folder(job.Source.Alias).Equals(folder, StringComparison.OrdinalIgnoreCase);

    public Candidate? Scan(HashSet<string> blocked, HashSet<string> known,
        Dictionary<string, long> probeAfter, CancellationToken stop)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var show in Dirs(Root))
        foreach (var client in Clients(show, stop))
        {
            var folder = "media/" + Path.GetRelativePath(Root, client).Replace('\\', '/') + Export;
            if (!Directory.Exists(Path.Combine(client, "03_EXPORTS")) || blocked.Contains(folder)) continue;
            Candidate? candidate;
            try { candidate = Observe(folder, known, seen, probeAfter); }
            catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException or JsonException
                or InvalidDataException or ApprovalConflict) { continue; }
            if (candidate is not null) return candidate;
        }
        foreach (var missing in observations.Keys.Except(seen, StringComparer.OrdinalIgnoreCase).ToArray())
            observations.Remove(missing);
        return null;
    }

    Candidate? Observe(string folder, HashSet<string> known, HashSet<string> seen, Dictionary<string, long> probeAfter)
    {
        if (HasFinal(folder) || File.Exists(Path.Combine(Root, folder[6..], "_state", "approval-watcher.lock"))) return null;
        var aliases = Files(folder).Where(IsSource).Order(StringComparer.OrdinalIgnoreCase)
            .Select(name => folder + "/" + name).ToList();
        string? refresh = null;
        if (Hash(folder + Refresh) is not null)
        {
            using var doc = JsonDocument.Parse(File.ReadAllBytes(Resolve(folder + Refresh)));
            var obj = doc.RootElement;
            if (obj.ValueKind != JsonValueKind.Object || !obj.TryGetProperty("request_id", out var id) ||
                id.ValueKind != JsonValueKind.String || !Guid.TryParseExact(id.GetString(), "D", out var request) ||
                !obj.TryGetProperty("source", out var source) || source.ValueKind != JsonValueKind.String) return null;
            refresh = request.ToString("N");
            aliases = [folder + "/" + source.GetString()];
        }
        foreach (var alias in aliases)
        {
            if (!IsAlias(alias) || Intermediate(alias) || probeAfter.GetValueOrDefault(alias) > Environment.TickCount64) continue;
            var file = new FileInfo(Resolve(alias));
            if (!file.Exists || file.Length == 0 || refresh is null && file.CreationTimeUtc < Cutoff) continue;
            var stamp = Evidence(file);
            seen.Add(alias);
            var observation = observations.GetValueOrDefault(alias);
            if (observation.Stamp != stamp) observation = (stamp, Environment.TickCount64, 0);
            observations[alias] = (stamp, observation.Since, observation.Polls + 1);
            // Count stable observations from first sight, including the minimum file age.
            if (observation.Polls < 2 || Environment.TickCount64 - observation.Since < profile.StabilityMs ||
                (profile.StabilityMs >= 20000 && (DateTime.UtcNow - file.LastWriteTimeUtc).TotalSeconds < 15)) continue;
            var digest = Hash(alias);
            if (digest is null || Evidence(new FileInfo(file.FullName)) != stamp) continue;
            var candidate = new Candidate(Contract.Schema, profile.Workspace, Contract.Hash(alias.ToUpperInvariant())[..32],
                Contract.Hash(stamp)[..32], refresh, digest, alias);
            if (!known.Contains(Contract.JobKey(profile.Workspace, candidate))) return candidate;
        }
        return null;
    }

    // Use exactly the legacy watcher's exclusive-create name. Never take
    // over an existing watcher lock, even if its timestamp appears stale.
    public FileStream? AcquireExportsLock(Job job)
    {
        var path = Resolve(Folder(job.Source.Alias) + "/_state/approval-watcher.lock", true);
        try
        {
            return new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None,
                1, FileOptions.DeleteOnClose | FileOptions.WriteThrough);
        }
        catch (IOException e) when ((e.HResult & 0xffff) is 80 or 183 or 32) { return null; }
    }

    public void Preflight(Job job, string attempt)
    {
        var folder = Folder(job.Source.Alias);
        // Check every directory and optional input the read-only watcher planner may inspect.
        foreach (var dir in new[] { "/_state", "/APPROVAL", "/APPROVAL/JSON", "/APPROVAL/SUPERSEDED",
            "/APPROVAL/PENDING", "/APPROVAL/PENDING/_SUPERSEDED", "/APPROVAL/JSON/.staging" })
        {
            Resolve(folder + dir + "/placeholder", true);
            foreach (var name in Files(folder + dir))
                if (dir != "/_state" || name != "approval-watcher.lock") Resolve(folder + dir + "/" + name);
        }
        Resolve(folder[..^Export.Length] + "/.pepper-client.json");
        Resolve($"attempts/{attempt}/placeholder", true);
    }

    public void Fresh(Job job)
    {
        var alias = job.Source.Alias;
        var folder = Folder(alias);
        var plan = job.Prepared;
        Check(!HasFinal(folder) && !Intermediate(alias),
            "Export eligibility changed");
        if (plan is not null)
        {
            Check(!Intermediate(plan.Canonical) && Hash(folder[..^Export.Length] + "/.pepper-client.json") ==
                plan.IdentityHash, "Identity or export changed");
            var moves = job.Publication?.Moves;
            bool Reached(string kind) => moves?.Take(job.Applied + 1).Any(m => m.Kind == kind) == true;
            if (!Reached("refresh")) Check(Hash(folder + Refresh) == plan.RefreshHash, "Refresh changed");
            if (!Reached("prior-state") && !Reached("state"))
                Check(Hash(folder + State) == plan.StateHash, "Watcher state changed");
        }
        var paths = new[] { alias, plan?.Canonical, job.Publication?.Pending }.OfType<string>()
            .Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
        var found = paths.Select(p => (Path: p, Digest: Hash(p))).Where(x => x.Digest is not null).ToArray();
        Check(found.Length == 1 && found[0].Digest == job.Source.Fingerprint, "Clean export changed or ambiguous");
        var file = new FileInfo(Resolve(found[0].Path));
        Check(Contract.Hash(Evidence(file))[..32] == job.Source.ExportId &&
            (job.Source.RefreshId is not null || file.CreationTimeUtc >= Cutoff), "Source version changed");
    }

    public void Move(Transfer move, Action fence)
    {
        var source = Hash(move.From);
        var destination = Hash(move.To);
        if (source is null && destination == move.Hash) return; // lost acknowledgement
        Check(source == move.Hash && destination is null, "Unreconciled transfer");
        var from = Resolve(move.From);
        var to = Resolve(move.To, true);
        fence();
        Store.MoveNew(from, to);
        if (Hash(move.To) != move.Hash) throw new Unresolved("Transfer readback pending");
    }

    public static void ValidateIntent(Job job, Entry entry)
    {
        var folder = Folder(job.Source.Alias);
        if (entry.Kind == "prepared")
        {
            var p = JsonSerializer.Deserialize<Preparation>(entry.Detail!, Contract.Json)!;
            Contract.Require(job.Prepared is null && IsAlias(p.Canonical) && Folder(p.Canonical) == folder &&
                (job.Source.RefreshId is null ? !p.Canonical.Contains("/APPROVAL/") : p.Canonical == job.Source.Alias) &&
                !p.Skipped && !string.IsNullOrWhiteSpace(p.Client) && !string.IsNullOrWhiteSpace(p.Project),
                "Invalid normalization intent");
        }
        else if (entry.Kind == "publication")
        {
            var p = JsonSerializer.Deserialize<Publication>(entry.Detail!, Contract.Json)!;
            var attempt = $"attempts/{entry.Owner!.AttemptId}/";
            var canonical = job.Prepared!.Canonical;
            bool Bound(string path) => path.Split('/').All(Component) &&
                (path.StartsWith(attempt, StringComparison.Ordinal) || path.StartsWith(folder + "/", StringComparison.Ordinal));
            Contract.Require(job.Publication is null && Contract.IsHash(p.OutputHash) &&
                p.Video == folder + "/APPROVAL/" + ReviewName(canonical) &&
                p.Pending == folder + "/APPROVAL/PENDING/" + Path.GetFileName(canonical) &&
                p.Moves.All(m => Bound(m.From) && Bound(m.To) && Contract.IsHash(m.Hash)) &&
                p.Moves.Count(m => m.Kind == "state" && m.To == folder + State) == 1 &&
                (job.Prepared.Existing || p.Moves.Any(m => m.Kind == "video" && m.To == p.Video && m.Hash == p.OutputHash)),
                "Invalid publication intent");
        }
        else Contract.Require(job.Publication is { } publication && job.Applied < publication.Moves.Length &&
            entry.Detail == job.Applied.ToString(), "Out-of-order publication step");
    }

    public static void ApplyIntent(Job job, Entry entry)
    {
        if (entry.Kind == "prepared")
            job.Prepared = JsonSerializer.Deserialize<Preparation>(entry.Detail!, Contract.Json);
        else if (entry.Kind == "publication")
            job.Publication = JsonSerializer.Deserialize<Publication>(entry.Detail!, Contract.Json);
        else job.Applied++;
        var alias = job.Publication?.Pending ?? job.Prepared?.Canonical;
        if (alias is not null && !job.Aliases.Contains(alias)) job.Aliases.Add(alias);
    }
}
