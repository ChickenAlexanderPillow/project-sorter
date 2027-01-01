import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

if (process.platform === "win32") {
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-File", join(root, "tools/render-pool/dev.ps1"), ...args],
    { stdio: "inherit", cwd: root },
  );
  child.on("exit", (code) => process.exit(code ?? 1));
} else {
  const bin = join(root, "node_modules/.bin/tauri");
  const child = spawn(bin, args, { stdio: "inherit", cwd: root });
  child.on("exit", (code) => process.exit(code ?? 1));
}
