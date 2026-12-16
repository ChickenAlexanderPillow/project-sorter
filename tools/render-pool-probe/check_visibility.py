"""Optional PC A experiment. Compare stale file-not-found lookups with two controls.

Windows reads from the same share as a disposable, network-disabled Linux client.
The client can see only this fresh synthetic test directory. No host settings change.
"""
import ctypes
import json
from pathlib import Path
import subprocess
import time
import uuid

LAB = Path(r"\\NASPLUS\Vault\.pepper-render-pool-lab-v1")


def inspect_docker(*args):
    return subprocess.check_output(["docker", *args], text=True, timeout=15).strip()


def main():
    if inspect_docker("volume", "inspect", "--format", "{{.Options.device}}",
                      "n8n-1_nas_production").lower() != "//nasplus/vault":
        raise RuntimeError("Unexpected volume")
    image = inspect_docker("image", "inspect", "--format", "{{.Id}}", "alpine:latest")
    marker = LAB / "probe-v1.marker"
    for path in (LAB, marker):
        if path.lstat().st_file_attributes & 0x400:
            raise RuntimeError("Unexpected reparse point")
    if marker.read_bytes() != b"pepper-probe/1":
        raise RuntimeError("Unmarked lab")
    run = uuid.uuid4().hex
    root = LAB / run
    root.mkdir()
    if root.lstat().st_file_attributes & 0x400:
        raise RuntimeError("Unexpected reparse point")
    for name in ["started", "signal1", "signal2", "signal3"]:
        with (root / name).open("xb") as stream:
            stream.write(b"0")
    # A pre-existing filename signals that both new files have already been renamed.
    # Reversed creation order in trial 2 controls for which file was created first.
    script = ["set -euC", "cd /sample", "printf 1 | dd of=started conv=notrunc 2>/dev/null"]
    for n in range(1, 4):
        script.append(f"for i in $$(seq 1 240); do test ! -f go{n} || break; sleep 0.05; done; test -f go{n}")
        for key in (["fresh", "miss"] if n == 2 else ["miss", "fresh"]):
            script.extend([f"printf 1 > tmp{n}", f"mv tmp{n} {key}{n}"])
        script.append(f"printf 1 | dd of=signal{n} conv=notrunc 2>/dev/null")
    compose = {
        "services": {"writer": {
            "image": "alpine:latest", "pull_policy": "never", "read_only": True,
            "network_mode": "none", "cap_drop": ["ALL"],
            "security_opt": ["no-new-privileges:true"],
            "volumes": [{"type": "volume", "source": "lab", "target": "/sample",
                         "volume": {"nocopy": True, "subpath": f"{LAB.name}/{run}"}}],
            "entrypoint": ["sh", "-c"], "command": ["\n".join(script)]
        }},
        "volumes": {"lab": {"external": True, "name": "n8n-1_nas_production"}}
    }
    # Use read/write access for the existing control bytes, as in the Windows probe.
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateFileW.restype = ctypes.c_void_p

    def read(name):
        control = name == "started" or name.startswith("signal")
        h = kernel.CreateFileW(str(root / name), 0xc0000000 if control else 0x80000000,
                               7, None, 3, 0x80, None)
        if h == ctypes.c_void_p(-1).value:
            error = ctypes.get_last_error()
            if error == 2:
                return None
            raise ctypes.WinError(error)
        data, size = ctypes.create_string_buffer(2), ctypes.c_uint32()
        try:
            if not kernel.ReadFile(ctypes.c_void_p(h), data, 2, ctypes.byref(size), None):
                raise ctypes.WinError(ctypes.get_last_error())
            if size.value != 1 or data.value not in (b"0", b"1"):
                raise RuntimeError("Unexpected contents")
            return data.value
        finally:
            kernel.CloseHandle(ctypes.c_void_p(h))

    with subprocess.Popen(["docker", "compose", "-p", "pepper-visibility-" + run,
                           "-f", "-", "run", "--rm", "--no-deps", "--pull", "never", "-T", "writer"],
                          stdin=subprocess.PIPE, text=True) as process:
        process.stdin.write(json.dumps(compose))
        process.stdin.close()
        start = time.monotonic()
        while read("started") != b"1":
            if process.poll() is not None or time.monotonic() - start > 30:
                raise RuntimeError("No start signal")
            time.sleep(.025)
        observations = []
        for n in range(1, 4):
            start = time.monotonic()

            def elapsed():
                return round(1000 * (time.monotonic() - start))

            if read(f"miss{n}") is not None:
                raise RuntimeError("Expected a missing file")
            with (root / f"go{n}").open("xb") as stream:
                stream.write(b"1")
            while read(f"signal{n}") != b"1":
                if elapsed() > 15000:
                    raise RuntimeError("Signal timeout")
                time.sleep(.025)
            row = {"publishedByMs": elapsed()}
            while len(row) < 3:
                for key in ("fresh", "miss"):
                    if key not in row and read(f"{key}{n}") == b"1":
                        row[key] = elapsed()
                if elapsed() > 15000:
                    raise RuntimeError("Read timeout")
                time.sleep(.025)
            observations.append(row)
        if process.wait(timeout=15) != 0:
            raise RuntimeError("Writer failed")
    print(json.dumps({"run": run, "image": image, "trialsMs": observations}, indent=2))


if __name__ == "__main__":
    main()
