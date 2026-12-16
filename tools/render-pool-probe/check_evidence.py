"""Read-only, offline evidence check for the operator on A. Prints JSON to stdout.

Only reads a specific marked probe run. Windows roles and Review.ps1 remain the
primary checks. This is a second implementation to review persistent evidence.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import statistics


def check(condition, detail):
    if not condition:
        raise ValueError(detail)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(mode, run):
    check(re.fullmatch("[0-9a-f]{32}", run), "Invalid run ID")
    parent = Path(os.environ["LOCALAPPDATA"] if mode == "local" else r"\\NASPLUS\Vault")
    lab = parent / ".pepper-render-pool-lab-v1"
    root = lab / run
    for path in (lab, root, lab / "probe-v1.marker"):
        check(not (path.lstat().st_file_attributes & 0x400), "Reparse point")
    check((lab / "probe-v1.marker").read_bytes() == b"pepper-probe/1", "Wrong lab")
    names = {p.name for p in root.iterdir()}

    def read(name):
        check(re.fullmatch("[a-z0-9][a-z0-9._-]+", name), "Unsafe leaf")
        path = root / name
        info = path.lstat()
        check(not (info.st_file_attributes & 0x400) and info.st_size <= 1048576, name)
        return path.read_bytes()

    def decode(name):
        raw = read(name)
        obj = json.loads(raw)
        payload = raw.split(b',"data":', 1)[1][:-1]
        check(digest(payload) == obj["sha256"], "Corrupt " + name)
        r = json.loads(payload)
        check(r == obj["data"] and r["run"] == run and r["schema"] == "pepper-probe/1", name)
        return r

    check(not any(n.endswith("-failed.json") for n in names), "Failed role")
    records = {n: decode(n) for n in names if n.endswith(".json") and not n.startswith("mount-")}
    header = records["sentinel.json"]
    check(header["mode"] == mode and header["rounds"] == 100, "Wrong mode or count")
    fixture = digest(read("fixture.wav"))
    check(header["fixture"] == fixture, "Changed fixture")
    ready = {r: records[r + "-ready.json"] for r in "ab"}
    results = {r: records[r + "-results.json"] for r in "ab"}
    check(ready["a"]["machine"] == header["machine"], "Wrong host")
    check((ready["a"]["machine"] != ready["b"]["machine"]) == (mode == "pair"), "Machine count")
    check(ready["a"]["session"] != ready["b"]["session"], "Reused session")
    summary = dict(run=run, mode=mode, build=header["build"], fixtureSha256=fixture,
                   sentinelSha256=digest(read("sentinel.json")), jsonEnvelopes=len(records))
    jobs = [f"job{i:03}" for i in range(100)]
    contested = jobs + ["recover"]
    expected = {j: 1 for j in jobs + ["live", "aftercommit"]}
    expected.update(recover=2, midwrite=2, outage=2)
    claims = set()
    published = {}
    for job, final in expected.items():
        previous = ""
        for generation in range(1, final + 1):
            claim = records[f"{job}-s{generation}.json"]
            owner = claim["role"]
            check(claim["kind"] == "claim" and claim["job"] == job and
                  claim["source"] == fixture and claim["machine"] == ready[owner]["machine"] and
                  claim["generation"] == generation and claim["parent"] == previous, job)
            attempt = claim["attempt"]
            check(attempt not in claims and re.fullmatch("[a-f0-9]{32}", attempt), job)
            claims.add(attempt)
            previous = attempt
            keys = ("machine", "role", "session", "attempt", "job", "generation", "source")
            count = 5 if job == "live" else 1
            if f"count-{attempt}.bin" in names:
                check(read(f"count-{attempt}.bin") == bytes([count]), "Pulse hint " + job)
                pulses = [(i, records[f"pulse-{attempt}-{i}.json"]) for i in range(1, count + 1)]
            else:
                pulses = [(count, records[f"pulse-{attempt}.json"])]
            for seq, pulse in pulses:
                check(pulse["kind"] == "heartbeat" and pulse["seq"] == seq
                      and all(pulse[k] == claim[k] for k in keys), "Pulse " + job)
        done = records[f"{job}-s{final + 1}.json"]
        check(done["kind"] == "complete" and all(done[k] == claim[k] for k in keys), job)
        check(digest(read(f"audio-{attempt}.wav")) == done["sha256"] == fixture, "Audio " + job)
        published[job] = done
    check(sum(r["kind"] == "claim" for r in records.values()) == len(claims), "Extra claim")
    check(sum(r["kind"] == "complete" for r in records.values()) == len(expected), "Extra completion")
    check(len(read("interrupted.part")) == 8000 and published["midwrite"]["role"] == "b"
          and published["aftercommit"]["role"] == "b", "Crash recovery")
    check(records["outage-s1.json"]["role"] == "a" and published["outage"]["role"] == "b"
          and results["a"]["tests"]["stalePromotionsDenied"] == 2
          and results["b"]["tests"]["uncertainCommitReconciled"] is True, "Outage recovery")
    check(records["recover-s1.json"]["role"] == "b", "Stale generation")
    summary.update(acceptedClaims=len(claims), terminalWavs=len(published),
                   staleRecoveryWinner=published["recover"]["role"])
    for role in "ab":
        hello, report = ready[role], results[role]
        verified = records[f"{role}-verified.json"]
        check(hello["build"] == header["build"] == verified["build"], "Build")
        check(hello["kind"] == "ready" and hello["role"] == role and hello["mode"] == mode and
              report["kind"] == "results" and verified["kind"] == "verified", "Role records")
        for side in "ab":
            check(verified["machine" + side.upper()] == ready[side]["machine"] and
                  verified[side + "Tests"] == results[side]["tests"] and
                  verified[side + "Ms"] == results[side]["durationMs"], "Summary disagreement")
        observed = report["tests"]
        check(observed["noReplaceRaces"] == 12 and observed["visibleBeats"] == 5 and
              observed["atomicReads"] >= observed["distinctVersions"] >= 3, "Missing observations")
        other = "b" if role == "a" else "a"
        for seq in (0, 12, 24):
            ack = records[f"{role}-replace-{other}-seen{seq}.json"]
            check(ack["session"] == hello["session"] and ack["kind"] == f"replace-{other}-seen{seq}",
                  "Missing replacement acknowledgement")
        last = records[f"replace-{role}.json"]
        check(last["session"] == hello["session"] and last["seq"] == 24 and
              last["pad"] == "y" * (32768 + 24), "Final replacement payload")
        check(len(report["outcomes"]) == len(contested), "Contest count")
        for row in (report, verified):
            check(all(row[k] == hello[k] for k in ("role", "machine", "session")), "Identity")
        for job, outcome in zip(contested, report["outcomes"]):
            done = published[job]
            won = role == done["role"]
            check(outcome["job"] == job and outcome["attempt"] == done["attempt"] and
                  outcome["generation"] == done["generation"] and outcome["won"] is won
                  and outcome["duplicateRejected"] is not won, job)
            check(done["session"] == ready[done["role"]]["session"], "Wrong session " + job)
            signal = records[role + "-" + job + ("-done.json" if won else "-denied.json")]
            check(signal["session"] == hello["session"], "No handshake " + job)
        times = sorted(r["ms"] for r in report["outcomes"][:100])
        wins = sum(published[j]["role"] == role for j in jobs)
        check(wins == verified[role + "Wins"] and verified["claims"] == 100, "Winner count")
        stamps = [records[f"{role}-{job}-ready.json"]["ms"] for job in jobs]
        gaps = [b - a for a, b in zip(stamps, stamps[1:])]
        summary[role] = dict(machine=hello["machine"], accountHash=hello["accountHash"],
                             wins=wins, tests=report["tests"], elapsedMs=report["durationMs"],
                             contestMedianMs=statistics.median(times), contestP95Ms=times[94],
                             contestMaxMs=times[-1], readyIntervalMedianMs=statistics.median(gaps),
                             verifiedUtc=verified["utc"], resultsSha256=digest(read(role + "-results.json")))
    for i in range(12):
        winner = records[f"move{i}.json"]
        for role in "ab":
            receipt = records[f"{role}-move{i}.json"]
            check(receipt["session"] == ready[role]["session"] and
                  receipt["won"] is (winner["role"] == role), "Move conflict")
        check(winner["session"] == ready[winner["role"]]["session"], "Wrong move session")
    mounts = []
    if any(n.startswith("count-") for n in names):
        for seq in (2, 3, 4):
            check(records[f"a-beat{seq}.json"]["session"] == ready["a"]["session"] and
                  records[f"b-saw{seq}.json"]["session"] == ready["b"]["session"], "Beat acknowledgement")
        check(all(results["b"]["tests"][f"beat{n}ReadMs"] < 600 for n in (2, 3, 4, 5)),
              "Readback exceeded test expiry")
    for name in sorted(n for n in names if n.startswith("mount-") and n.endswith(".json")):
        receipt = json.loads(read(name))
        role, nonce = receipt["role"], receipt["nonce"]
        check(name == f"mount-{role}-{nonce}.json" and re.fullmatch("[a-f0-9]{32}", nonce)
              and receipt["run"] == run and receipt["machine"] == ready[role]["machine"]
              and receipt["sentinelSha256"] == summary["sentinelSha256"] and receipt["bothPaths"] is True
              and receipt["windowsExclusiveFromLinux"] == "read-denied", "Mount " + name)
        for alias in "ab":
            check(read(f"from-{alias}-{nonce}.txt") == nonce.encode("ascii"), "Nonce " + name)
        mounts.append(receipt)
    summary["mounts"] = mounts
    summary["missingMountRoles"] = sorted(set("ab") - {r["role"] for r in mounts})
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("local", "nas", "pair"))
    parser.add_argument("run")
    args = parser.parse_args()
    print(json.dumps(verify(args.mode, args.run), indent=2))
