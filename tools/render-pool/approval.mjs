// Read-only watcher planning primitives adapted from approval-watcher.mjs (3937bb4e).
// Only private attempt files may be written here. The Windows owner executes all moves.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

function folderIdentity(exportsDir) {
	let clientFolderPath = path.dirname(exportsDir);
	while (path.basename(clientFolderPath).startsWith("_")) clientFolderPath = path.dirname(clientFolderPath);
	const clientFolder = path.basename(clientFolderPath).trim();
	const separator = clientFolder.lastIndexOf("_");
	if (separator <= 0 || separator === clientFolder.length - 1) {
		throw new Error(`Cannot infer client and type from folder name: ${clientFolder}; expected CLIENT_TYPE`);
	}
	const suffix = clientFolder.slice(separator + 1).trim().toUpperCase();
	return {
		clientFolder,
		client: clientFolder.slice(0, separator).trim(),
		type: suffix,
		project: path.basename(path.dirname(clientFolderPath)),
	};
}

async function manifestClient(exportsDir, fallback) {
    let metadata;
    try{metadata=JSON.parse(await readFile(path.join(path.dirname(exportsDir),'.pepper-client.json'),'utf8'));}
    catch(error){if(error.code==='ENOENT')return fallback;throw error;}
    if(metadata.identity==null)return fallback;
    const companies=metadata.identity.companies;
    if(!Array.isArray(companies)||!companies.length||companies.some(c=>typeof c.name!=='string'||!c.name.trim()))throw new Error('Invalid client companies manifest');
    return [...new Map(companies.map(c=>[c.name.trim().toLocaleLowerCase('en-GB'),c.name.trim()])).values()].join(' & ');
}

function projectDetails(exportsDir, assetKey = "") {
	const identity = folderIdentity(exportsDir);
	// Existing asset names take precedence for legacy spelling and naming.
	// The folder still supplies the category, while the stem supplies the
	// client display name when it carries the same category token.
	const escapedType = identity.type.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const legacyClient = assetKey.match(new RegExp(`^(.*?)_${escapedType}(?=$|[\\s_-])`, "i"))?.[1]?.trim();
	return {
		project: identity.project,
		client: legacyClient || identity.client,
		type: identity.type,
	};
}

function assetVersion(filePath) {
	const stem = path.basename(filePath, path.extname(filePath));
	const match = stem.match(/^(.*?)[_\s-]v(\d+)$/i);
	return { assetKey: match?.[1] ?? stem, version: match ? Number(match[2]) : 0 };
}

function sourceAssetKey(fileName) {
	const sourceName = fileName.replace(/_APPROVAL_1080p_WM_TC\.mp4$/i, ".mp4");
	return assetVersion(sourceName);
}

async function historicalAssetKeys(exportsDir, state, excludeInputPath = "") {
	const identity = folderIdentity(exportsDir);
	const keys = new Map();
	const add = (name, versionHint = 0) => {
		if (!name) return;
		const parsed = sourceAssetKey(path.basename(name));
		const typeToken = new RegExp(`(?:^|[_\\s-])${identity.type}(?:$|[_\\s-])`, "i");
		if (!typeToken.test(parsed.assetKey)) return;
		const key = parsed.assetKey.trim();
		const normalized = key.toLocaleLowerCase("en-GB");
		keys.set(normalized, {
			assetKey: keys.get(normalized)?.assetKey ?? key,
			// An established unversioned deliverable is the first version in its series.
			maxVersion: Math.max(keys.get(normalized)?.maxVersion ?? 0, parsed.version || 1, Number(versionHint) || 0),
			hasHistory: true,
		});
	};
	for (const [assetKey, frameState] of Object.entries(state.frameio ?? {})) add(`${assetKey}.mp4`, frameState.version);
	for (const [sourcePath, processed] of Object.entries(state.processed ?? {})) {
		add(sourcePath);
		add(processed.pending_source);
	}
	const folders = [
		path.join(exportsDir, "APPROVAL", "PENDING"),
		path.join(exportsDir, "APPROVAL", "PENDING", "_SUPERSEDED"),
		path.join(exportsDir, "APPROVAL"),
		path.join(exportsDir, "APPROVAL", "SUPERSEDED"),
		exportsDir,
	];
	for (const folder of folders) {
		let entries;
		try { entries = await readdir(folder, { withFileTypes: true }); } catch (e) { if (e.code === "ENOENT") continue; throw e; }
		for (const entry of entries) {
			if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".mp4")) continue;
			const fullPath = path.join(folder, entry.name);
			if (excludeInputPath && path.resolve(fullPath).toLowerCase() === path.resolve(excludeInputPath).toLowerCase()) continue;
			add(entry.name);
		}
	}
	return [...keys.values()];
}

