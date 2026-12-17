// Loaded before the reviewed renderer, including nested validation processes.
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const spawn = childProcess.spawn;
childProcess.spawn = function (file, args, options) {
    if (file === "ffprobe") file = process.env.PEPPER_FFPROBE || file;
    if (file === "ffmpeg") file = process.env.PEPPER_FFMPEG || file;
    return spawn.call(this, file, args, { ...options, windowsHide: true });
};
syncBuiltinESMExports();
