#!/usr/bin/env python3
"""Assemble the pinned Resemble denoiser runtime. Binaries stay out of Git."""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import platform
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TAURI = ROOT / "src-tauri"
WORKER_SRC = TAURI / "resources" / "audio"
VERSION = "5.1.0"
PROTOCOL = 2

DENOISER = {
    "url": "https://huggingface.co/moonbox-dev/resemble-enhance-ONNX/resolve/ec4120dd48d905101c97f0b291d0bf9b2d6d863b/fp16/denoiser.onnx",
    "sha256": "a4f497e3b15de0610111e25a7adf46e7fffae650d8475cfe62de1e7a629005b3",
    "name": "denoiser.onnx",
}
PYTHON_EMBED = {
    "url": "https://www.python.org/ftp/python/3.12.8/python-3.12.8-embed-amd64.zip",
    "sha256": "8d3f33be9eb810f23c102f08475af2854e50484b8e4e06275e937be61ce3d2fb",
}
PYTHON_MAC = {
    "macos-arm64": {
        "url": "https://github.com/astral-sh/python-build-standalone/releases/download/20241219/cpython-3.12.8+20241219-aarch64-apple-darwin-install_only.tar.gz",
        "sha256": "f6a470078ddebdecfc94c8de65d4cab8ac06ef0d78e5388d3499463c0dccca93",
    },
    "macos-x64": {
        "url": "https://github.com/astral-sh/python-build-standalone/releases/download/20241219/cpython-3.12.8+20241219-x86_64-apple-darwin-install_only.tar.gz",
        "sha256": "ab7a99c78c8afaf74e4ee2d2c696bb47b08ac76836608279729665a9162feb46",
    },
}
FFMPEG_WIN = {
    "url": "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-win32-x64.gz",
    "sha256": "8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77",
}

# Platform wheel sets. Hashes are filled after the first measured fetch.
WHEELS = {
    "windows-x64": [
        ("onnxruntime", "1.32.0"),
        ("numpy", "2.6.0"),
        ("protobuf", "7.37.1"),
        ("packaging", "26.4"),
        ("flatbuffers", "26.12.11"),
    ],
    "macos-arm64": [
        ("onnxruntime", "1.19.2"),
        ("numpy", "2.6.0"),
        ("protobuf", "7.37.1"),
        ("packaging", "26.4"),
        ("flatbuffers", "26.12.11"),
        ("coloredlogs", "15.0.2"),
        ("humanfriendly", "10.1"),
        ("sympy", "1.14.0"),
        ("mpmath", "1.3.0"),
    ],
    "macos-x64": [
        ("onnxruntime", "1.19.2"),
        ("numpy", "2.6.0"),
        ("protobuf", "7.37.1"),
        ("packaging", "26.4"),
        ("flatbuffers", "26.12.11"),
        ("coloredlogs", "15.0.2"),
        ("humanfriendly", "10.1"),
        ("sympy", "1.14.0"),
        ("mpmath", "1.3.0"),
    ],
    "linux-x64": [
        ("onnxruntime", "1.32.0"),
        ("numpy", "2.6.0"),
        ("protobuf", "7.37.1"),
        ("packaging", "26.4"),
        ("flatbuffers", "26.12.11"),
    ],
}

PIP_PLATFORM = {
    "windows-x64": ["--platform", "win_amd64", "--python-version", "312", "--implementation", "cp", "--abi", "cp312"],
    "macos-arm64": ["--platform", "macosx_11_0_arm64", "--python-version", "312", "--implementation", "cp", "--abi", "cp312"],
    "macos-x64": [
        "--platform",
        "macosx_11_0_universal2",
        "--platform",
        "macosx_10_13_x86_64",
        "--platform",
        "macosx_10_9_universal2",
        "--python-version",
        "312",
        "--implementation",
        "cp",
        "--abi",
        "cp312",
    ],
    "linux-x64": ["--platform", "manylinux_2_28_x86_64", "--python-version", "312", "--implementation", "cp", "--abi", "cp312"],
}

PIN_FILES = {
    "windows-x64": TAURI / "audio-runtime-windows-x64.sha256",
    "macos-arm64": TAURI / "audio-runtime-macos-arm64.sha256",
    "macos-x64": TAURI / "audio-runtime-macos-x64.sha256",
}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download(url: str, dest: Path, expected: str | None = None) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file() and expected and sha256_file(dest) == expected:
        return
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    urllib.request.urlretrieve(url, tmp)
    actual = sha256_file(tmp)
    if expected and actual != expected:
        tmp.unlink(missing_ok=True)
        raise SystemExit(f"{dest.name} checksum mismatch: {actual}")
    tmp.replace(dest)