async function normalizeExport(inputPath, exportsDir, state) {
	const identity = folderIdentity(exportsDir);
	const parsedInput = assetVersion(inputPath);
	const history = await historicalAssetKeys(exportsDir, state, inputPath);
	const inputKey = parsedInput.assetKey.toLocaleLowerCase("en-GB");
	const matchingHistory = history.find((entry) => entry.assetKey.toLocaleLowerCase("en-GB") === inputKey);
	const defaultKey = identity.clientFolder;
	const isDefaultCanonical = defaultKey.toLocaleLowerCase("en-GB") === inputKey;
	if (parsedInput.version > 0 && (matchingHistory || isDefaultCanonical)) {
		const latestVersion = matchingHistory?.maxVersion ?? 0;
		if (parsedInput.version <= latestVersion) {
            // The only safe duplicate is an interrupted publication with matching evidence.
            if (parsedInput.version !== latestVersion || !await matchingReview(inputPath))
                throw new Error("Version already exists");
		}
		return inputPath;
	}
	// When an export uses only a generic title (for example "Exhibitor Spotlight"),
	// continue the established client-prefixed series in this folder. The generic
	// stem may also appear in watcher state after an older image processed it.
	const clientPrefixedHistory = history.filter((entry) =>
		entry.assetKey.toLocaleLowerCase("en-GB").startsWith(`${identity.client.toLocaleLowerCase("en-GB")}_`));
	const candidateHistory = clientPrefixedHistory.length === 1 ? clientPrefixedHistory : history;
	if (candidateHistory.length > 1) {
		throw new Error(`Multiple asset histories match ${identity.clientFolder}; cannot safely assign this export to one series`);
	}
	let assetKey;
	let nextVersion;
	if (candidateHistory.length === 1) {
		assetKey = candidateHistory[0].assetKey;
		nextVersion = Math.max(1, candidateHistory[0].maxVersion + 1);
	} else {
		assetKey = defaultKey;
		nextVersion = 1;
	}
	const targetPath = path.join(exportsDir, `${assetKey}_V${nextVersion}.mp4`);
	if (path.resolve(targetPath).toLowerCase() === path.resolve(inputPath).toLowerCase()) return inputPath;
	if (await exists(targetPath)) throw new Error(`Version destination already exists; refusing to overwrite: ${targetPath}`);
    return targetPath;
}

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [action, root, alias, attempt, refresh, sourceHash] = process.argv.slice(2);
if (!path.isAbsolute(root)
    || !/^[a-f0-9]{32}$/.test(attempt) || !/^[a-f0-9]{64}$/.test(sourceHash)
    || !["prepare", "publication"].includes(action)) throw new Error("Invalid approval request");
const abs = rel => {
    if (!rel.startsWith("media/") && !rel.startsWith("attempts/" + attempt + "/")
        || rel.split("/").some(part => !part || /[\\:]/.test(part) || /[. ]$/.test(part)))
        throw new Error("Unsafe relative path");
    return rel.startsWith("media/") ? path.join(root, rel.slice(6)) : path.join(root, ".pepper/render-pool/v1", rel);
};
const original = abs(alias);
const folder = alias.split("/03_EXPORTS/")[0] + "/03_EXPORTS";
const exportsDir = abs(folder);
const review = folder + "/APPROVAL";
const privateDir = "attempts/" + attempt;
const statePath = folder + "/_state/approval-watcher.json";
const marker = folder + "/.pepper-approval-refresh.json";
const identityPath = path.join(path.dirname(exportsDir), ".pepper-client.json");
const portableRoot = ((process.env.PEPPER_APPROVAL_PORTABLE_ROOT || "").trim() || "/production/The Huddle/Production").replace(/\/+$/, "");
const portable = rel => portableRoot + "/" + rel.slice("media/".length);
const relative = name => "media/" + path.relative(root, name).split(path.sep).join("/");
const filename = input => path.parse(input).name + "_APPROVAL_1080p_WM_TC.mp4";
const renderer = fileURLToPath(new URL("./renderer.mjs", import.meta.url));

