#!/usr/bin/env node

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, mkdir, open, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".mxf", ".m4v", ".webm", ".avi"]);
const DEFAULT_FONT = process.platform === "win32"
	? "C:\\Windows\\Fonts\\arial.ttf"
	: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
const TIMECODE_FONT = process.platform === "win32"
	? "C:\\Windows\\Fonts\\consola.ttf"
	: "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf";
const SCHEMA = "approval-review-v1";
const REVIEW_FPS = 25;

function reportTiming(stage, startedAt, details = {}) {
	console.log(JSON.stringify({ status: "timing", stage, duration_ms: Date.now() - startedAt, ...details }));
}

function usage() {
	console.log(`
Approval review renderer

Render a lightweight, client-safe 1080p approval copy with a deterministic
watermark/timecode profile and a SHA-256 manifest.

Usage:
  node scripts/approval-review-renderer.mjs render --input <4k-file> --output-dir <APPROVAL>
  node scripts/approval-review-renderer.mjs validate --input <review-file>

Options:
  --project <name>       Project/show label in the watermark
  --client <name>        Client/type label in the watermark
  --date <YYYY-MM-DD>    Date label; defaults to the current local date
  --watermark <text>     Watermark text
  --font <path>          Font file for drawtext (default: ${DEFAULT_FONT})
  --ffmpeg <path>        FFmpeg executable (default: ffmpeg)
  --ffprobe <path>       FFprobe executable (default: ffprobe)
  --force                Re-render if the output already exists
  --defer-publish        Leave validated files staged for the watcher to publish
`);
}

function parseArgs(argv) {
	const [command = "", ...rest] = argv;
	const options = { command, ffmpeg: "ffmpeg", ffprobe: "ffprobe", force: false };
	for (let i = 0; i < rest.length; i += 1) {
		const arg = rest[i];
		if (arg === "--force") options.force = true;
		else if (arg === "--defer-publish") options["defer-publish"] = true;
		else if (arg.startsWith("--") && rest[i + 1] && !rest[i + 1].startsWith("--")) options[arg.slice(2)] = rest[++i];
		else throw new Error(`Unknown or incomplete option: ${arg}`);
	}
	return options;
}

function today() {
	const now = new Date();
	return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function displayDate(isoDate) {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate));
	return match ? `${match[3]}-${match[2]}-${match[1]}` : String(isoDate);
}

function versionFromFilename(filePath) {
	const stem = path.basename(filePath, path.extname(filePath));
	const match = stem.match(/^(.*?)[_\s-]v(\d+)$/i);
	return match ? `V${Number(match[2])}` : "";
}

function hashBuffer(buffer) {
	return createHash("sha256").update(buffer).digest("hex");
}

async function sha256File(filePath, { timeoutMs = 0, onProgress } = {}) {
	return await new Promise((resolve, reject) => {
		const hash = createHash("sha256");
		const stream = createReadStream(filePath, { highWaterMark: 1024 * 1024 });
		let bytes = 0;
		let lastProgress = Date.now();
		const timeout = timeoutMs > 0 ? setTimeout(() => {
			stream.destroy(new Error(`hashing ${filePath} timed out after ${timeoutMs}ms`));
		}, timeoutMs) : null;
		stream.on("data", (chunk) => hash.update(chunk));
		stream.on("data", (chunk) => {
			bytes += chunk.length;
			if (onProgress && Date.now() - lastProgress >= 10000) {
				lastProgress = Date.now();
				onProgress(bytes);
			}
		});
		stream.on("error", (error) => { if (timeout) clearTimeout(timeout); reject(error); });
		stream.on("end", () => { if (timeout) clearTimeout(timeout); resolve(hash.digest("hex")); });
	});
}

async function syncFile(filePath) {
	const handle = await open(filePath, "r+");
	try { await handle.sync(); } finally { await handle.close(); }
}

