import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

function ensureMacAudioRuntime() {
  if (process.platform !== "darwin") return;
  const python = process.env.PYTHON || "python3";
  const result = spawnSync(
    python,
    [join(root, "scripts/fetch-audio-runtime.py"), "--ensure"],
    { stdio: "inherit", cwd: root },
  );
  if (result.error) {
    console.error(
      `Pepper could not restore the bundled audio runtime: ${result.error.message}`,
    );
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (process.platform === "win32") {
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-File", join(root, "tools/render-pool/dev.ps1"), ...args],
    { stdio: "inherit", cwd: root },
  );
  child.on("exit", (code) => process.exit(code ?? 1));
} else {
  ensureMacAudioRuntime();
  const bin = join(root, "node_modules/.bin/tauri");
  const child = spawn(bin, args, { stdio: "inherit", cwd: root });
  child.on("exit", (code) => process.exit(code ?? 1));
}
