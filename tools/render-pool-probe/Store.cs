using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Web.Script.Serialization;
using System.Runtime.InteropServices;
using System.Threading;
using System.Collections.Generic;
using Row = System.Collections.Generic.Dictionary<string,object>;

// All paths are fixed or generated. Never accept a workspace, media path or arbitrary share.
partial class Probe {
    const string Nas = @"\\NASPLUS\Vault";
    const string Lab = ".pepper-render-pool-lab-v1";
    const string Version = "pepper-probe/1";
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly Stopwatch Elapsed = Stopwatch.StartNew();
    static string root, dir, run, mode, role, peer, machine, account, session, build;
    static bool disconnected;
    static string Id() { return Guid.NewGuid().ToString("N"); }
    static string Hash(byte[] bytes) {
        using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
    }
    static void Require(bool ok, string reason) { if (!ok) throw new InvalidDataException(reason); }
    static void SafeDir(string path) {
        var flags = File.GetAttributes(path);
        Require((flags & (FileAttributes.Directory | FileAttributes.ReparsePoint)) == FileAttributes.Directory, "Unsafe directory");
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CreateDirectory(string path, IntPtr security);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool MoveFileEx(string source, string destination, int flags);
    static void FreshDir(string path) {
        if (!CreateDirectory(path, IntPtr.Zero)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        SafeDir(path);
    }
    static string FilePath(string leaf, bool createOnly = false) {
        if (disconnected) throw new IOException("Injected share outage", unchecked((int)0x80070035));
        Require(Regex.IsMatch(leaf, @"\A[a-z0-9][a-z0-9._-]{0,140}[a-z0-9]\z"), "Unsafe leaf");
        SafeDir(root);
        SafeDir(dir);
        var p = Path.Combine(dir, leaf);
        // Only for a rename that MUST fail if any destination entry already
        // exists, including a link. Do not seed SMB's missing-name cache.
        if (createOnly) return p;
        try {
            Require((File.GetAttributes(p) & (FileAttributes.Directory | FileAttributes.ReparsePoint)) == 0, "Unsafe file");
        } catch (FileNotFoundException) {}
        return p;
    }
    static byte[] ReadBytes(string leaf) {
        bool mutable = leaf == "replace-a.json" || leaf == "replace-b.json";
        using (var s = new FileStream(FilePath(leaf), FileMode.Open, mutable ? FileAccess.ReadWrite : FileAccess.Read,
                FileShare.ReadWrite | FileShare.Delete, 4096, mutable ? FileOptions.WriteThrough : FileOptions.None)) {
            Require(s.Length <= 1024*1024, "Record too large");
            var b = new byte[s.Length];
            int n = 0;
            while (n < b.Length) {
                int count = s.Read(b, n, b.Length - n);
                Require(count > 0, "Short read");
                n += count;
            }
            return b;
        }
    }
    static void WriteNew(string leaf, byte[] data) {
        using (var f = new FileStream(FilePath(leaf), FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
            f.Write(data, 0, data.Length);
            f.Flush(true);
        }
        Require(Hash(ReadBytes(leaf)) == Hash(data), "Stage readback mismatch");
    }
    // Use a same-directory Windows rename. Never fall back to copying or deleting.
    static bool Promote(string tmp, string leaf, bool replace) {
        if (MoveFileEx(FilePath(tmp), FilePath(leaf, !replace), 8 | (replace ? 1 : 0))) return true;
        int error = Marshal.GetLastWin32Error();
        if (!replace && (error == 80 || error == 183)) return false;
        throw new System.ComponentModel.Win32Exception(error);
    }
    static Row Record(string kind) {
        return new Row {{"schema",Version},{"run",run},{"kind",kind},{"role",role},{"session",session},
            {"machine",machine},{"ms",Elapsed.ElapsedMilliseconds},{"utc",DateTime.UtcNow.ToString("o")}};
    }
    static string Stage(Row row) {
        string tmp = "pending-" + Id() + ".part";
        string payload = Json.Serialize(row);
        WriteNew(tmp, Utf8.GetBytes("{\"sha256\":\"" + Hash(Utf8.GetBytes(payload)) + "\",\"data\":" + payload + "}"));
        return tmp;
    }
    static void Put(string leaf, Row row, bool replace = false) {
        string tmp = Stage(row);
        if (replace) {
            Require(leaf == "replace-"+role+".json" && (string)row["kind"] == "replacement", "Unsafe replacement");
            var sw = Stopwatch.StartNew();
            while (true) {
                try { Promote(tmp,leaf,true); break; }
                catch (System.ComponentModel.Win32Exception e) {
                    // SMB may deny rename while a peer actually has a read handle.
                    // Only the single-writer visibility fixture can retry a proven non-move.
                    if ((e.NativeErrorCode != 32 && e.NativeErrorCode != 5) || sw.ElapsedMilliseconds > 3000) throw;
                    var kept = Read(tmp);
                    var prior = Read(leaf);
                    if ((string)kept["session"] != session || (string)prior["session"] != session ||
                        (int)kept["seq"] != (int)row["seq"] || (int)prior["seq"] + 1 != (int)row["seq"]) throw;
                    report["replacementRetries"] = (int)report["replacementRetries"] + 1;
                    Thread.Sleep(23);
                }
            }
        } else Require(Promote(tmp,leaf,false), "Existing immutable record " + leaf);
        if (role == "a" || role == "b") {
            if (leaf.StartsWith(role+"-", StringComparison.Ordinal) || leaf == "replace-"+role+".json")
                Signal(leaf);
        }
    }
    // Windows may cache a failed lookup for seconds. Poll a pre-existing file instead.
    // The single writer keeps a bounded list of published signal names. A hint only
    // prompts a normal checked read. It can never authorize a claim or publication.
    const int HintSize = 80, HintCount = 512;
    static int sent, received;
    static readonly HashSet<string> hints = new HashSet<string>();
    static FileStream outgoing, incoming;
    static FileStream OpenHints(string who) {
        // The signal stream is not an ownership lock. Only its initial open may
        // retry a transient sharing violation from an external read-only inspector.
        var sw = Stopwatch.StartNew();
        do {
            try {
                return new FileStream(FilePath(who+"-signals.bin"), FileMode.Open, FileAccess.ReadWrite,
                    FileShare.ReadWrite, 1, FileOptions.WriteThrough);
            } catch (IOException e) {
                if ((e.HResult & 65535) != 32 || sw.ElapsedMilliseconds >= 5000) throw;
                Thread.Sleep(40);
            }
        } while (true);
    }
    static void Signal(string leaf) {
        byte[] bytes = Utf8.GetBytes(leaf+"\n");
        Require(bytes.Length <= HintSize && sent < HintCount, "Signal limit");
        outgoing.Position = sent * HintSize;
        outgoing.Write(bytes,0,bytes.Length);
        outgoing.Flush(true);
        sent++;
    }
    static bool Announced(string leaf) {
        if (hints.Contains(leaf)) return true;
        byte[] block = new byte[HintSize * 4];
        incoming.Position = received * HintSize;
        int bytes = incoming.Read(block,0,block.Length);
        for (int i=0; i+HintSize<=bytes; i+=HintSize) {
            int end = Array.IndexOf(block,(byte)10,i,HintSize);
            if (end < 0) break;
            string item = Utf8.GetString(block,i,end-i);
            if (item.Contains("\0")) break;
            hints.Add(item);
            received++;
        }
        return hints.Contains(leaf);
    }
    static Row Read(string leaf) {
        string raw = Utf8.GetString(ReadBytes(leaf));
        int i = raw.IndexOf(",\"data\":", StringComparison.Ordinal);
        Require(i == 76 && raw.StartsWith("{\"sha256\":\"",StringComparison.Ordinal) && raw[75] == '"' &&
            raw.EndsWith("}",StringComparison.Ordinal), "Partial envelope " + leaf);
        string payload = raw.Substring(i+8, raw.Length-i-9);
        Require(raw.Substring(11,64) == Hash(Utf8.GetBytes(payload)), "Corrupt record " + leaf);
        Row row = Json.Deserialize<Row>(payload);
        Require((string)row["run"] == run && (string)row["schema"] == Version, "Foreign run/schema");
        return row;
    }
    static Row Find(string leaf) {
        try { return Read(leaf); } catch (FileNotFoundException) { return null; }
    }
    // An announced publication can be hidden by a cached miss, including
    // intermediate records in a history. Only retry missing reads, never writes.
    static Row ConfirmPublished(string leaf) {
        var sw = Stopwatch.StartNew();
        var value = Find(leaf);
        if (value != null) return value;
        waitingFor = leaf;
        while (sw.ElapsedMilliseconds < 15000) {
            Thread.Sleep(100);
            value = Find(leaf);
            if (value != null) {
                waitingFor = null;
                if (phase == "unguarded-no-replace") {
                    report["delayedMoveReads"] = (int)report["delayedMoveReads"] + 1;
                    report["moveReadWaitMs"] = (long)report["moveReadWaitMs"] + sw.ElapsedMilliseconds;
                } else if (phase != null) {
                    report["readbackMs-"+leaf] = sw.ElapsedMilliseconds;
                }
                return value;
            }
        }
        throw new TimeoutException("No valid winner visible for " + leaf);
    }
    static string waitingFor;
    static Row Wait(string leaf, int seconds = 90) {
        waitingFor = leaf;
        var sw = Stopwatch.StartNew();
        while (sw.Elapsed.TotalSeconds < seconds) {
            bool signalled = leaf.StartsWith(peer+"-",StringComparison.Ordinal) || leaf == "replace-"+peer+".json";
            if (!signalled || Announced(leaf)) {
                var r = Find(leaf);
                if (r != null) { waitingFor = null; return r; }
            }
            if (hints.Contains(peer+"-failed.json") && Find(peer+"-failed.json") != null)
                throw new Exception("Peer failed while waiting for " + leaf);
            Thread.Sleep(seconds > 100 ? 500 : 20);
        }
        throw new TimeoutException(leaf);
    }
    static void Setup(string kind, string id, bool create) {
        Require(kind == "local" || kind == "nas" || kind == "pair", "Invalid environment");
        Require(Regex.IsMatch(id, @"\A[0-9a-f]{32}\z"), "Invalid run ID");
        mode = kind;
        run = id;
        var parent = mode == "local" ? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) : Nas;
        SafeDir(parent);
        root = Path.Combine(parent, Lab);
        dir = Path.Combine(root, run);
        if (create && !Directory.Exists(root)) {
            FreshDir(root);
            using (var s = new FileStream(Path.Combine(root,"probe-v1.marker"), FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                byte[] tag = Utf8.GetBytes(Version);
                s.Write(tag,0,tag.Length);
                s.Flush(true);
            }
        }
        SafeDir(root);
        var marker = Path.Combine(root,"probe-v1.marker");
        Require((File.GetAttributes(marker) & FileAttributes.ReparsePoint) == 0 && File.ReadAllText(marker) == Version, "Unmarked lab");
        if (create) {
            FreshDir(dir);
            foreach (string side in new [] {"a","b"}) WriteNew(side+"-signals.bin", new byte[HintSize * HintCount]);
            WriteNew("fixture.wav", Tone());
            var r = Record("sentinel");
            r["mode"] = mode;
            r["build"] = build;
            r["rounds"] = Rounds;
            r["fixture"] = Hash(Tone());
            Put("sentinel.json", r);
        }
        SafeDir(dir);
        var sentinel = Read("sentinel.json");
        Require((string)sentinel["kind"] == "sentinel" && (string)sentinel["mode"] == mode &&
            (string)sentinel["build"] == build && (int)sentinel["rounds"] == Rounds &&
            (string)sentinel["fixture"] == Hash(Tone()) && Hash(ReadBytes("fixture.wav")) == Hash(Tone()), "Incompatible run");
    }
    static byte[] Tone() {
        using (var m = new MemoryStream())
        using (var w = new BinaryWriter(m)) {
            w.Write(Encoding.ASCII.GetBytes("RIFF")); w.Write(16036);
            w.Write(Encoding.ASCII.GetBytes("WAVEfmt ")); w.Write(16);
            w.Write((short)1); w.Write((short)1); w.Write(8000); w.Write(16000);
            w.Write((short)2); w.Write((short)16); w.Write(Encoding.ASCII.GetBytes("data")); w.Write(16000);
            for (int i=0; i<8000; i++) w.Write((short)(6000*Math.Sin(2*Math.PI*440*i/8000)));
            return m.ToArray();
        }
    }
}
