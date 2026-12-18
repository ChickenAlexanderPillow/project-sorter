using System.Buffers.Binary;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace Pepper.RenderPool;

sealed class Unresolved(string message) : IOException(message);

sealed class Store
{
    public const string Pool = ".pepper/render-pool/v1";
    const int MaxBytes = 1024 * 1024;
    readonly string root;
    readonly string workspace;
    public string Root => root;
    public Store(string root, string workspace)
    {
        this.root = root;
        this.workspace = workspace;
        CheckDirectoryChain(root);
    }

    public static string SharedRoot(string workspace, string location)
    {
        Contract.Require(Path.IsPathFullyQualified(location) && Contract.IsId(workspace), "Invalid workspace");
        return location;
    }

    public static void CheckDirectoryChain(string path)
    {
        var directory = new DirectoryInfo(path);
        while (directory is not null)
        {
            Contract.Require((directory.Attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) ==
                FileAttributes.Directory && directory.Exists, "Unsafe directory");
            directory = directory.Parent;
        }
    }

    public static void CheckRegularFile(string path)
    {
        Contract.Require((File.GetAttributes(path) & (FileAttributes.ReparsePoint | FileAttributes.Directory)) == 0,
            "Unsafe file");
    }

    string PathAt(string relative)
    {
        Contract.Require(relative.Split('/').All(part => part.Length > 0 && part[0] != '-' &&
            part != "." && part != ".." && part.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '-' or '_')),
            "Unsafe relative path");
        return Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar));
    }

    string SafePath(string relative, bool checkLeaf = true)
    {
        var path = PathAt(relative);
        CheckDirectoryChain(Path.GetDirectoryName(path)!);
        if (checkLeaf)
        {
            try { CheckRegularFile(path); }
            catch (FileNotFoundException) { }
        }
        return path;
    }

    FileStream OpenRecord(string relative)
    {
        var path = SafePath(relative);
        // SMB can reuse a cached handle to the previous file after a peer replaces
        // a sample or control record. Force a fresh open for replaceable records.
        // Samples are scheduler-serialised. Control readers may briefly overlap.
        if (relative != Pool + "/control.json" && !relative.StartsWith(Pool + "/workers/", StringComparison.Ordinal))
            return new(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        for (var retry = 0; ; retry++)
        {
            try { return new(path, FileMode.Open, FileAccess.Read, FileShare.None); }
            catch (IOException error) when (retry < 5 && (error.HResult & 65535) is 32 or 87)
            {
                Thread.Sleep(10 * (retry + 1));
            }
        }
    }

    public byte[] ReadBytes(string relative)
    {
        using var stream = OpenRecord(relative);
        Contract.Require(stream.Length <= MaxBytes, "Record too large");
        var bytes = new byte[stream.Length];
        stream.ReadExactly(bytes);
        return bytes;
    }

    public byte[]? FindBytes(string relative)
    {
        try { return ReadBytes(relative); }
        catch (FileNotFoundException) { return null; }
    }

    public T? Find<T>(string relative) where T : class
    {
        var bytes = FindBytes(relative);
        if (bytes is null) return null;
        var envelope = Contract.Decode<Envelope>(bytes);
        Contract.Require(envelope.Data.ValueKind == JsonValueKind.Object &&
            Contract.Hash(envelope.Data.GetRawText()) == envelope.Sha256, "Record digest mismatch");
        return Contract.Decode<T>(System.Text.Encoding.UTF8.GetBytes(envelope.Data.GetRawText()));
    }

    public static string LedgerPath(long sequence) => $"{Pool}/journal/{sequence:D16}.json";
    public static string DecisionPath(string job, int generation) => $"{Pool}/jobs/{job}-{generation:D8}.json";

    public string Stage<T>(string target, T record)
    {
        var payload = Contract.Encode(record);
        var envelope = System.Text.Encoding.UTF8.GetBytes(
            "{\"sha256\":\"" + Contract.Hash(payload) + "\",\"data\":" + System.Text.Encoding.UTF8.GetString(payload) + "}");
        return StageBytes(target, envelope);
    }

    public string StageBytes(string target, byte[] bytes)
    {
        var path = target[..(target.LastIndexOf('/') + 1)] + $"private-{Contract.Id()}.part";
        using (var stream = new FileStream(SafePath(path, false), FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            stream.Write(bytes);
            stream.Flush(true);
        }
        Contract.Require(Contract.Hash(ReadBytes(path)) == Contract.Hash(bytes), "Staging readback mismatch");
        return path;
    }

    [DllImport("kernel32.dll", EntryPoint = "MoveFileExW", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool MoveFileEx(string source, string destination, uint flags);

    public bool Promote(string staged, string target)
    {
        Contract.Require(staged[..staged.LastIndexOf('/')] == target[..target.LastIndexOf('/')],
            "Promotion must stay within one directory");
        if (MoveFileEx(SafePath(staged), SafePath(target, false), 8)) return true;
        var error = Marshal.GetLastWin32Error();
        if (error is 80 or 183) return false;
        // Some servers use access denied for a collision. A caller may reconcile
        // the immutable target, but never retries or replaces this move.
        throw new Win32Exception(error);
    }

    // Both names were resolved under the same marked media root. No replace or copy fallback.
    public static void MoveNew(string source, string target)
    {
        static string Extended(string path) => path.StartsWith(@"\\", StringComparison.Ordinal)
            ? @"\\?\UNC\" + path[2..] : @"\\?\" + path;
        if (MoveFileEx(Extended(Path.GetFullPath(source)), Extended(Path.GetFullPath(target)), 8)) return;
        var error = Marshal.GetLastWin32Error();
        if (error is 5 or 32 or 80 or 183 or 206)
            throw new ApprovalConflict($"Media move refused ({error})");
        throw new Win32Exception(error);
    }

    public FileStream? TryHandle(string name)
    {
        try
        {
            return new FileStream(SafePath($"{Pool}/locks/{name}.lock"), FileMode.OpenOrCreate,
                FileAccess.ReadWrite, FileShare.None, 1, FileOptions.WriteThrough);
        }
        catch (IOException error) when ((error.HResult & 65535) == 32) { return null; }
    }

    public void Verify(FileStream handle)
    {
        handle.Position = 0;
        handle.WriteByte(1);
        handle.Flush(true);
    }

    // A torn, old or missing hint gives no authority. The journal is immutable.
    public long Hint()
    {
        using var stream = new FileStream(SafePath($"{Pool}/notify.bin"), FileMode.Open, FileAccess.Read,
            FileShare.ReadWrite, 1, FileOptions.WriteThrough);
        Span<byte> bytes = stackalloc byte[16];
        stream.ReadExactly(bytes);
        var number = BinaryPrimitives.ReadInt64LittleEndian(bytes);
        return number >= 0 && BinaryPrimitives.ReadInt64LittleEndian(bytes[8..]) == ~number ? number : 0;
    }

    public void Announce(long sequence)
    {
        using var stream = new FileStream(SafePath($"{Pool}/notify.bin"), FileMode.Open, FileAccess.Write,
            FileShare.ReadWrite, 1, FileOptions.WriteThrough);
        Span<byte> bytes = stackalloc byte[16];
        BinaryPrimitives.WriteInt64LittleEndian(bytes, sequence);
        BinaryPrimitives.WriteInt64LittleEndian(bytes[8..], ~sequence);
        stream.Write(bytes);
        stream.Flush(true);
    }

    public void Validate(Candidate candidate)
    {
        Contract.Require(candidate.Schema == Contract.Schema && candidate.Workspace == workspace &&
            Contract.IsId(candidate.SourceId) && Contract.IsId(candidate.ExportId) &&
            (candidate.RefreshId is null || Contract.IsId(candidate.RefreshId)) &&
            Contract.IsHash(candidate.Fingerprint) && ApprovalFiles.IsAlias(candidate.Alias), "Invalid candidate");
    }
}
