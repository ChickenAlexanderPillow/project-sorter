using System;
using System.Collections;
using System.IO;
using System.Diagnostics;
using System.Security.Principal;
using Microsoft.Win32;
using Row = System.Collections.Generic.Dictionary<string,object>;

partial class Probe {
    static readonly string Exe = typeof(Probe).Assembly.Location;
    static Process Child(string args) {
        return Process.Start(new ProcessStartInfo(Exe,args) { UseShellExecute=false });
    }
    static void RunRole() {
        Start("join");
        var hello = Record("ready");
        hello["accountHash"] = account; hello["build"] = build; hello["mode"] = mode;
        if (mode == "pair") {
            Require(((string)Read("sentinel.json")["machine"] == machine) == (role == "a"),
                "A must use the preparing PC. B must use another Windows installation.");
        }
        Put(role+"-ready.json", hello);
        if (mode == "pair") Console.WriteLine("Waiting for the other PC (up to 30 minutes). Leave this window open.");
        var other = Wait(peer+"-ready.json",mode == "pair" ? 1800 : 60);
        Require((string)other["role"] == peer && (string)other["build"] == build &&
            (string)other["session"] != session && (string)other["mode"] == mode, "Peer mismatch");
        Require(((string)other["machine"] != machine) == (mode == "pair"), "Wrong number of PCs");
        long started = Elapsed.ElapsedMilliseconds;
        Start("contested-claims");
        for (int i=0; i<Rounds; i++) {
            Race("job"+i.ToString("D3"));
                if ((i+1)%10 == 0) Console.WriteLine("{0}   {1}/{2}",role,i+1,Rounds);
        }
        CompetingMoves();
        LiveOwner();
        RaceRecovery();
        Network();
        Crash("midwrite","a");
        Crash("aftercommit","b");
        Visibility("a"); Visibility("b");
        Require(Hash(ReadBytes("fixture.wav")) == Hash(Tone()), "Modified input");
        var done = Record("results");
        done["tests"] = report;
        done["outcomes"] = outcomes;
        done["durationMs"] = Elapsed.ElapsedMilliseconds - started;
        Put(role+"-results.json",done);
        Other("results");
        var summary = Audit();
        Put(role+"-verified.json",summary);
        Other("verified");
        Console.WriteLine(Json.Serialize(summary));
    }
    static Row Audit() {
        Start("audit");
        var a = Read("a-ready.json"); var b = Read("b-ready.json");
        var ar = Read("a-results.json"); var br = Read("b-results.json");
        Require(((string)a["machine"] != (string)b["machine"]) == (mode == "pair"), "Machine mismatch");
        foreach (var r in new [] {ar,br}) {
            var hello = r == ar ? a : b;
            Require((string)hello["build"] == build && (string)hello["session"] == (string)r["session"] &&
                (string)hello["machine"] == (string)r["machine"] && (string)r["role"] == (r == ar ? "a" : "b"), "Identity mismatch");
        }
        var left = (IList)ar["outcomes"]; var right = (IList)br["outcomes"];
        Require(left.Count == Rounds+1 && right.Count == left.Count, "Missing contests");
        int wins = 0;
        for (int i=0; i<=Rounds; i++) {
            var x = (Row)left[i]; var y = (Row)right[i];
            string job = i == Rounds ? "recover" : "job"+i.ToString("D3");
            bool aw = (bool)x["won"];
            Require((string)x["job"] == job && (string)y["job"] == job && aw != (bool)y["won"] &&
                aw != (bool)x["duplicateRejected"] && aw == (bool)y["duplicateRejected"], "Conflicting outcomes " + job);
            var result = VerifyResult(job,i == Rounds ? 2 : 1);
            Require((string)result["session"] == (string)(aw ? a : b)["session"] &&
                (string)x["attempt"] == (string)result["attempt"] && (string)y["attempt"] == (string)result["attempt"], "Attempt mismatch");
            if (aw && i < Rounds) wins++;
        }
        VerifyResult("live",1); VerifyResult("outage",2); VerifyResult("midwrite",2); VerifyResult("aftercommit",1);
        Require((int)((Row)ar["tests"])["stalePromotionsDenied"] == 2, "Missing stale writer evidence");
        foreach (var r in new [] {ar,br}) {
            var tests = (Row)r["tests"];
            Require((int)tests["visibleBeats"] == 5 && (int)tests["distinctVersions"] >= 3 &&
                (int)tests["atomicReads"] >= 3 && (int)tests["noReplaceRaces"] == MoveRounds, "Missing test evidence");
        }
        for (int i=0; i<MoveRounds; i++) CheckMoves("move"+i);
        Row resultRow = Record("verified");
        resultRow["mode"] = mode; resultRow["claims"] = Rounds; resultRow["aWins"] = wins; resultRow["bWins"] = Rounds-wins;
        resultRow["machineA"] = a["machine"]; resultRow["machineB"] = b["machine"];
        resultRow["aTests"] = ar["tests"]; resultRow["bTests"] = br["tests"];
        resultRow["aMs"] = ar["durationMs"]; resultRow["bMs"] = br["durationMs"];
        resultRow["build"] = build;
        return resultRow;
    }
    static int Main(string[] args) {
        try {
            string guid = (string)Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Cryptography","MachineGuid",null);
            Require(!String.IsNullOrEmpty(guid), "Missing machine ID");
            machine = Hash(Utf8.GetBytes(Version+guid)).Substring(0,16);
            account = Hash(Utf8.GetBytes(Version+WindowsIdentity.GetCurrent().User.Value)).Substring(0,16);
            session = Id(); build = Hash(File.ReadAllBytes(Exe)); role = "host";
            if (args.Length == 1 && args[0] == "negative") {
                Setup("local",Id(),true);
                var held = new FileStream(FilePath("a-signals.bin"),FileMode.Open,FileAccess.Read,FileShare.Read);
                var closer = new System.Threading.Thread(delegate() {
                    System.Threading.Thread.Sleep(250);
                    held.Dispose();
                });
                closer.Start();
                using (outgoing = OpenHints("a"))
                using (incoming = OpenHints("a")) {
                    closer.Join();
                    bool blocked = false;
                    try { File.ReadAllBytes(FilePath("a-signals.bin")); }
                    catch (IOException e) { if ((e.HResult & 65535) != 32) throw; blocked = true; }
                    Require(blocked, "Non-sharing inspector should be denied");
                    Signal("test.json");
                    Require(Announced("test.json"), "Lost notification after interference");
                }
                Console.WriteLine("PASS: transient sharing conflict and non-sharing inspector");
                var expected = Record("late");
                string staged = Stage(expected);
                var delayed = new System.Threading.Thread(delegate() {
                    System.Threading.Thread.Sleep(300);
                    Require(Promote(staged, "late.json", false), "Delayed winner not published");
                });
                delayed.Start();
                var actual = ConfirmPublished("late.json");
                delayed.Join();
                Require((string)actual["session"] == session && (string)actual["kind"] == "late", "Late readback");
                Require(!Promote(Stage(Record("loser")), "late.json", false), "Replaced delayed winner");
                Console.WriteLine("PASS: delayed winner visible and no overwriting rename");
                // Recreate a stale local view of a remote takeover: slot 3 is
                // visible but slot 2 is temporarily missing. No claim is retried.
                var one = Record("claim");
                one["job"] = "history"; one["generation"] = 1; one["attempt"] = Id();
                one["source"] = Hash(Tone()); one["parent"] = "";
                Put(Slot("history",1),one);
                var two = new Row(one);
                two["generation"] = 2; two["attempt"] = Id(); two["parent"] = one["attempt"];
                var end = Bound(two,"complete"); end["sha256"] = Hash(Tone());
                WriteNew(Audio(end),Tone()); Put(Slot("history",3),end);
                string stagedSecond = Stage(two);
                Require(Same(Head("history"),one), "Expected partial history");
                var lag = new System.Threading.Thread(delegate() {
                    System.Threading.Thread.Sleep(300);
                    Require(Promote(stagedSecond,Slot("history",2),false), "Intermediate slot failure");
                });
                lag.Start();
                Require(Same(VerifyResult("history",2),two), "Wrong recovered owner");
                lag.Join();
                Console.WriteLine("PASS: delayed middle slot revalidated after recovery");
                foreach (string bad in new [] { @"..\outside", @"C:\absolute", "stream:fork", "/root", "a/b" }) {
                    bool rejected = false;
                    try { FilePath(bad); } catch (InvalidDataException) { rejected = true; }
                    Require(rejected,"Bad path accepted");
                }
                WriteNew("partial.json",Utf8.GetBytes("{"));
                var wrong = Record("wrong"); wrong["run"] = Id(); Put("foreign.json",wrong);
                var changed = Record("wrong"); changed["schema"] = "unknown"; Put("schema.json",changed);
                var raw = ReadBytes("foreign.json"); raw[12] ^= 1; WriteNew("corrupt.json",raw);
                foreach (string bad in new [] {"partial","foreign","schema","corrupt"}) {
                    bool rejected = false;
                    try { ConfirmPublished(bad+".json"); } catch (InvalidDataException) { rejected = true; }
                    Require(rejected,"Bad record accepted");
                }
                using (var l = Lease.Open("conflict")) {
                    Require(l != null && l.Acquire(), "Setup");
                    var forged = Bound(l.Claim,"complete"); forged["session"] = Id();
                    bool rejected = false;
                    try { l.Commit(Stage(forged)); } catch (InvalidDataException) { rejected = true; }
                    Require(rejected && Find(Slot("conflict",2)) == null,"Wrong session accepted");
                }
                Console.WriteLine("PASS: unsafe paths, partial, foreign, incompatible and corrupt records, wrong session. Run "+run);
            } else if (args.Length == 2 && args[0] == "rehearse" && (args[1] == "local" || args[1] == "nas")) {
                Setup(args[1],Id(),true);
                Console.WriteLine(dir);
                using (var a = Child("role "+mode+" "+run+" a"))
                using (var b = Child("role "+mode+" "+run+" b")) {
                    a.WaitForExit(); b.WaitForExit();
                    Require(a.ExitCode == 0 && b.ExitCode == 0, "Rehearsal failed");
                }
            } else if (args.Length == 1 && args[0] == "prepare") {
                Setup("pair",Id(),true);
                WriteNew("probe.exe", File.ReadAllBytes(Exe));
                Console.WriteLine(run);
            } else if (args.Length == 3 && args[0] == "audit") {
                Setup(args[1],args[2],false);
                Read("a-verified.json"); Read("b-verified.json");
                Console.WriteLine(Json.Serialize(Audit()));
            } else if ((args.Length == 4 && args[0] == "role") ||
                    (args.Length == 5 && args[0] == "die" && (args[4] == "midwrite" || args[4] == "aftercommit"))) {
                Require(args[3] == "a" || args[3] == "b", "Role must be a or b");
                Setup(args[1],args[2],false);
                role = args[3]; peer = role == "a" ? "b" : "a";
                if (args[0] == "die") Die(args[4]);
                else using (outgoing = OpenHints(role))
                using (incoming = OpenHints(peer)) {
                    try { RunRole(); }
                    catch (Exception ex) {
                        var own = Find(role+"-ready.json");
                        if (own != null && (string)own["session"] == session) {
                            var error = Record("failed"); error["phase"] = phase; error["type"] = ex.GetType().Name;
                            error["waitingFor"] = waitingFor;
                            var native = ex as System.ComponentModel.Win32Exception;
                            error["code"] = native == null ? ex.HResult : native.NativeErrorCode;
                            Put(role+"-failed.json",error);
                        }
                        throw;
                    }
                }
            } else throw new ArgumentException("Use rehearse local | rehearse nas | prepare | role pair RUN a|b | audit MODE RUN");
            return 0;
        } catch (Exception ex) {
            Console.Error.WriteLine(ex);
            return 2;
        }
    }
}