def detect_platform() -> str:
    system = platform.system()
    machine = platform.machine().lower()
    if system == "Windows":
        return "windows-x64"
    if system == "Darwin":
        return "macos-arm64" if machine in {"arm64", "aarch64"} else "macos-x64"
    if system == "Linux" and machine in {"x86_64", "amd64"}:
        return "linux-x64"
    raise SystemExit(f"Unsupported platform {system} {machine}")


def pip_download(platform_id: str, dest: Path) -> list[Path]:
    dest.mkdir(parents=True, exist_ok=True)
    reqs = [f"{name}=={version}" for name, version in WHEELS[platform_id]]
    cmd = [
        sys.executable,
        "-m",
        "pip",
        "download",
        "--disable-pip-version-check",
        "--no-input",
        "--only-binary=:all:",
        "--dest",
        str(dest),
        *PIP_PLATFORM[platform_id],
        *reqs,
    ]
    # Pure Python wheels have no platform tag.
    subprocess.run(cmd, check=True)
    wheels = sorted(dest.glob("*.whl"))
    if not wheels:
        raise SystemExit(f"No wheels downloaded for {platform_id}")
    return wheels


def unpack_wheel(wheel: Path, site: Path) -> None:
    with zipfile.ZipFile(wheel) as archive:
        for info in archive.infolist():
            name = info.filename.replace("\\", "/")
            if name.endswith("/"):
                continue
            if ".data/" in name:
                # Keep package data, skip scripts.
                parts = name.split(".data/", 1)[1]
                if parts.startswith("scripts/"):
                    continue
                if parts.startswith("purelib/") or parts.startswith("platlib/"):
                    target = site / parts.split("/", 1)[1]
                else:
                    continue
            else:
                target = site / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(info) as src, target.open("wb") as out:
                shutil.copyfileobj(src, out)
            mode = info.external_attr >> 16
            if mode:
                target.chmod(mode)


def copy_worker(dest: Path) -> None:
    shutil.copy2(WORKER_SRC / "pepper_audio_macos.py", dest / "pepper_audio_worker.py")
    shutil.copy2(WORKER_SRC / "pepper_denoise.py", dest / "pepper_denoise.py")


def write_runtime(root: Path, platform_id: str) -> str:
    files = {}
    for path in sorted(root.rglob("*")):
        if not path.is_file() or path.name == "runtime.json":
            continue
        rel = path.relative_to(root).as_posix()
        files[rel] = sha256_file(path)
    manifest = {
        "protocol": PROTOCOL,
        "version": VERSION,
        "platform": platform_id,
        "engine": "resemble-denoiser-onnx",
        "files": files,
    }
    payload = json.dumps(manifest, indent=2, sort_keys=True) + "\n"
    runtime = root / "runtime.json"
    runtime.write_text(payload, encoding="utf-8")
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def make_executable(path: Path) -> None:
    if path.is_file():
        path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def materialize_symlinks(root: Path) -> None:
    """Replace file symlinks with copies so Tauri resource staging and install keep a regular tree.

    Python-build-standalone ships python3 -> python3.12 and similar links. Pepper's
    installer copies manifest paths with fs::copy, and runtime verification rejects
    unexpected symlink entries. Content hashes stay the same because the pin already
    follows those links.
    """
    links = [path for path in root.rglob("*") if path.is_symlink()]
    for path in links:
        if path.is_dir():
            raise SystemExit(f"Refusing directory symlink in audio runtime: {path}")
        target = path.resolve()
        if not target.is_file():
            raise SystemExit(f"Broken audio runtime symlink: {path}")
        tmp = path.with_name(path.name + ".materialized")
        shutil.copy2(target, tmp)
        path.unlink()
        tmp.replace(path)
        make_executable(path)