function run(command, args, { timeoutMs = 0, duration = 0 } = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		let timedOut = false;
		const timeout = timeoutMs > 0 ? setTimeout(() => {
			timedOut = true;
			child.kill("SIGTERM");
			setTimeout(() => child.kill("SIGKILL"), 5000).unref();
		}, timeoutMs) : null;
		child.stdout.on("data", (chunk) => {
			stdout += chunk.toString();
			if (!duration) return;
			const lines = stdout.split("\n");
			stdout = lines.pop();
			for (const line of lines) {
				const time = /^out_time_us=(\d+)$/.exec(line.trim());
				if (time) console.log("encoded-percent=" + Math.min(100, Math.floor(Number(time[1]) / (duration * 10000))));
			}
		});
		child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
		child.on("error", (error) => { if (timeout) clearTimeout(timeout); reject(error); });
		child.on("close", (code) => {
			if (timeout) clearTimeout(timeout);
			if (timedOut) {
				reject(new Error(`${command} timed out after ${timeoutMs}ms`));
				return;
			}
			if (code === 0) resolve({ stdout, stderr });
			else reject(new Error(`${command} exited with code ${code}\n${stderr.trim()}`));
		});
	});
}

async function clientLabelFontSize(ffmpeg,font,textPath){
    const filter=`drawtext=fontfile='${escapeFilterPath(font)}':textfile='${escapeFilterPath(textPath)}':expansion=none:fontcolor=white:fontsize=25:x=0:y=0`;
    const pixels=await new Promise((resolve,reject)=>{
        const process=spawn(ffmpeg||'ffmpeg',['-v','error','-f','lavfi','-i','color=black:s=16384x64:d=0.04','-vf',filter,'-frames:v','1','-pix_fmt','gray','-f','rawvideo','pipe:1'],{stdio:['ignore','pipe','pipe']});
        const chunks=[];let error='';const timer=setTimeout(()=>{process.kill();reject(new Error('Client label measurement timed out'));},30000);
        process.stdout.on('data',chunk=>chunks.push(chunk));process.stderr.on('data',chunk=>error+=chunk);
        process.on('error',e=>{clearTimeout(timer);reject(e);});process.on('close',code=>{clearTimeout(timer);if(code===0)resolve(Buffer.concat(chunks));else reject(new Error(error));});
    });
    let right=0;
    for(let y=0;y<64;y++)for(let x=right;x<16384;x++)if(pixels[y*16384+x]>32)right=Math.max(right,x);
    return Math.min(25,Math.floor(25*1050/Math.max(1,right+4)*100)/100);
}

async function exists(filePath) {
	try { await access(filePath); return true; } catch { return false; }
}

function escapeFilterText(value) {
	return String(value)
		.replaceAll("\\", "\\\\")
		.replaceAll(":", "\\:")
		.replaceAll("'", "\\'")
		.replaceAll("%", "\\%");
}

function escapeFilterPath(value) {
	return String(value)
		.replaceAll("\\", "/")
		.replaceAll(":", "\\:")
		.replaceAll("'", "\\'");
}

function outputName(inputPath) {
	const parsed = path.parse(inputPath);
	return `${parsed.name}_APPROVAL_1080p_WM_TC.mp4`;
}

function getManifestPath(videoPath) {
	const videoDir = path.dirname(videoPath);
	const dirName = path.basename(videoDir);
	const videoName = `${path.basename(videoPath)}.review.json`;
	if (dirName === ".staging") return path.join(path.dirname(videoDir), "JSON", ".staging", videoName);
	if (dirName === "SUPERSEDED") return path.join(path.dirname(videoDir), "JSON", "SUPERSEDED", videoName);
	return path.join(videoDir, "JSON", videoName);
}

function fileFingerprint(fileStats) {
	return `${fileStats.size}:${fileStats.mtimeMs}`;
}

async function probe(ffprobe, filePath) {
	const result = await run(ffprobe, [
		"-v", "error",
		"-show_entries", "format=duration:stream=index,codec_type,width,height,r_frame_rate,codec_name,pix_fmt:stream_side_data=rotation",
		"-of", "json",
		filePath,
	]);
	return JSON.parse(result.stdout);
}

async function validateSource(inputPath, ffprobe) {
	const metadata = await probe(ffprobe, inputPath);
	const streams = metadata.streams ?? [];
	const video = streams.find((stream) => stream.codec_type === "video");
	const audio = streams.find((stream) => stream.codec_type === "audio");
	const duration = Number(metadata.format?.duration);
	if (!video) throw new Error("Source is not a finalized video file (no readable video stream)");
	if (!audio) throw new Error("Source is not a finalized video file (no readable audio stream)");
	if (!Number.isFinite(duration) || duration <= 0) throw new Error("Source is not a finalized video file (duration is unavailable)");
	const cudaResize = video.width === 3840 && video.height === 2160 && video.pix_fmt === "yuv420p"
		&& ["h264", "hevc"].includes(video.codec_name) && !video.side_data_list?.some(item => item.rotation);
	return { duration, cudaResize, videoCodec: video.codec_name, audioCodec: audio.codec_name };
}

