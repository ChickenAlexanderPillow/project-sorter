"""Compare client read modes when a second SMB client replaces the same name."""
import ctypes as c
import hashlib
import json
import subprocess
import sys
import time
import uuid
from check_visibility import LAB, inspect_docker

K = c.WinDLL("kernel32", use_last_error=True)
K.CreateFileW.restype = c.c_void_p
READ, RW = 0x80000000, 0xc0000000
DIRECT, THROUGH, REPARSE = 0x20000000, 0x80000000, 0x200000
SIZE = 65536
buffer = c.create_string_buffer(SIZE + 65536)
address = c.c_void_p((c.addressof(buffer) + 65535) & ~65535)


def read(path, access, flags, share=7):
    h = c.c_void_p(K.CreateFileW(str(path), access, share, None, 3, flags, None))
    if h.value == c.c_void_p(-1).value:
        raise c.WinError(c.get_last_error())
    try:
        n = c.c_uint32()
        if not K.ReadFile(h, address, SIZE, c.byref(n), None):
            raise c.WinError(c.get_last_error())
        return c.string_at(address, n.value)
    finally:
        K.CloseHandle(h)


def main():
    marker = LAB / "probe-v1.marker"
    if any(p.lstat().st_file_attributes & 0x400 for p in (LAB, marker)):
        raise RuntimeError("Reparse point")
    if marker.read_bytes() != b"pepper-probe/1":
        raise RuntimeError("Unexpected lab")
    if inspect_docker("volume", "inspect", "--format", "{{.Options.device}}",
                      "n8n-1_nas_production").lower() != "//nasplus/vault":
        raise RuntimeError("Unexpected volume")
    run = uuid.uuid4().hex
    root = LAB / run
    root.mkdir()
    if root.lstat().st_file_attributes & 0x400:
        raise RuntimeError("Unsafe root")
    print("Run",run,flush=True)
    variants = {"normal": (RW, THROUGH), "direct": (READ, DIRECT | THROUGH),
                "reparse": (READ, REPARSE), "alternate": (READ, 0x80),
                "random": (READ, 0x10000000), "readonly": (READ, 0x80),
                "attr": (READ | 0x10000, THROUGH), "exclusive": (READ, 0x80, 0)}
    gaps = [7, 9, 11, 13, 15, 17, 19, 21, 25, 29]
    quiet = "--quiet" in sys.argv
    burst = "--burst" in sys.argv
    if quiet:
        variants = {f"gap{g}s": (RW, THROUGH) for g in gaps}
    if burst:
        variants = {"burst": (RW, THROUGH)}
    script = ["set -eu", "cd /sample", "sleep 2"]
    base = b"x" * 32768
    expected = {hashlib.sha256(base + bytes([n])*n).digest(): n for n in range(4)}
    for key in variants:
        (root / key).write_bytes(base)
        for n in range(1, 4):
            (root / (key+str(n))).write_bytes(base + bytes([n])*n)
    for n in range(1, 4):
        for key in variants:
            script.append(f"for i in $$(seq 1 10); do mv -f {key}{n} {key} && break; sleep 0.1; done")
        script.append("sleep 1")
    config = {
        "services": {"writer": {
            "image": "alpine:latest", "pull_policy": "never", "read_only": True,
            "network_mode": "none", "cap_drop": ["ALL"], "security_opt": ["no-new-privileges:true"],
            "volumes": [{"type": "volume", "source": "lab", "target": "/sample",
                         "volume": {"nocopy": True, "subpath": f"{LAB.name}/{run}"}}],
            "entrypoint": ["sh", "-c"], "command": ["\n".join(script)]
        }},
        "volumes": {"lab": {"external": True, "name": "n8n-1_nas_production"}}
    }
    with subprocess.Popen(["docker", "compose", "-p", "pepper-replace-" + run, "-f", "-",
                           "run", "--rm", "--no-deps", "--pull", "never", "-T", "writer"],
                          stdin=subprocess.PIPE, text=True) as process:
        process.stdin.write(json.dumps(config))
        process.stdin.close()
        stamp = time.monotonic()
        seen = {key: [] for key in variants}
        iteration = 0
        stopped = False
        while time.monotonic() - stamp < (30 if quiet or burst else 14):
            if burst and not stopped and time.monotonic() - stamp > 7:
                time.sleep(20)
                stopped = True
            for key, variant in variants.items():
                if quiet and seen[key] and (len(seen[key]) > 1 or
                        time.monotonic()-stamp < int(key[3:-1])):
                    continue
                try:
                    if key == "alternate" and iteration % 2:
                        variant = (RW, THROUGH)
                    data = read(root/key, *variant)
                    version = expected.get(hashlib.sha256(data).digest(), "invalid")
                except OSError as exc:
                    version = "error-%s" % exc.winerror
                if quiet or not seen[key] or seen[key][-1][0] != version:
                    seen[key].append((version, round(time.monotonic()-stamp, 3)))
            iteration += 1
            time.sleep(.015)
        print(json.dumps({key:values[:10] for key,values in seen.items()}))
        if process.wait(timeout=30):
            raise RuntimeError("Writer failed")
        print("Unmoved stages",sorted(p.name for p in root.iterdir() if p.name[-1].isdigit()))
        if burst:
            versions = [v for v, _ in seen["burst"]]
            if versions[0] != 0 or versions[-1] != 3 or any(type(v) != int for v in versions) or versions != sorted(versions):
                raise RuntimeError("Invalid, stale or reversed burst results")


if __name__ == "__main__":
    main()