def assemble(platform_id: str, cache: Path, dest: Path) -> str:
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    download(DENOISER["url"], cache / DENOISER["name"], DENOISER["sha256"])
    shutil.copy2(cache / DENOISER["name"], dest / "denoiser.onnx")
    copy_worker(dest)
    wheels_dir = cache / f"wheels-{platform_id}"
    wheels = pip_download(platform_id, wheels_dir)
    site = dest / "site-packages"
    site.mkdir()
    for wheel in wheels:
        unpack_wheel(wheel, site)

    if platform_id == "windows-x64":
        embed = cache / "python-embed.zip"
        download(PYTHON_EMBED["url"], embed, PYTHON_EMBED["sha256"])
        python_dir = dest / "python"
        python_dir.mkdir()
        with zipfile.ZipFile(embed) as archive:
            archive.extractall(python_dir)
        pth = python_dir / "python312._pth"
        pth.write_text("python312.zip\n.\n../site-packages\nimport site\n", encoding="utf-8")
        ffmpeg_gz = cache / "ffmpeg-win32-x64.gz"
        download(FFMPEG_WIN["url"], ffmpeg_gz, FFMPEG_WIN["sha256"])
        ffmpeg = dest / "vendor" / "ffmpeg_bin" / "ffmpeg.exe"
        ffmpeg.parent.mkdir(parents=True)
        with gzip.open(ffmpeg_gz, "rb") as src, ffmpeg.open("wb") as out:
            shutil.copyfileobj(src, out)
    elif platform_id.startswith("macos-"):
        spec = PYTHON_MAC[platform_id]
        archive_path = cache / f"cpython-{platform_id}.tar.gz"
        download(spec["url"], archive_path, spec["sha256"])
        with tarfile.open(archive_path, "r:gz") as archive:
            archive.extractall(dest)
        python_bin = dest / "python" / "bin" / "python3"
        make_executable(python_bin)
        make_executable(dest / "python" / "bin" / "python3.12")
        materialize_symlinks(dest)
    elif platform_id == "linux-x64":
        # Local verification uses the host interpreter; ship packages are Mac/Windows.
        pass
    else:
        raise SystemExit(f"Unknown platform {platform_id}")

    digest = write_runtime(dest, platform_id)
    pin_path = PIN_FILES.get(platform_id)
    if pin_path and pin_path.is_file():
        expected = pin_path.read_text(encoding="utf-8").strip()
        if expected and expected != digest:
            raise SystemExit(
                f"{platform_id} runtime.json {digest} does not match pin {expected}"
            )
    return digest


def runtime_ready(platform_id: str, dest: Path) -> bool:
    runtime = dest / "runtime.json"
    pin_path = PIN_FILES.get(platform_id)
    if not runtime.is_file() or pin_path is None or not pin_path.is_file():
        return False
    if not (dest / "denoiser.onnx").is_file():
        return False
    if platform_id.startswith("macos-") and not (dest / "python" / "bin" / "python3").is_file():
        return False
    if platform_id == "windows-x64" and not (dest / "python" / "python.exe").is_file():
        return False
    expected = pin_path.read_text(encoding="utf-8").strip()
    if not expected or sha256_file(runtime) != expected:
        return False
    if platform_id.startswith("macos-") and any(path.is_symlink() for path in dest.rglob("*")):
        return False
    return True


def zip_package(src: Path, dest: Path) -> int:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        dest.unlink()
    with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(src.rglob("*")):
            if path.is_file():
                archive.write(path, path.relative_to(src).as_posix())
    return dest.stat().st_size


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--platform", choices=sorted(WHEELS), default=None)
    parser.add_argument("--all-ship", action="store_true", help="Fetch Windows and both Mac packages")
    parser.add_argument(
        "--ensure",
        action="store_true",
        help="Skip assembly when runtime.json already matches the platform pin",
    )
    parser.add_argument("--measure", action="store_true")
    parser.add_argument("--cache", default=str(ROOT / "src-tauri" / "target" / "audio-runtime-cache"))
    args = parser.parse_args()
    cache = Path(args.cache)
    cache.mkdir(parents=True, exist_ok=True)
    platforms = (
        ["windows-x64", "macos-arm64", "macos-x64"]
        if args.all_ship
        else [args.platform or detect_platform()]
    )
    report = []
    for platform_id in platforms:
        dest = TAURI / "resources" / "audio-runtime" / platform_id
        if args.ensure and runtime_ready(platform_id, dest):
            digest = sha256_file(dest / "runtime.json")
            print(
                json.dumps(
                    {
                        "platform": platform_id,
                        "runtime_sha256": digest,
                        "path": str(dest),
                        "ensured": True,
                    },
                    indent=2,
                )
            )
            continue
        if (
            args.ensure
            and platform_id.startswith("macos-")
            and (dest / "runtime.json").is_file()
            and (dest / "denoiser.onnx").is_file()
        ):
            pin_path = PIN_FILES.get(platform_id)
            expected = pin_path.read_text(encoding="utf-8").strip() if pin_path and pin_path.is_file() else ""
            if expected and sha256_file(dest / "runtime.json") == expected:
                materialize_symlinks(dest)
                digest = write_runtime(dest, platform_id)
                if digest != expected:
                    raise SystemExit(
                        f"{platform_id} runtime.json {digest} does not match pin {expected}"
                    )
                print(
                    json.dumps(
                        {
                            "platform": platform_id,
                            "runtime_sha256": digest,
                            "path": str(dest),
                            "ensured": True,
                            "materialized": True,
                        },
                        indent=2,
                    )
                )
                continue
        digest = assemble(platform_id, cache, dest)
        installed = sum(p.stat().st_size for p in dest.rglob("*") if p.is_file())
        compressed = None
        if args.measure:
            compressed = zip_package(dest, cache / f"{platform_id}.zip")
        report.append(
            {
                "platform": platform_id,
                "runtime_sha256": digest,
                "installed_bytes": installed,
                "compressed_bytes": compressed,
                "path": str(dest),
            }
        )
        print(json.dumps(report[-1], indent=2))
    (cache / "measure.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
