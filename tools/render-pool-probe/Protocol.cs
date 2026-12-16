using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using Row = System.Collections.Generic.Dictionary<string,object>;

partial class Probe {
    // Accelerated for the experiment. A timeout is never authority to break a handle.
    const int BeatMs = 200, StaleMs = BeatMs * 3;

    static FileStream TryHandle(string name) {
        try { return new FileStream(FilePath(name), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
        catch (IOException e) {
            if ((e.HResult & 65535) == 32) return null; // ERROR_SHARING_VIOLATION only
            throw;
        }
    }
    static FileStream Guard() {
        var sw = Stopwatch.StartNew();
        do {
            var handle = TryHandle("scheduler.lock");
            if (handle != null) return handle;
            Thread.Sleep(10);
        } while (sw.ElapsedMilliseconds < 5000);
        throw new TimeoutException("scheduler");
    }
    static string Slot(string job, int generation) { return job + "-s" + generation + ".json"; }
    static string BeatFile(Row claim, int n) { return "pulse-" + claim["attempt"] + "-" + n + ".json"; }
    static string Counter(Row claim) { return "count-" + claim["attempt"] + ".bin"; }
    static FileStream PulseIndex(Row claim) {
        return new FileStream(FilePath(Counter(claim)),FileMode.Open,FileAccess.ReadWrite,
            FileShare.ReadWrite,1,FileOptions.WriteThrough);
    }
    static bool Same(Row a, Row b) {
        foreach (string k in new [] {"job","generation","attempt","machine","session","role","source"})
            if (!Object.Equals(a[k], b[k])) return false;
        return true;
    }
    static Row Head(string job, int expectedThrough = 0) {
        Row last = null;
        for (int n=1; n<=16; n++) {
            // A peer has explicitly announced completion only during verification.
            // A missing intermediate slot then means "unknown", never "no owner".
            // Do not wait under a lock or infer a new generation from a timeout.
            var r = n <= expectedThrough ? ConfirmPublished(Slot(job,n)) : Find(Slot(job,n));
            if (r == null) return last;
            Require((string)r["job"] == job && (string)r["source"] == Hash(Tone()), "Wrong job or input");
            if ((string)r["kind"] == "complete") {
                Require(last != null && Same(r,last), "Completion by another owner");
                return r;
            }
            Require((string)r["kind"] == "claim" && (int)r["generation"] == n &&
                (string)r["parent"] == (last == null ? "" : (string)last["attempt"]), "Broken claim history");
            last = r;
        }
        throw new InvalidDataException("Unexpected generation count");
    }
    static Row Bound(Row claim, string kind) {
        Row r = Record(kind);
        foreach (string k in new [] {"job","generation","attempt","source"}) r[k] = claim[k];
        Require(Same(r,claim), "Session mismatch");
        return r;
    }
    static int Sequence(Row claim) {
        int seq;
        using (var index = PulseIndex(claim)) {
            Require(index.Length == 1, "Invalid heartbeat hint");
            seq = index.ReadByte();
        }
        Require(seq >= 0 && seq <= 5, "Unexpected probe heartbeat index");
        if (seq == 0) return 0;
        var pulse = Read(BeatFile(claim,seq));
        Require(Same(pulse,claim) && (string)pulse["kind"] == "heartbeat" &&
            (int)pulse["seq"] == seq, "Foreign heartbeat");
        return seq;
    }
    class Observation {
        public readonly Row Owner;
        public readonly int Seq;
        readonly Stopwatch age;
        public Observation(string job) {
            Owner = Head(job);
            Require(Owner != null && (string)Owner["kind"] == "claim", "Expected unfinished claim");
            Seq = Sequence(Owner);
            age = Stopwatch.StartNew();
        }
        public bool Unchanged(Row current) {
            return age.ElapsedMilliseconds >= StaleMs && Same(Owner,current) && Sequence(current) == Seq;
        }
    }
    // Never acquire a job handle while holding scheduler.lock. Hold the job across
    // work, take the short guard only inside it, and release in reverse order.
    class Lease : IDisposable {
        readonly FileStream handle;
        readonly string job;
        public Row Claim { get; private set; }
        int sequence;
        public static Lease Open(string job) {
            var h = TryHandle(job + ".lock");
            return h == null ? null : new Lease(job,h);
        }
        Lease(string job, FileStream h) { this.job = job; handle = h; }
        public void Dispose() { handle.Dispose(); }
        void VerifyHandle() {
            // Force I/O on the original handle before protected writes.
            handle.Position = 0;
            handle.WriteByte(1);
            handle.Flush(true);
        }
        public bool Acquire(Observation prior = null) {
            Require(Claim == null, "Double acquire");
            using (Guard()) {
                VerifyHandle();
                Row last = Head(job);
                if (last != null && ((string)last["kind"] == "complete" || prior == null || !prior.Unchanged(last))) return false;
                if (last == null && prior != null) return false;
                int gen = last == null ? 1 : (int)last["generation"] + 1;
                Row row = Record("claim");
                row["attempt"] = Id(); row["generation"] = gen; row["job"] = job;
                row["source"] = Hash(Tone()); row["parent"] = last == null ? "" : last["attempt"];
                WriteNew(Counter(row),new byte[1]);
                // Takeover and the old owner's completion compete for this SAME slot.
                if (!Promote(Stage(row), Slot(job,gen), false)) return false;
                Claim = row;
                return true;
            }
        }
        public void Pulse() {
            VerifyHandle();
            var head = Head(job);
            Require(head != null && (string)head["kind"] == "claim" && Same(head,Claim), "Fenced pulse");
            Row beat = Bound(Claim,"heartbeat");
            beat["seq"] = ++sequence;
            beat["reportedClock"] = DateTime.UtcNow.AddHours(role == "a" ? 12 : -12).ToString("o");
            // Publish an immutable snapshot before advancing a single-writer hint.
            // The test is bounded at five beats. A hint never grants ownership.
            Require(sequence <= 5, "Probe heartbeat limit");
            Put(BeatFile(Claim,sequence),beat);
            using (var index = PulseIndex(Claim)) {
                index.WriteByte((byte)sequence);
                index.Flush(true);
            }
        }
        public string Prepare() {
            byte[] source = ReadBytes("fixture.wav");
            Require(Hash(source) == (string)Claim["source"], "Changed input");
            var result = Bound(Claim,"complete");
            string tmp = "audio-" + Claim["attempt"] + ".part";
            WriteNew(tmp,source);
            result["sha256"] = Hash(source);
            Require(Promote(tmp,Audio(Claim),false), "Duplicate attempt output");
            VerifyAudio(result);
            return Stage(result);
        }
        public bool Commit(string staged) {
            Row record = Read(staged);
            Require((string)record["kind"] == "complete" && Same(record,Claim), "Invalid commit");
            VerifyAudio(record);
            using (Guard()) {
                VerifyHandle();
                Row head = Head(job);
                if (head == null || (string)head["kind"] != "claim" || !Same(head,Claim)) return false;
                if (Hash(ReadBytes("fixture.wav")) != (string)Claim["source"]) return false;
                return Promote(staged, Slot(job,(int)Claim["generation"] + 1), false);
            }
        }
    }
    static string Audio(Row claim) { return "audio-" + claim["attempt"] + ".wav"; }
    static void VerifyAudio(Row result) {
        string actual = Hash(ReadBytes(Audio(result)));
        Require(actual == (string)result["sha256"] && actual == Hash(Tone()), "Partial or invalid audio");
    }
    static Row VerifyResult(string job, int gen) {
        var result = Head(job,gen+1);
        Require(result != null && (string)result["kind"] == "complete" && (int)result["generation"] == gen, "Wrong terminal state " + job);
        Require(Find(Slot(job,gen+2)) == null, "Unexpected later record");
        VerifyAudio(result);
        return result;
    }
}
