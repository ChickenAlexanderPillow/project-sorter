#!/usr/bin/env python3
"""Pepper audio worker.

Sync uses FFmpeg. Cleanup runs the bundled Resemble denoiser through ONNX
Runtime: CoreML/Metal on Mac, CUDA when that provider is present, otherwise CPU.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
for extra in (HERE, HERE / "site-packages"):
    if extra.is_dir() and str(extra) not in sys.path:
        sys.path.insert(0, str(extra))

VERSION = "5.1.0"
PROTOCOL = 2


def emit(payload: dict) -> None:
    payload.setdefault("v", PROTOCOL)
    sys.stdout.write(json.dumps(payload, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def ffmpeg_bin() -> str:
    env = os.environ.get("PEPPER_FFMPEG")
    if env and Path(env).is_file():
        return env
    here = Path(__file__).resolve().parent
    names = ["ffmpeg", "ffmpeg.exe"]
    if sys.platform == "darwin":
        machine = os.uname().machine
        names = (
            ["ffmpeg-darwin-arm64", "ffmpeg"]
            if machine == "arm64"
            else ["ffmpeg-darwin-x64", "ffmpeg"]
        )
    for name in names:
        for candidate in (
            here / name,
            here / "vendor" / "ffmpeg_bin" / name,
            here.parent / "darwin-media-tools" / name,
            here.parent / "media-tools" / name,
        ):
            if candidate.is_file():
                return str(candidate)
    found = shutil.which("ffmpeg") or shutil.which("ffmpeg.exe")
    if not found:
        raise RuntimeError("FFmpeg is unavailable for microphone sync.")
    return found


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def job_path(queue: Path, job_id: str) -> Path:
    return queue / f"job-{job_id}.json"


def write_job(queue: Path, record: dict) -> None:
    path = job_path(queue, record["id"])
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(record), encoding="utf-8")
    tmp.replace(path)


def load_jobs(queue: Path) -> list[dict]:
    jobs = []
    if not queue.is_dir():
        return jobs
    for path in queue.glob("job-*.json"):
        try:
            jobs.append(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError):
            continue
    jobs.sort(key=lambda item: item.get("id") or "")
    return jobs


def decode_mono(src: Path, dst: Path) -> None:
    subprocess.run(
        [
            ffmpeg_bin(),
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-i",
            str(src),
            "-ac",
            "1",
            "-ar",
            "16000",
            "-c:a",
            "pcm_s16le",
            str(dst),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )


def read_pcm(path: Path) -> list[int]:
    with wave.open(str(path), "rb") as wav:
        frames = wav.readframes(wav.getnframes())
    samples = []
    for i in range(0, len(frames), 2):
        samples.append(int.from_bytes(frames[i : i + 2], "little", signed=True))
    return samples


def best_offset(reference: list[int], other: list[int], limit: int = 16000 * 8) -> int:
    if not reference or not other:
        return 0
    window = min(len(reference), len(other), 16000 * 12)
    ref = reference[:window]
    best = 0
    best_score = None
    step = 8
    for lag in range(-limit, limit + 1, step):
        score = 0
        count = 0
        for i in range(0, window, 16):
            j = i + lag
            if 0 <= j < len(other):
                score += ref[i] * other[j]
                count += 1
        if count and (best_score is None or score > best_score):
            best_score = score
            best = lag
    return best


def publish_sync(plan: dict, tracks: list[dict]) -> str:
    clean = Path(plan["root"]) / plan["clean_dir"]
    group = plan.get("group") or "Take"
    output = clean / f"clean_synced_{group}.mov"
    offsets = [0]
    with tempfile.TemporaryDirectory(prefix="pepper-sync-") as tmp:
        tmp_path = Path(tmp)
        decoded = []
        pcms = []
        for index, track in enumerate(tracks):
            wav = tmp_path / f"{index}.wav"
            decode_mono(Path(track["source"]["path"]), wav)
            decoded.append(wav)
            pcms.append(read_pcm(wav))
        for pcm in pcms[1:]:
            offsets.append(best_offset(pcms[0], pcm))
        args = [ffmpeg_bin(), "-nostdin", "-v", "error", "-y"]
        filters = []
        maps = []
        for index, (track, lag) in enumerate(zip(tracks, offsets)):
            args += ["-i", track["source"]["path"]]
            delay_ms = int(round(max(lag, 0) * 1000 / 16000))
            filters.append(
                f"[{index}:a]adelay={delay_ms}|{delay_ms},aformat=sample_fmts=s32:sample_rates=48000:channel_layouts=mono[a{index}]"
            )
            maps += ["-map", f"[a{index}]"]
        staged = tmp_path / "synced.mov"
        args += [
            "-filter_complex",
            ";".join(filters),
            *maps,
            "-c:a",
            "pcm_s24le",
            "-ar",
            "48000",
            str(staged),
        ]
        subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        clean.mkdir(parents=True, exist_ok=True)
        shutil.copy2(staged, output)
    sidecar = {
        "schema": 2,
        "state": "complete",
        "sha256": sha256(output),
        "recipe": {"tracks": tracks},
        "offsets": [{"delay": max(lag, 0)} for lag in offsets],
        "warnings": [],
    }
    Path(f"{output}.json").write_text(json.dumps(sidecar), encoding="utf-8")
    return str(output)


def denoiser_model() -> Path:
    env = os.environ.get("PEPPER_DENOISER_MODEL")
    if env and Path(env).is_file():
        return Path(env)
    runtime = os.environ.get("PEPPER_AUDIO_RUNTIME")
    candidates = [HERE / "denoiser.onnx"]
    if runtime:
        candidates.append(Path(runtime) / "denoiser.onnx")
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    raise RuntimeError(
        "Cleanup needs the bundled denoiser. Repair audio in Settings → Integrations."
    )


def decode_cleanup(src: Path, dst: Path) -> None:
    subprocess.run(
        [
            ffmpeg_bin(),
            "-nostdin",
            "-v",
            "error",
            "-y",
            "-i",
            str(src),
            "-ac",
            "1",
            "-ar",
            "44100",
            "-c:a",
            "pcm_s16le",
            str(dst),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )


def run_cleanup(src: Path, dst: Path) -> None:
    import pepper_denoise

    model = denoiser_model()
    dst.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="pepper-clean-") as tmp:
        decoded = Path(tmp) / "in.wav"
        cleaned = Path(tmp) / "out.wav"
        decode_cleanup(src, decoded)
        pepper_denoise.denoise_file(decoded, cleaned, model)
        shutil.copy2(cleaned, dst)


class Worker:
    def __init__(self, queue: Path):
        self.queue = queue
        self.queue.mkdir(parents=True, exist_ok=True)
        self.paused = False
        self.background = False
        self.lock = threading.Lock()
        self.pending: dict[str, dict] = {}

    def plan_for(self, request: dict) -> dict:
        tracks = []
        action = request.get("action") or "sync"
        for track in request.get("tracks") or []:
            path = Path(track["path"])
            kind = track.get("kind") or "raw"
            decision = "keep"
            if action != "sync" and kind == "raw":
                decision = "clean"
            output = str(Path(request["root"]) / request["clean_dir"] / f"CLEAN_{path.stem}.wav")
            tracks.append(
                {
                    "source": {"path": str(path), "sha256": sha256(path) if path.is_file() else ""},
                    "kind": kind,
                    "name": path.name,
                    "role": track.get("role") or path.stem,
                    "output": output,
                    "decision": decision,
                }
            )
        sync = None
        if action != "clean":
            group = request.get("group") or "Take"
            sync = {
                "decision": "create",
                "output": str(Path(request["root"]) / request["clean_dir"] / f"clean_synced_{group}.mov"),
            }
        return {
            "client": request.get("client"),
            "raw_dir": request.get("raw_dir"),
            "clean_dir": request.get("clean_dir"),
            "root": request.get("root"),
            "group": request.get("group"),
            "action": action,
            "blocked": False,
            "warnings": [],
            "tracks": tracks,
            **({"sync": sync} if sync else {}),
        }

    def preview(self, cmd: dict) -> None:
        request = cmd.get("request") or {}
        plan = self.plan_for(request)
        confirmation = hashlib.sha256(json.dumps(plan, sort_keys=True).encode()).hexdigest()
        self.pending[cmd.get("request_id") or ""] = {"plan": plan, "confirmation": confirmation, "request": request}
        emit(
            {
                "event": "preview",
                "request_id": cmd.get("request_id"),
                "plan": plan,
                "confirmation": confirmation,
            }
        )

    def confirm(self, cmd: dict) -> None:
        request_id = cmd.get("request_id")
        pending = self.pending.get(request_id or "")
        if not pending or pending["confirmation"] != cmd.get("confirmation"):
            emit({"event": "worker_error", "request_id": request_id, "error": "Preview expired. Check the recordings again."})
            return
        job_id = uuid.uuid4().hex
        record = {
            "v": PROTOCOL,
            "id": job_id,
            "state": "queued",
            "plan": pending["plan"],
            "files": [{"state": "queued"} for _ in pending["plan"]["tracks"]],
            "warnings": [],
        }
        write_job(self.queue, record)
        emit({"event": "enqueued", "request_id": request_id, "batch_id": job_id})
        threading.Thread(target=self.run_job, args=(job_id,), daemon=True).start()

    def run_job(self, job_id: str) -> None:
        path = job_path(self.queue, job_id)
        record = json.loads(path.read_text(encoding="utf-8"))
        record["state"] = "running"
        write_job(self.queue, record)
        emit({"event": "progress", "batch_id": job_id, "percent": 5})
        try:
            plan = record["plan"]
            action = plan.get("action")
            if action != "sync":
                for index, track in enumerate(plan["tracks"]):
                    if track["decision"] != "clean":
                        record["files"][index] = {"state": "skipped", "output": track["source"]["path"]}
                        continue
                    emit({"event": "file_progress", "batch_id": job_id, "file": track["source"]["path"], "percent": 20, "file_percent": 0})
                    run_cleanup(Path(track["source"]["path"]), Path(track["output"]))
                    record["files"][index] = {"state": "completed", "output": track["output"]}
                    emit({"event": "file_completed", "batch_id": job_id, "file": track["output"], "percent": 60})
            if action != "clean":
                emit({"event": "sync_progress", "batch_id": job_id, "percent": 75})
                output = publish_sync(plan, plan["tracks"])
                record["sync_output"] = output
                emit({"event": "sync_completed", "batch_id": job_id, "output": output, "percent": 95})
            record["state"] = "completed"
            write_job(self.queue, record)
            emit({"event": "batch_completed", "batch_id": job_id, "result": record, "percent": 100})
        except Exception as error:
            record["state"] = "failed"
            record["error"] = str(error)
            write_job(self.queue, record)
            emit({"event": "batch_failed", "batch_id": job_id, "error": str(error), "result": record})

    def status(self, cmd: dict) -> None:
        emit(
            {
                "event": "status",
                "request_id": cmd.get("request_id"),
                "paused": self.paused,
                "background": self.background,
                "jobs": load_jobs(self.queue),
            }
        )

    def handle(self, cmd: dict) -> bool:
        command = cmd.get("command")
        if command == "shutdown":
            emit({"event": "shutdown"})
            return False
        if command == "preview":
            self.preview(cmd)
        elif command == "confirm":
            self.confirm(cmd)
        elif command in {"status", "restore"}:
            self.status(cmd)
        elif command == "pause":
            self.paused = True
            emit({"event": "pause_requested", "request_id": cmd.get("request_id")})
        elif command == "resume":
            self.paused = False
            emit({"event": "resumed", "request_id": cmd.get("request_id")})
        elif command == "background":
            self.background = bool(cmd.get("enabled"))
            emit({"event": "background", "request_id": cmd.get("request_id")})
        elif command in {"cancel", "retry"}:
            emit({"event": "worker_error", "request_id": cmd.get("request_id"), "error": "Cancel and retry are not yet available on the Mac worker."})
        else:
            emit({"event": "worker_error", "request_id": cmd.get("request_id"), "error": f"Unknown command {command}"})
        return True


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--state", required=True)
    args = parser.parse_args()
    worker = Worker(Path(args.state))
    emit({"event": "ready", "runtime": VERSION, "frozen": True})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            cmd = json.loads(line)
        except json.JSONDecodeError:
            break
        if cmd.get("v") != PROTOCOL:
            break
        if not worker.handle(cmd):
            return 0
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        emit({"event": "worker_error", "error": str(error)})
        raise
