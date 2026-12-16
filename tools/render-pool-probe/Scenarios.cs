using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using System.Collections.Generic;
using Row = System.Collections.Generic.Dictionary<string,object>;

partial class Probe {
    const int Rounds = 100;
    static readonly Row report = new Row();
    static readonly List<Row> outcomes = new List<Row>();
    static string phase;
    static void Mark(string tag) { Put(role+"-"+tag+".json", Record(tag)); }
    static Row Other(string tag) {
        Row r = Wait(peer+"-"+tag+".json");
        Require((string)r["role"] == peer && (string)r["kind"] == tag, "Invalid peer signal");
        return r;
    }
    static void Barrier(string tag) { Mark(tag); Other(tag); }
    static void Start(string name) {
        phase = name;
        Console.WriteLine("{0} {1,7} ms   {2}",role,Elapsed.ElapsedMilliseconds,name);
    }
    static void Race(string job, Observation stale = null) {
        phase = "contested-" + job;
        int gen = stale == null ? 1 : 2;
        Barrier(job+"-ready");
        var sw = Stopwatch.StartNew();
        bool won;
        using (var l = Lease.Open(job)) {
            won = l != null;
            if (won) {
                // Keep the exclusive handle until the contender actually tried opening it.
                Other(job+"-denied");
                Require(l.Acquire(stale), "Could not claim " + job);
                l.Pulse();
                Require(l.Commit(l.Prepare()), "Commit failed " + job);
            } else Mark(job+"-denied");
        }
        if (won) Mark(job+"-done");
        else {
            Other(job+"-done");
            if (stale != null) Wait(Slot(job,gen));
            using (var duplicate = Lease.Open(job))
                Require(duplicate != null && !duplicate.Acquire(stale), "Duplicate processing " + job);
        }
        var result = VerifyResult(job, gen);
        Require((string)result["role"] == (won ? role : peer), "Inconsistent winner");
        outcomes.Add(new Row {{"job",job},{"generation",gen},{"won",won},{"attempt",result["attempt"]},
            {"ms",sw.ElapsedMilliseconds},{"duplicateRejected",!won}});
    }
    const int MoveRounds = 12;
    static void CheckMoves(string tag) {
        var x = Read("a-"+tag+".json"); var y = Read("b-"+tag+".json");
        var winner = ConfirmPublished(tag+".json");
        Require((bool)x["won"] != (bool)y["won"] &&
            (string)winner["kind"] == tag && (string)winner["role"] == ((bool)x["won"] ? "a" : "b") &&
            (string)winner["session"] == (string)((bool)x["won"] ? x : y)["session"], "No-replace violation");
    }
    static void CompetingMoves() {
        Start("unguarded-no-replace");
        report["delayedMoveReads"] = 0;
        report["moveReadWaitMs"] = 0L;
        int denied = 0;
        for (int i=0; i<MoveRounds; i++) {
            string tag = "move"+i;
            string tmp = Stage(Record(tag));
            Barrier(tag+"-ready");
            var receipt = Record(tag);
            try { receipt["won"] = Promote(tmp,tag+".json",false); }
            catch (System.ComponentModel.Win32Exception ex) {
                // Some SMB rename collisions report ACCESS_DENIED. Never retry with overwrite.
                // Only the stress test can classify this, with a known competing peer.
                if (ex.NativeErrorCode != 5) throw;
                var kept = Read(tmp);
                var other = ConfirmPublished(tag+".json");
                if ((string)kept["session"] != session || (string)kept["kind"] != tag ||
                    (string)other["kind"] != tag || (string)other["role"] != peer ||
                    (string)other["session"] != (string)Read(peer+"-ready.json")["session"]) throw;
                receipt["won"] = false;
                receipt["nativeError"] = 5;
                denied++;
            }
            Put(role+"-"+tag+".json",receipt);
            Other(tag);
            CheckMoves(tag);
        }
        report["noReplaceRaces"] = MoveRounds;
        report["deniedWithPeerProof"] = denied;
    }
    static void ExpectBeat(Row claim, int expected) {
        var watch = Stopwatch.StartNew();
        int last = 0;
        while (true) {
            int current = Sequence(claim);
            Require(current >= last && current <= expected, "Reversed heartbeat");
            if (current == expected) break;
            Require(watch.ElapsedMilliseconds < StaleMs, "Heartbeat invisible past test expiry");
            last = current;
            Thread.Sleep(25);
        }
        report["beat"+expected+"ReadMs"] = watch.ElapsedMilliseconds;
    }
    static void LiveOwner() {
        Start("heartbeat-pause");
        const string job = "live";
        if (role == "a") {
            using (var l = Lease.Open(job)) {
                Require(l != null && l.Acquire(), "Live claim");
                l.Pulse(); Mark("live-first"); Other("observing");
                for (int i=2; i<=4; i++) {
                    Thread.Sleep(BeatMs); l.Pulse(); Mark("beat"+i); Other("saw"+i);
                }
                Mark("paused"); Other("still-held");
                l.Pulse();
                Require(l.Commit(l.Prepare()), "Resume failed");
            }
            Mark("resumed");
        } else {
            Other("live-first");
            var first = new Observation(job);
            Require(first.Seq == 1, "First heartbeat missing");
            Mark("observing");
            for (int i=2; i<=4; i++) {
                Other("beat"+i); ExpectBeat(first.Owner,i); Mark("saw"+i);
            }
            Other("paused");
            Require(first.Seq == 1 && Sequence(first.Owner) == 4 && !first.Unchanged(Head(job)), "Renewal not visible");
            var paused = new Observation(job);
            Thread.Sleep(StaleMs + 100);
            Require(paused.Unchanged(Head(job)), "Expected missed beats");
            using (var blocked = Lease.Open(job)) Require(blocked == null, "Paused owner lost exclusion");
            Mark("still-held"); Other("resumed");
            ExpectBeat(first.Owner,5);
            Wait(Slot(job,2));
        }
        var final = VerifyResult(job,1);
        Require(Sequence(final) == 5, "Resume pulse missing");
        report["visibleBeats"] = 5;
    }
    static void RaceRecovery() {
        Start("contested-recovery");
        if (role == "b") {
            using (var l = Lease.Open("recover")) {
                Require(l != null && l.Acquire(), "Initial ownership");
                l.Pulse();
            }
            Mark("abandoned");
        } else Other("abandoned");
        var stale = new Observation("recover");
        using (var early = Lease.Open("recover")) {
            if (early != null) Require(!early.Acquire(stale), "Early takeover");
        }
        Thread.Sleep(StaleMs+100);
        Race("recover",stale);
    }
    static void Outage(Action operation) {
        disconnected = true;
        try {
            operation();
            throw new InvalidDataException("Operation allowed offline");
        } catch (IOException e) { if ((e.HResult & 65535) != 53) throw; }
        finally { disconnected = false; }
    }
    static void Network() {
        Start("injected-outage");
        const string job = "outage";
        if (role == "a") {
            string saved;
            Row old;
            using (var l = Lease.Open(job)) {
                Require(l != null && l.Acquire(), "Outage setup");
                l.Pulse(); old = l.Claim;
                saved = l.Prepare();
                Outage(delegate { l.Commit(saved); });
                Outage(delegate { using (Lease.Open("offline")) {} });
                Outage(delegate { l.Pulse(); });
            } // model the server eventually releasing the disconnected owner's handle
            Mark("disconnected");
            Other("taken");
            Wait(Slot(job,2));
            Row now = Head(job);
            Require(!Same(now,old) && (int)now["generation"] == 2, "Stale owner retained");
            // Simulate the worst race: resume immediately AFTER the old final ownership check.
            Require(!Promote(saved,Slot(job,2),false), "Old writer overwrote takeover");
            Mark("fenced"); Other("published");
            Wait(Slot(job,3));
            string before = Hash(ReadBytes(Slot(job,3)));
            Require(!Promote(saved,Slot(job,2),false), "Old writer replaced result");
            Require(Hash(ReadBytes(Slot(job,3))) == before, "Published bytes changed");
            VerifyAudio(Read(saved));
            report["stalePromotionsDenied"] = 2;
        } else {
            Other("disconnected");
            var obs = new Observation(job);
            Thread.Sleep(StaleMs+100);
            using (var l = Lease.Open(job)) {
                Require(l != null && l.Acquire(obs), "Reconnect recovery");
                Mark("taken"); Other("fenced");
                l.Pulse(); Require(l.Commit(l.Prepare()), "Replacement publication");
                Outage(delegate { VerifyResult(job,2); }); // commit reached the share before link loss
            }
            using (var replay = Lease.Open(job))
                Require(replay != null && !replay.Acquire(), "Repeated work after lost acknowledgement");
            VerifyResult(job,2);
            report["uncertainCommitReconciled"] = true;
            Mark("published");
        }
        Require((string)VerifyResult(job,2)["role"] == "b", "Wrong recovery owner");
        Barrier("network-verified");
    }
    static void Die(string job) {
        using (var l = Lease.Open(job)) {
            Require(l != null && l.Acquire(), "Crash setup");
            l.Pulse();
            if (job == "midwrite") {
                using (var s = new FileStream(FilePath("interrupted.part"),FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                    s.Write(Tone(),0,8000); s.Flush(true);
                    Process.GetCurrentProcess().Kill();
                }
            } else {
                Require(l.Commit(l.Prepare()), "Crash-after-publish setup");
                Process.GetCurrentProcess().Kill();
            }
        }
    }
    static void Crash(string job, string killer) {
        Start(job);
        if (role == killer) {
            using (var child = Child("die "+mode+" "+run+" "+role+" "+job)) {
                Require(child.WaitForExit(30000) && child.ExitCode == -1, "Unexpected child status " + child.ExitCode);
            }
            Mark(job+"-dead");
            Other(job+"-checked");
        } else {
            Other(job+"-dead");
            if (job == "midwrite") {
                var obs = new Observation(job);
                Require(ReadBytes("interrupted.part").Length == 8000 && Find(Slot(job,2)) == null, "Partial was visible as complete");
                Thread.Sleep(StaleMs+100);
                using (var l = Lease.Open(job)) {
                    Require(l != null && l.Acquire(obs), "Dead handle not released");
                    l.Pulse(); Require(l.Commit(l.Prepare()), "Restart failed");
                }
            } else {
                using (var l = Lease.Open(job)) Require(l != null && !l.Acquire(), "Replayed committed work");
            }
            Mark(job+"-checked");
        }
        VerifyResult(job,job == "midwrite" ? 2 : 1);
    }
    static void Visibility(string writer) {
        string name = "replace-"+writer;
        Start(name);
        string leaf = name+".json";
        const int count = 24;
        if (role == writer) {
            report["replacementRetries"] = 0;
            for (int i=0; i<=count; i++) {
                var r = Record("replacement"); r["seq"] = i;
                r["pad"] = new string((char)('a'+i), 32768+i);
                Put(leaf,r,true);
                if (i == 0 || i == 12) Other(name+"-seen"+i);
                Thread.Sleep(15);
            }
            Other(name+"-seen24");
        } else {
            int seen = -1, reads = 0, distinct = 0;
            var sw = Stopwatch.StartNew();
            var lastChange = Stopwatch.StartNew();
            int quietIntervals = 0;
            while (seen < count && sw.Elapsed.TotalSeconds < 115) {
                var r = seen == -1 ? Wait(leaf) : Read(leaf);
                int seq = (int)r["seq"];
                Require(seq >= seen && seq <= count && (string)r["role"] == writer &&
                    (string)r["pad"] == new string((char)('a'+seq),32768+seq), "Torn/reversed replacement");
                reads++;
                if (seq != seen) {
                    lastChange.Restart();
                    distinct++;
                    if (seq == 0 || seq == 12 || seq == count) Mark(name+"-seen"+seq);
                }
                seen = seq;
                // Reopening the same path continuously can retain an old SMB
                // handle indefinitely. First sample aggressively during writes.
                // Then let handles expire, with no reads of the fixture path.
                if (seen < count && lastChange.ElapsedMilliseconds >= 1800) {
                    quietIntervals++;
                    Console.WriteLine("{0} {1}: still at {2}, pausing reads for 20s",role,name,seen);
                    Thread.Sleep(20000);
                    lastChange.Restart();
                } else Thread.Sleep(10);
            }
            Require(seen == count && distinct >= 3, "Visibility timeout");
            report["atomicReads"] = reads; report["distinctVersions"] = distinct;
            report["quietIntervals"] = quietIntervals;
            report["visibilityMs"] = sw.ElapsedMilliseconds;
        }
    }
}
