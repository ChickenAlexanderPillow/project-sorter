namespace Pepper.RenderPool;

sealed partial class Worker
{
    // The machine hosting the existing local Thumbnail API opts in after handover.
    // Keep its NAS and API waits off the approval heartbeat and scheduler threads.
    async Task RunThumbnails(CancellationToken stop)
    {
        var enabled = Path.Combine(local, "thumbnail-workspace");
        var inbox = Path.Combine(PoolPath, "thumbnail-inbox");
        var status = Path.Combine(local, "thumbnail-status.json");
        long recovery = 0;
        while (!stop.IsCancellationRequested)
        {
            try
            {
                if (File.Exists(enabled) && File.ReadAllText(enabled).Trim() == profile.Workspace)
                {
                    bool ready;
                    lock (sync) ready = !closing && unavailable == null && !savedMode.Paused && !savedMode.Draining;
                    if (ready && ReadControl().Mode == "active")
                    {
                        Store.CheckDirectoryChain(Directory.CreateDirectory(inbox).FullName);
                        var full = Now >= recovery;
                        if (full || Directory.EnumerateFiles(inbox, "*.json").Any(p =>
                            File.GetLastWriteTimeUtc(p) < DateTime.UtcNow.AddSeconds(-30)))
                        {
                            using var owner = store.TryHandle("thumbnail");
                            if (owner != null)
                            {
                                // Fail closed if legacy ingestion is still running.
                                using var legacy = new FileStream(Path.Combine(store.Root, ".n8n-thumbnail-ingest.lock"),
                                    FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
                                using var child = new RenderChildren(AppContext.BaseDirectory, "thumbnail",
                                    store.Root, full ? "recover" : "publish");
                                while (!child.Done)
                                {
                                    await Task.Delay(1000, stop);
                                    store.Verify(owner);
                                }
                                var result = child.Result() ?? throw new IOException("Thumbnail worker unavailable");
                                File.WriteAllText(status, result);
                                if (full) recovery = Now + 300000;
                                OpenThumbnailProjects(result);
                            }
                        }
                    }
                }
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { return; }
            catch (Exception ex)
            {
                try { File.WriteAllText(status, System.Text.Json.JsonSerializer.Serialize(new { error = ex.GetType().Name })); }
                catch (Exception) { /* Diagnostics must never stop approvals. */ }
                await Task.Delay(25000, stop);
            }
            await Task.Delay(5000, stop);
        }
    }

    // Some hosts do not run the optional browser helper. Only open the local
    // generator with a project ID. Never launch a URL supplied by the API.
    static void OpenThumbnailProjects(string result)
    {
        using var report = System.Text.Json.JsonDocument.Parse(result);
        if (!report.RootElement.TryGetProperty("openInBrowser", out var projects)) return;
        foreach (var item in projects.EnumerateArray())
        {
            if (item.GetString() is not { Length: > 0 and <= 100 } id ||
                !id.All(c => char.IsAsciiLetterOrDigit(c) || c == '-')) continue;
            var url = "http://localhost:5173/?projectId=" + id;
            try
            {
                using var browser = System.Diagnostics.Process.Start(
                    new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (System.ComponentModel.Win32Exception) { Log("Could not open Thumbnail Generator"); }
        }
    }
}