async function exists(name) {
    try { await stat(name); return true; }
    catch (e) { if (e.code === "ENOENT") return false; throw e; }
}
async function sha(name) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(name, { highWaterMark: 1024 * 1024 })) hash.update(chunk);
    return hash.digest("hex");
}
const optionalHash = async name => await exists(name) ? sha(name) : null;
const read = async rel => JSON.parse(await readFile(abs(rel), "utf8"));
async function stage(rel, data) {
    const handle = await open(abs(rel), "wx");
    try { await handle.writeFile(JSON.stringify(data, null, 2) + "\n"); await handle.sync(); }
    finally { await handle.close(); }
}
function validate(command, input) {
    return JSON.parse(execFileSync(process.execPath, [renderer, command, "--input", input],
        { encoding: "utf8", timeout: 3600000, windowsHide: true }));
}
async function fingerprint(name) {
    const info = await stat(name);
    return info.size + ":" + info.mtimeMs;
}
async function matchingReview(input) {
    const video = review + "/" + filename(input);
    if (!await exists(abs(video))) return false;
    const json = review + "/JSON/" + filename(input) + ".review.json";
    const manifest = await read(await exists(abs(json)) ? json : video + ".review.json");
    return [input, portable(relative(input))].includes(manifest.source_path)
        && [abs(video), portable(video)].includes(manifest.output_path)
        && manifest.source_fingerprint === await fingerprint(input)
        && (!manifest.source_sha256 || manifest.source_sha256 === sourceHash)
        && validate("validate", abs(video)).output_sha256 === manifest.output_sha256;
}