function canonicalManifest(manifest) {
	const { integrity_sha256: ignored, ...payload } = manifest;
	return JSON.stringify(payload);
}

async function validateReview(videoPath, ffprobe, { knownOutputHash } = {}) {
	let manifestPath = getManifestPath(videoPath);
	if (!(await exists(videoPath))) throw new Error(`Review file not found: ${videoPath}`);
	if (!(await exists(manifestPath)) && await exists(`${videoPath}.review.json`)) manifestPath = `${videoPath}.review.json`;
	if (!(await exists(manifestPath))) throw new Error(`Review manifest not found: ${manifestPath}`);

	const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
	const actualOutputHash = knownOutputHash ?? await sha256File(videoPath);
	const expectedIntegrity = hashBuffer(Buffer.from(canonicalManifest(manifest)));
	if (manifest.integrity_sha256 !== expectedIntegrity) throw new Error("Review manifest integrity hash does not match");
	if (manifest.output_sha256 !== actualOutputHash) throw new Error("Review output hash does not match the manifest");
	if (manifest.schema !== SCHEMA) throw new Error(`Unsupported review manifest schema: ${manifest.schema}`);
	if (!manifest.watermark_profile) throw new Error("Review manifest does not declare a watermark profile");
	if (manifest.timecode !== true) throw new Error("Review manifest does not declare timecode");
	if (manifest.render_profile !== "1080p-review-v3") throw new Error("Unexpected review render profile");
	if (manifest.frame_rate !== REVIEW_FPS) throw new Error(`Unexpected review frame rate: ${manifest.frame_rate}`);

	const metadata = await probe(ffprobe, videoPath);
	const video = (metadata.streams ?? []).find((stream) => stream.codec_type === "video");
	const audio = (metadata.streams ?? []).find((stream) => stream.codec_type === "audio");
	if (!video || video.width !== 1920 || video.height !== 1080) throw new Error("Review file is not 1920x1080");
	if (video.r_frame_rate !== `${REVIEW_FPS}/1`) throw new Error(`Review file is not ${REVIEW_FPS}fps`);
	if (!audio) throw new Error("Review file does not contain an audio stream");

	return { videoPath, manifestPath, output_sha256: actualOutputHash, width: video.width, height: video.height, duration: metadata.format?.duration };
}

async function waitForWriteback(temporaryOutputPath) {
	const settleTimeoutMs = Number.parseInt(process.env.NAS_RENDER_SETTLE_TIMEOUT_MS ?? "60000", 10);
	const settlePollMs = Number.parseInt(process.env.NAS_RENDER_SETTLE_POLL_MS ?? "5000", 10);
	const requiredQuietMs = Number.parseInt(process.env.NAS_RENDER_QUIET_MS ?? "15000", 10);
	const settleStartedAt = Date.now();
	let previousStats = await stat(temporaryOutputPath);
	let quietMs = 0;
	console.log(JSON.stringify({ status: "progress", phase: "waiting for NAS writeback", timeoutMs: settleTimeoutMs, requiredQuietMs }));
	while (quietMs < requiredQuietMs && Date.now() - settleStartedAt < settleTimeoutMs) {
		await new Promise((resolve) => setTimeout(resolve, settlePollMs));
		await syncFile(temporaryOutputPath);
		const currentStats = await stat(temporaryOutputPath);
		if (fileFingerprint(previousStats) === fileFingerprint(currentStats)) quietMs += settlePollMs;
		else quietMs = 0;
		previousStats = currentStats;
	}
	if (quietMs < requiredQuietMs) {
		throw new Error(`Staged review file did not settle on the NAS within ${settleTimeoutMs}ms`);
	}
	console.log(JSON.stringify({ status: "progress", phase: "NAS writeback settled", quietMs }));
	reportTiming("nas_writeback_settle", settleStartedAt, { quiet_ms: quietMs });
}

async function hashSource(inputPath, sourceHashMode) {
	let inputHash = null;
	if (sourceHashMode === "sha256") {
		console.log(JSON.stringify({ status: "progress", phase: "hashing source", input: inputPath }));
		const sourceHashStartedAt = Date.now();
		inputHash = await sha256File(inputPath, {
			timeoutMs: Number.parseInt(process.env.HASH_TIMEOUT_MS ?? "3600000", 10),
			onProgress: (bytes) => console.log(JSON.stringify({ status: "progress", phase: "hashing source", bytes })),
		});
		reportTiming("source_hash", sourceHashStartedAt);
	}
	return inputHash;
}

async function render(options) {
	if (!options.input || !options["output-dir"]) throw new Error("render requires --input and --output-dir");
	const renderStartedAt = Date.now();
	const inputPath = path.resolve(options.input);
	const outputDir = path.resolve(options["output-dir"]);
	const inputStats = await stat(inputPath);
	if (!inputStats.isFile()) throw new Error(`Input is not a file: ${inputPath}`);
	if (!VIDEO_EXTENSIONS.has(path.extname(inputPath).toLowerCase())) throw new Error(`Unsupported video extension: ${path.extname(inputPath)}`);
	// Check the container before force mode removes/replaces any prior approval.
	const sourceValidationStartedAt = Date.now();
	const sourceMetadata = await validateSource(inputPath, options.ffprobe);
	reportTiming("source_validation", sourceValidationStartedAt, { source_duration_seconds: sourceMetadata.duration, source_size_bytes: inputStats.size });
	await mkdir(outputDir, { recursive: true });

	const outputPath = path.join(outputDir, outputName(inputPath));
	const manifestPath = getManifestPath(outputPath);
	const legacyManifestPath = `${outputPath}.review.json`;
	const stagingDir = path.join(outputDir, ".staging");
	// A prior killed FFmpeg process may have left a partial final file behind.
	// It is safe to remove only an output with no accompanying manifest.
	if (options.force && !options["defer-publish"]) {
		await unlink(outputPath).catch(() => {});
		await unlink(manifestPath).catch(() => {});
		await unlink(legacyManifestPath).catch(() => {});
	} else {
		if (!(await exists(manifestPath)) && await exists(legacyManifestPath)) {
			await mkdir(path.dirname(manifestPath), { recursive: true });
			await rename(legacyManifestPath, manifestPath);
		}
		if (await exists(outputPath) && !(await exists(manifestPath))) await unlink(outputPath);
	}
	if (!options.force && (await exists(outputPath) || await exists(manifestPath))) {
		throw new Error(`Output already exists; use --force to replace it: ${outputPath}`);
	}
	await mkdir(stagingDir, { recursive: true });
	const temporaryOutputPath = path.join(stagingDir, `${path.basename(outputPath)}.part-${process.pid}.mp4`);
	const temporaryManifestPath = getManifestPath(temporaryOutputPath);
	await mkdir(path.dirname(temporaryManifestPath), { recursive: true });
	for (const temporaryPath of [temporaryOutputPath, temporaryManifestPath]) {
		if (await exists(temporaryPath)) await unlink(temporaryPath);
	}

	const project = options.project ?? "PROJECT";
	const client = options.client ?? "CLIENT";
	const version = versionFromFilename(inputPath);
	const date = options.date ?? today();
	const watermark = options.watermark ?? "FOR REVIEW ONLY";
	const font = options.font ?? DEFAULT_FONT;
	const ffmpegThreads = Number.parseInt(process.env.FFMPEG_THREADS ?? "2", 10);
	const sourceHashMode = (process.env.SOURCE_HASH_MODE ?? "fingerprint").toLowerCase();
	if (!["fingerprint", "sha256"].includes(sourceHashMode)) throw new Error(`Unsupported SOURCE_HASH_MODE: ${sourceHashMode}`);
	const sourceFingerprint = fileFingerprint(inputStats);
	const requestedEncoder = process.env.VIDEO_ENCODER ?? "auto";
	const nvencPreset = (process.env.NVENC_PRESET ?? "p4").toLowerCase();
	if (!/^p[1-7]$/.test(nvencPreset)) throw new Error(`Unsupported NVENC_PRESET: ${nvencPreset}`);
	const encoderArgs = (encoder) => encoder === "h264_nvenc"
		? ["-c:v", "h264_nvenc", "-preset", nvencPreset, "-rc", "vbr", "-cq", "24", "-b:v", "0"]
		: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "22"];
	if (!(await exists(font))) throw new Error(`Font file not found: ${font}`);
	if (!(await exists(TIMECODE_FONT))) throw new Error(`Timecode font file not found: ${TIMECODE_FONT}`);

    const labelPath=path.join(stagingDir,`client-label-${process.pid}.txt`);
    await writeFile(labelPath,client,'utf8');
    let clientFont;
    try{clientFont=await clientLabelFontSize(options.ffmpeg,font,labelPath);}catch(error){await unlink(labelPath).catch(()=>{});throw error;}
	const watermarkProfile = `bottom-footer-v1:${watermark}`;
	const drawFont = `fontfile='${escapeFilterPath(font)}'`;
	const timecodeFont = `fontfile='${escapeFilterPath(TIMECODE_FONT)}'`;
	const approvalTitle = version ? `FOR APPROVAL ONLY  |  ${version}` : "FOR APPROVAL ONLY";
	const reviewDate = displayDate(date);
	const overlayFilter = (cuda) => [
		cuda ? "[0:v]scale_cuda=1920:1080:format=yuv420p,hwdownload,format=yuv420p," :
		"[0:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,",
		`fps=${REVIEW_FPS},format=yuv420p,` +
			`drawbox=x=iw*0.03:y=ih*0.80+55:w=iw*0.94:h=ih*0.08:color=black@0.68:t=fill,` +
			`drawbox=x=iw*0.03:y=ih*0.80+55:w=iw*0.94:h=ih*0.08:color=white@0.22:t=1,` +
			`drawtext=${drawFont}:textfile='${escapeFilterPath(labelPath)}':expansion=none:x=w*0.05:y=h*0.80+73:fontsize=${clientFont}:fontcolor=white@0.98,` +
			`drawtext=${timecodeFont}:timecode='00\\:00\\:00\\:00':r=${REVIEW_FPS}:x=w*0.05:y=h*0.80+110:fontsize=21:fontcolor=white@0.88,` +
			`drawtext=${drawFont}:text='${approvalTitle}':x=w*0.95-tw:y=h*0.80+73:fontsize=23:fontcolor=white@0.98,` +
			`drawtext=${drawFont}:text='${reviewDate}':x=w*0.95-tw:y=h*0.80+110:fontsize=18:fontcolor=white@0.84,` +
		`format=yuv420p[video]`,
	].join("");

	const encode = async (encoder, cuda = false) => {
		const encodeStartedAt = Date.now();
		console.log(JSON.stringify({ status: "progress", phase: "encoding", encoder, input: inputPath }));
		console.log("encoded-percent=0");
		await run(options.ffmpeg, [
			"-hide_banner", "-nostats", "-progress", "pipe:1", "-y", "-xerror",
			...(cuda ? ["-hwaccel", "cuda", "-hwaccel_output_format", "cuda"] : []), "-i", inputPath,
			"-threads", String(ffmpegThreads), "-filter_threads", String(ffmpegThreads), "-filter_complex_threads", String(ffmpegThreads),
			"-filter_complex", overlayFilter(cuda), "-map", "[video]", "-map", "0:a?",
			...encoderArgs(encoder), "-pix_fmt", "yuv420p",
			// Keep MP4 muxing single-pass on the NAS. Faststart relocates the
			// moov atom in a second pass, which can leave stale/corrupt reads on
			// the CIFS share even after FFmpeg exits successfully.
			"-c:a", "aac", "-b:a", "160k", temporaryOutputPath,
		], { duration: sourceMetadata.duration, timeoutMs: Number.parseInt(process.env.FFMPEG_TIMEOUT_MS ?? "3600000", 10) });
		reportTiming("encoding", encodeStartedAt, { encoder, cuda, preset: encoder === "h264_nvenc" ? nvencPreset : "veryfast" });
	};
	try {
		const encoder = requestedEncoder === "auto" ? "h264_nvenc" : requestedEncoder;
		if (sourceMetadata.cudaResize && encoder === "h264_nvenc") {
			try {
				await encode(encoder, true);
			} catch (error) {
				if (!/cuda|cuvid|hwdownload|hardware device|hwaccel/i.test(error.message)) throw error;
				await unlink(temporaryOutputPath).catch(() => {});
				console.log(JSON.stringify({ status: "progress", phase: "retrying with CPU resize" }));
				await encode(encoder);
			}
		} else await encode(encoder);
	} catch (error) {
		if (requestedEncoder !== "auto" || !/nvenc|nvidia|encode\.so/i.test(error.message)) throw error;
		await unlink(temporaryOutputPath).catch(() => {});
		console.log(JSON.stringify({ status: "progress", phase: "gpu unavailable; falling back to CPU", error: error.message }));
		await encode("libx264");
	} finally {
        await unlink(labelPath).catch(()=>{});
    }
	// Hash the independent input during writeback. Never read the staged
	// output until it has passed the full NAS quiet period.
	await syncFile(temporaryOutputPath);
	const [inputHash] = await Promise.all([
		hashSource(inputPath, sourceHashMode),
		waitForWriteback(temporaryOutputPath),
	]);
	const afterEncodeStats = await stat(inputPath);
	if (fileFingerprint(afterEncodeStats) !== sourceFingerprint) throw new Error("Source changed during render; approval output discarded");
	console.log(JSON.stringify({ status: "progress", phase: "hashing output", output: temporaryOutputPath }));
	const outputHashStartedAt = Date.now();
	const outputHash = await sha256File(temporaryOutputPath, {
		timeoutMs: Number.parseInt(process.env.HASH_TIMEOUT_MS ?? "3600000", 10),
	});
	const outputSizeBytes = (await stat(temporaryOutputPath)).size;
	reportTiming("output_hash", outputHashStartedAt, { output_size_bytes: outputSizeBytes });
	const manifest = {
		schema: SCHEMA,
		 source_path: inputPath,
		source_sha256: inputHash,
		source_fingerprint: sourceFingerprint,
		output_path: outputPath,
		output_sha256: outputHash,
		watermark_profile: watermarkProfile,
		timecode: true,
		project,
		client,
		date,
		render_profile: "1080p-review-v3",
		frame_rate: REVIEW_FPS,
		created_at: new Date().toISOString(),
	};
	manifest.integrity_sha256 = hashBuffer(Buffer.from(canonicalManifest(manifest)));
	await writeFile(temporaryManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
	await syncFile(temporaryManifestPath);
	const stagedValidationStartedAt = Date.now();
	// The output digest was just computed after the NAS settle check. Reuse it
	// for this manifest validation and leave independent reads to the watcher.
	const validation = await validateReview(temporaryOutputPath, options.ffprobe, { knownOutputHash: outputHash });
	reportTiming("staged_validation", stagedValidationStartedAt, { output_hash_reused: true });
	if (options["defer-publish"]) {
		console.log(JSON.stringify({
			status: "ok",
			...validation,
			videoPath: outputPath,
			manifestPath,
			stagedVideoPath: temporaryOutputPath,
			stagedManifestPath: temporaryManifestPath,
			manifest,
			render_duration_ms: Date.now() - renderStartedAt,
		}));
		return;
	}
	// Publish the manifest first and the MP4 last. Consumers that watch for the
	// final video name only see it after encoding, hashing, and validation finish.
	await rename(temporaryManifestPath, manifestPath);
	await rename(temporaryOutputPath, outputPath);
	console.log(JSON.stringify({ status: "ok", ...validation, videoPath: outputPath, manifestPath, manifest, render_duration_ms: Date.now() - renderStartedAt }));
}

async function main() {
	const options = parseArgs(process.argv.slice(2));
	if (!options.command || options.command === "help" || options.command === "--help") { usage(); return; }
	if (options.command === "render") await render(options);
	else if (options.command === "validate-source") {
		if (!options.input) throw new Error("validate-source requires --input");
		const inputPath = path.resolve(options.input);
		const result = await validateSource(inputPath, options.ffprobe);
		console.log(JSON.stringify({ status: "ok", inputPath, ...result }));
	}
	else if (options.command === "validate") {
		if (!options.input) throw new Error("validate requires --input");
		console.log(JSON.stringify({ status: "ok", ...(await validateReview(path.resolve(options.input), options.ffprobe)) }));
	} else throw new Error(`Unknown command: ${options.command}`);
}

main().catch((error) => {
	console.error(`[approval-review-renderer] ${error.message}`);
	process.exitCode = 1;
});