const stateHash = await optionalHash(abs(statePath));
const state = stateHash ? await read(statePath) : {processed: {}};
if (state.schema && state.schema !== "approval-watcher-v1") throw new Error("Unsupported state");
state.schema = "approval-watcher-v1";
state.processed ??= {};
state.frameio ??= {};
for (const value of [state.processed, state.frameio])
    if (typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid watcher state");

async function prepare() {
    const identityHash = await optionalHash(identityPath);
    const refreshHash = await optionalHash(abs(marker));
    const stamp = await fingerprint(original);
    if (!refresh && [original, portable(alias)].some(key => state.processed[key]?.fingerprint === stamp))
        return { skipped: true };
    if (refresh) {
        const request = await read(marker);
        if (request.request_id.replaceAll("-", "").toLowerCase() !== refresh
            || path.resolve(exportsDir, request.source) !== original) throw new Error("Refresh changed");
    }
    validate("validate-source", original);
    const canonical = refresh ? original : await normalizeExport(original, exportsDir, state);
    const details = projectDetails(exportsDir, assetVersion(canonical).assetKey);
    const client = await manifestClient(exportsDir, details.client);
    const existing = !refresh && canonical === original && await matchingReview(original);
    return { canonical: relative(canonical), project: details.project, client, stamp, stateHash,
        identityHash, refreshHash, existing };
}

// Construct the complete write-ahead list before exposing any public output.
// The caller journals the list, then moves only the listed bytes, in order.
async function publishStagedReview() {
    const plan = JSON.parse(process.argv[8]);
    const input = plan.canonical;
    if (!input.startsWith(folder + "/")) throw new Error("Foreign export");
    const name = filename(input);
    const video = review + "/" + name;
    const json = review + "/JSON/" + name + ".review.json";
    const pending = review + "/PENDING/" + path.basename(input);
    const {assetKey, version} = assetVersion(input);
    const moves = [];
    const superseded = [];
    async function move(kind, from, to, optional = false, expectedHash = null) {
        if (optional && !await exists(abs(from))) return;
        if (!moves.some(m => m.from === to) && await exists(abs(to))) throw new Error("Destination occupied");
        // The worker verifies the actual bytes before and after every move.
        moves.push({kind, from, to, hash: expectedHash ?? await sha(abs(from))});
    }
    let outputHash;
    if (plan.existing) {
        if (!await matchingReview(abs(input))) throw new Error("Existing review changed");
        outputHash = await sha(abs(video));
        if (!await exists(abs(json))) await move("manifest", video + ".review.json", json);
    } else {
        const stageDir = privateDir + "/.staging";
        const files = (await readdir(abs(stageDir))).filter(f => f.startsWith(name + ".part-") && f.endsWith(".mp4"));
        if (files.length !== 1) throw new Error("Expected one staged review");
        const staged = stageDir + "/" + files[0];
        const validated = validate("validate", abs(staged));
        const manifest = await read(privateDir + "/JSON/.staging/" + files[0] + ".review.json");
        outputHash = validated.output_sha256;
        if (manifest.source_sha256 !== sourceHash || manifest.source_fingerprint !== plan.stamp
            || manifest.client !== plan.client || manifest.output_sha256 !== outputHash)
            throw new Error("Staged source mismatch");
        manifest.source_path = portable(input);
        manifest.output_path = portable(video);
        delete manifest.integrity_sha256;
        manifest.integrity_sha256 = createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
        await stage(privateDir + "/review.json", manifest);
        if (refresh) {
            const requestId = (await read(marker)).request_id;
            if (!/^[a-f0-9-]{36}$/i.test(requestId) || requestId.replaceAll("-", "").toLowerCase() !== refresh)
                throw new Error("Refresh request changed");
            const archive = review + "/SUPERSEDED/IDENTITY-" + requestId + "-" + attempt;
            await move("identity-video", video, archive + "/" + name);
            await move("identity-json", await exists(abs(json)) ? json : video + ".review.json",
                archive + "/" + name + ".review.json");
            await move("identity-sidecar", video + ".frameio.json", archive + "/" + name + ".frameio.json", true);
        }
        await move("manifest", privateDir + "/review.json", json);
        await move("video", staged, video, false, outputHash);
    }

    async function older(dir, approvals) {
        if (!await exists(abs(dir))) return;
        for (const item of await readdir(abs(dir), {withFileTypes: true})) {
            if (!item.isFile() || !(approvals ? /_APPROVAL_1080p_WM_TC\.mp4$/i : /\.mp4$/i).test(item.name)) continue;
            const parsed = sourceAssetKey(item.name);
            if (parsed.assetKey !== assetKey || parsed.version >= version) continue;
            const from = dir + "/" + item.name;
            const to = dir + (approvals ? "/SUPERSEDED/" : "/_SUPERSEDED/") + item.name;
            await move(approvals ? "archive-video" : "archive-clean", from, to);
            if (!approvals) { superseded.push(portable(to)); continue; }
            await move("archive-sidecar", from + ".frameio.json", to + ".frameio.json", true);
            const metadata = dir + "/JSON/" + item.name + ".review.json";
            await move("archive-json", await exists(abs(metadata)) ? metadata : from + ".review.json",
                dir + "/JSON/SUPERSEDED/" + item.name + ".review.json", true);
        }
    }
    await older(review, true);
    if (input !== pending) await move("pending", input, pending, false, sourceHash);
    await older(review + "/PENDING", false);
    state.frameio[assetKey] = {...state.frameio[assetKey], assetKey, version, superseded, status: "pending"};
    state.processed[portable(input)] = {fingerprint: plan.stamp, output: portable(video), manifest: portable(json),
        output_sha256: outputHash, status: "pending", frameio_mode: "disabled", frameio: null,
        share_link: null, pending_source: portable(pending), processed_at: new Date().toISOString()};
    await stage(privateDir + "/state.json", state);
    if (stateHash) await move("prior-state", statePath, privateDir + "/previous-state.json");
    await move("state", privateDir + "/state.json", statePath);
    if (refresh) await move("refresh", marker, privateDir + "/consumed-refresh.json");
    return {moves, outputHash, video, pending};
}

console.log(JSON.stringify(action === "prepare" ? await prepare() : await publishStagedReview()));

