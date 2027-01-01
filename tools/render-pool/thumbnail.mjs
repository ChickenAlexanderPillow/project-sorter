// Preserve the deployed Thumbnail Generator project IDs, metadata and copy formatting.
// Adapted from automation/n8n-thumbnail-ingest.mjs. API paths use its Docker mount.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

function envOr(name, fallback) {
	const value = process.env[name];
	return value && value.trim() ? value.trim() : fallback;
}

const mount = envOr('PEPPER_THUMBNAIL_MOUNT', '/mnt/production/The Huddle/Production').replace(/\/+$/, '');
const cutoff = '2026-02-16T00:00:00'; // Locked ingestion-cutoff.json, sha256 73c12803053411a26b8c6dc3a9c6d51eb22256857d985e07d1a7c3ece8e2cda3
const pool = '.pepper/render-pool/v1';
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');

function formatInTimeZone(date, timeZone) {
	const f = new Intl.DateTimeFormat('sv-SE', {
		timeZone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
		hour12: false,
	});
	return f.format(date).replace(' ', 'T');
}

function normalizeFileStem(name) {
	return path.parse(name).name;
}

function hasAdobeInProgressSibling(entries, finalFileName, finalStem) {
	const finalExt = path.extname(finalFileName).toLowerCase();
	const finalStemUpper = finalStem.toUpperCase();
	const baseStemUpper = finalStemUpper.endsWith('_FINAL')
		? finalStemUpper.slice(0, -'_FINAL'.length)
		: finalStemUpper;

	for (const entry of entries) {
		if (!entry.isFile() || entry.name === finalFileName) continue;
		if (path.extname(entry.name).toLowerCase() !== finalExt) continue;
		const siblingStemUpper = normalizeFileStem(entry.name).toUpperCase();
		if (!siblingStemUpper.includes('_00_')) continue;
		if (
			siblingStemUpper.startsWith(`${finalStemUpper}_00_`) ||
			siblingStemUpper.startsWith(`${baseStemUpper}_00_`) ||
			siblingStemUpper.includes(`_${baseStemUpper}_00_`)
		) {
			return true;
		}
	}

	return false;
}

function inferMode(...identifiers) {
	for (const identifier of identifiers) {
		const tokens = new Set(
			String(identifier || '')
				.toUpperCase()
				.match(/[A-Z0-9]+/g) || [],
		);
		if (tokens.has('PRODUCT')) return 'Product';
		if (tokens.has('EXHIBITOR')) return 'Exhibitor';
		if (tokens.has('HUDDLE') || tokens.has('INTERVIEW') || tokens.has('INTERVIEWS')) return 'Interviews';
	}
	return 'Exhibitor';
}

function clientTypeFromFolderToken(folderToken) {
	const match = String(folderToken || '')
		.trim()
		.toUpperCase()
		.match(/_(EXHIBITOR|HUDDLE|PRODUCT)$/);
	return match?.[1] ?? null;
}

function clientNameFromFolderToken(folderToken) {
	const name = String(folderToken || '').trim();
	const modeSuffixes = ['EXHIBITOR', 'HUDDLE', 'PRODUCT', 'MARIYAMEETS', 'SOCIAL'];
	const suffix = modeSuffixes.find((mode) => name.toUpperCase().endsWith(`_${mode}`));
	return suffix ? name.slice(0, -(suffix.length + 1)).trim() : name;
}

async function readClientIdentity(clientDir) {
	let raw;
	try {
		raw = await fs.readFile(path.join(clientDir, '.pepper-client.json'), 'utf8');
	} catch (error) {
		if (error.code === 'ENOENT') return null;
		throw error;
	}
	const value = JSON.parse(raw).identity;
	if (value == null) return null;
	if (
		!Array.isArray(value.companies) ||
		!value.companies.length ||
		!Array.isArray(value.people) ||
		value.people.length > 4
	)
		throw new Error('Invalid companies and people in client manifest');
	const ids = new Set(),
		names = new Set(),
		peopleIds = new Set();
	for (const c of value.companies) {
		if (
			typeof c.id !== 'string' ||
			!c.id.trim() ||
			typeof c.name !== 'string' ||
			!c.name.trim() ||
			ids.has(c.id) ||
			names.has(c.name.trim().toLowerCase())
		)
			throw new Error('Invalid company in client manifest');
		ids.add(c.id);
		names.add(c.name.trim().toLowerCase());
	}
	for (const p of value.people) {
		if (
			typeof p.id !== 'string' ||
			!p.id.trim() ||
			peopleIds.has(p.id) ||
			typeof p.name !== 'string' ||
			!p.name.trim() ||
			!ids.has(p.company_id)
		)
			throw new Error('Invalid person in client manifest');
		peopleIds.add(p.id);
	}
	return value;
}

function identityPeopleLabel(identity) {
	return identity.companies
		.map((c) => {
			const people = identity.people.filter((p) => p.company_id === c.id);
			return people.length
				? `${people.map((p) => `${p.name}${p.title ? ', ' + p.title : ''}`).join(' and ')} at ${c.name}`
				: c.name;
		})
		.join('; ');
}

async function readClientSponsorship(clientDir) {
	const manifestPath = path.join(clientDir, '.pepper-client.json');
	let raw;
	try {
		raw = await fs.readFile(manifestPath, 'utf8');
	} catch (error) {
		if (error.code === 'ENOENT') return undefined;
		throw new Error(`Could not read client sponsorship from ${manifestPath}: ${error.message}`);
	}
	const metadata = JSON.parse(raw);
	if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
		throw new Error(`Client manifest must be a JSON object: ${manifestPath}`);
	}
	if (!Object.hasOwn(metadata, 'sponsored')) return undefined;
	if (typeof metadata.sponsored !== 'boolean') {
		throw new Error(`Client sponsored flag must be true or false: ${manifestPath}`);
	}
	return metadata.sponsored;
}

function inferShowFromParent(parentFolder) {
	const upper = parentFolder.toUpperCase();
	if (upper.includes('ICE')) return 'ICE Barcelona';
	if (upper.includes('G2E')) return 'G2E';
	// Keep folder/project matching on Lisbon; use the current show brand in generated content.
	if (upper.includes('LISBON')) return 'SBC Summit';
	if (upper.includes('SIGMA') && upper.includes('MALTA')) return 'SiGMA Malta';
	if (upper.includes('SIGMA') && upper.includes('EURO')) return 'SiGMA Euro-Med';
	if (upper.includes('SIGMA') && upper.includes('CENTRAL')) return 'SiGMA Central Europe';
	const m = parentFolder.match(/^\d+_(.+?)_(\d{4})$/);
	const core = m ? m[1] : parentFolder;
	return core
		.replace(/[_-]+/g, ' ')
		.toLowerCase()
		.replace(/\b\w/g, (c) => c.toUpperCase())
		.trim();
}

function projectBaseIdFromRelativeKey(relativeKey) {
	const stem = relativeKey.replace(/\.[^.]+$/, '');
	const slug = stem
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/(^-+|-+$)/g, '')
		.slice(0, 48);
	const h = crypto.createHash('sha1').update(stem).digest('hex').slice(0, 8);
	return `${slug}-${h}`;
}

function canonicalizeRelativeKey(relativeKey) {
	const normalized = relativeKey.replace(/\\/g, '/').replace(/^\/+/, '');
	const legacyPrefix = envOr('PEPPER_WORKSPACE_LEGACY_PREFIX', 'The Huddle/Production/').replace(/\\/g, '/').replace(/\/?$/, '/');
	if (normalized.startsWith(legacyPrefix)) {
		return normalized.slice(legacyPrefix.length);
	}
	return normalized;
}

function runFfmpeg(ffmpegPath, inputPath, outputPath) {
	return new Promise((resolve, reject) => {
		const args = [
			'-hide_banner',
			'-loglevel',
			'error',
			'-nostdin',
			'-protocol_whitelist',
			'file',
			'-y',
			'-i',
			inputPath,
			'-vn',
			'-ac',
			'1',
			'-ar',
			'16000',
			'-c:a',
			'pcm_s16le',
			outputPath,
		];
		const p = spawn(ffmpegPath, args, {
			windowsHide: true,
			timeout: 600000,
			stdio: ['ignore', 'pipe', 'pipe'],
		});
		let stderr = '';
		p.stderr.on('data', (d) => {
			stderr += d.toString();
		});
		p.on('error', reject);
		p.on('close', (code) => {
			if (code === 0) resolve();
			else reject(new Error(`ffmpeg failed (${code}): ${stderr.trim()}`));
		});
	});
}

async function fetchJson(url, init = {}) {
	const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(600000), ...init });
	const text = await res.text();
	if (!res.ok) {
		const err = new Error(`HTTP ${res.status} ${url}: ${text}`);
		err.status = res.status;
		throw err;
	}
	return text ? JSON.parse(text) : {};
}

async function ensureApiHealthy(apiBase) {
	const url = `${apiBase.replace(/\/+$/, '')}/healthz`;
	const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
	if (!res.ok) throw new Error(`Thumbnail API unhealthy: ${res.status}`);
}

function extractDescriptionBullets(description) {
	const lines = (description || '').split(/\r?\n/);
	const out = [];
	let collecting = false;
	const bulletPrefixes = ['-', '*', '•', '●', '▪', '◦'];
	for (const raw of lines) {
		const line = raw.trim();
		if (!collecting) {
			if (!line) continue;
			const normalized = line.replace(/\s+/g, '').toLowerCase();
			if (normalized === 'bullets' || normalized === 'bullets:') {
				collecting = true;
				continue;
			}
			if (bulletPrefixes.some((b) => line.startsWith(b))) collecting = true;
		}
		if (!collecting) continue;
		if (!line) continue;
		if (/^(chapters|chapters:|\d{1,2}:\d{2})/i.test(line)) break;
		out.push(raw);
	}
	return out.join('\n').trim();
}

function collapseAdjacentDuplicateWords(text) {
	if (!text) return '';
	return text.replace(/\b([A-Za-z][A-Za-z'&.-]*)\s+\1\b/gi, '$1');
}

function normalizeCompanyPlaceholderSuffix(text) {
	if (!text) return '';
	return text.replace(
		/\{Company\}\s+(Consulting|Advisory|Partners|Group|Capital|Ventures|Holdings|Studios|Labs|Media|Solutions)\b(?=$|[.,:;!?])/gi,
		'{Company}',
	);
}

function stripMarkdownFences(text) {
	if (!text) return '';
	return text.replace(/^\s*```[a-z0-9_-]*\s*/i, '').replace(/\s*```\s*$/i, '');
}

function stripTitleAndDescriptionHeaders(text) {
	if (!text) return '';
	const lines = text.split(/\r?\n/);
	const descriptionHeaderIndex = lines.findIndex((line) =>
		/^\s*#?\s*description\s*:?\s*$/i.test(line.trim()),
	);
	if (descriptionHeaderIndex >= 0) {
		return lines.slice(descriptionHeaderIndex + 1).join('\n');
	}

	let skippingTitleValue = false;
	const cleaned = [];
	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (/^\s*#?\s*title\s*:?\s*$/i.test(line)) {
			skippingTitleValue = true;
			continue;
		}
		if (/^\s*#?\s*description\s*:?\s*$/i.test(line)) {
			skippingTitleValue = false;
			continue;
		}
		if (skippingTitleValue) {
			if (!line) {
				skippingTitleValue = false;
			}
			continue;
		}
		cleaned.push(rawLine);
	}
	return cleaned.join('\n');
}

function isTimestampLine(text) {
	return /^\d{1,2}:\d{2}(?::\d{2})?\s+\S+/.test(text.trim());
}

function isBulletLine(text) {
	return /^([-*•]|[\u{1F300}-\u{1FAFF}])/u.test(text.trim());
}

function isLikelyFillerLine(text) {
	const line = text.trim();
	if (!line) return false;
	if (isTimestampLine(line) || isBulletLine(line)) return false;
	if (/[0-9]/.test(line)) return false;
	if (/[.!?:;]/.test(line)) return false;
	const words = line.split(/\s+/).filter(Boolean);
	if (words.length > 2) return false;
	return line.length <= 24;
}

function removeFillerPreludeLines(text) {
	if (!text) return '';
	const lines = text.split(/\r?\n/);
	const firstTimestampIndex = lines.findIndex((line) => isTimestampLine(line));
	const preludeEnd = firstTimestampIndex >= 0 ? firstTimestampIndex : lines.length;
	const filteredPrelude = lines.slice(0, preludeEnd).filter((line) => !isLikelyFillerLine(line));
	const remainder = firstTimestampIndex >= 0 ? lines.slice(firstTimestampIndex) : [];
	return [...filteredPrelude, ...remainder].join('\n');
}

function normalizeIntroLine(text) {
	if (!text) return '';
	// Prefer "of {Company}, joins us..." over "at {Company} joins us..."
	return text.replace(
		/(\{Name\},\s*\{Title\})\s+at\s+([^,\n]+?)\s+joins us on The Huddle\.?/i,
		'$1 of $2, joins us on The Huddle.',
	);
}

function sanitizeGeneratedDescriptionText(text) {
	const cleaned = stripMarkdownFences(stripTitleAndDescriptionHeaders(text));
	const withoutFillerPrelude = removeFillerPreludeLines(cleaned);
	return collapseAdjacentDuplicateWords(
		normalizeIntroLine(normalizeCompanyPlaceholderSuffix(withoutFillerPrelude)),
	)
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

async function getProjectOrNull(apiBase, projectId) {
	try {
		return await fetchJson(`${apiBase}/projects/${encodeURIComponent(projectId)}`);
	} catch (e) {
		if (e.status === 404) return null;
		throw e;
	}
}

function getProjectRelativeKey(project) {
	if (typeof project?.metadata?.relative_key === 'string') return project.metadata.relative_key;
	return '';
}

async function resolveProjectIdForSource(apiBase, baseId, relativeKey) {
	let version = 1;
	let foundAny = false;

	while (true) {
		const candidateId = version === 1 ? baseId : `${baseId}-v${version}`;
		const existing = await getProjectOrNull(apiBase, candidateId);
		if (!existing) {
			return { projectId: candidateId, shouldCreate: true };
		}

		foundAny = true;
		const existingRelativeKey = getProjectRelativeKey(existing);
		if (existingRelativeKey && existingRelativeKey === relativeKey) {
			return { projectId: candidateId, shouldCreate: false };
		}

		// Legacy projects can miss metadata; reuse base id to keep ingestion idempotent.
		if (version === 1 && !existingRelativeKey && foundAny) {
			return { projectId: candidateId, shouldCreate: false };
		}

		version++;
	}
}

function projectUrl(webBase, projectId) {
	const base = webBase.replace(/\/+$/, '');
	return `${base}/?projectId=${encodeURIComponent(projectId)}`;
}

async function prepare(apiBase, item, audio, request, check) {
	const baseId = projectBaseIdFromRelativeKey(item.relative_key);
	const { projectId, shouldCreate } = await resolveProjectIdForSource(apiBase, baseId, item.relative_key);
	if (shouldCreate) {
		const createPayload = {
			project_id: projectId,
			name: normalizeFileStem(path.posix.basename(item.audio_wav_path)),
			guest_name: item.identity ? identityPeopleLabel(item.identity) : '',
			guest_title: '',
			metadata: item.identity ? { identity: item.identity } : {},
			guest_company: item.company,
			mode: item.mode,
			sponsored: item.sponsored,
		};
		await fetchJson(`${apiBase}/projects`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(createPayload),
		});
	}

	const wavBytes = await fs.readFile(audio);
	const wavBlob = new Blob([wavBytes], { type: 'audio/wav' });
	const placeholderGuestName = item.identity ? identityPeopleLabel(item.identity) : '{Name}';
	const placeholderJobTitle = '{Title}';
	const companyForDescription = item.company?.trim() ? item.company : '{Company}';
	const tForm = new FormData();
	tForm.append('audio', wavBlob, path.posix.basename(item.audio_wav_path));
	tForm.append('guest_name', '');
	tForm.append('job_title', '');
	tForm.append('company', item.company);
	const transcribed = await request('transcribe-and-suggest', {
		method: 'POST',
		body: tForm,
	});

	const transcript = transcribed.transcript ?? '';
	const segments = Array.isArray(transcribed.segments) ? transcribed.segments : [];
	const audioDuration = transcribed.audio_duration ?? '00:00';
	if (!transcript.trim() && segments.length === 0) {
		throw new Error('Transcription returned empty transcript and segments');
	}
	let description = '';
	let generatedHeadline = '';
	let generatedSubtitle = '';
	let headlineSuggestions = [];
	const hasTranscriptData = Boolean(transcript.trim()) || segments.length > 0;
	if (hasTranscriptData) {
		const safeSegments =
			segments.length > 0
				? segments
				: transcript.trim()
					? [{ start: 0.0, end: 0.0, text: transcript.trim() }]
					: [];

		const dForm = new FormData();
		dForm.append('transcript', transcript);
		dForm.append('mode', item.mode);
		dForm.append('guest_name', placeholderGuestName);
		dForm.append('job_title', placeholderJobTitle);
		dForm.append('company', companyForDescription);
		if (item.identity) dForm.append('identity', JSON.stringify(item.identity));
		dForm.append('audio_duration', audioDuration || '00:00');
		dForm.append('segments', JSON.stringify(safeSegments));
		const descPayload = await request('generate-description', {
			method: 'POST',
			body: dForm,
		});
		description = sanitizeGeneratedDescriptionText(descPayload.description ?? '');
		const bullets = extractDescriptionBullets(description);

		const hForm = new FormData();
		hForm.append('transcript', transcript);
		hForm.append('company', item.company);
		if (item.mode === 'Exhibitor' && item.show) hForm.append('show', item.show);
		if (bullets) hForm.append('bullets', bullets);
		const headlinePayload = await request('generate-headline-subtitle', {
			method: 'POST',
			body: hForm,
		});
		generatedHeadline = headlinePayload.headline ?? '';
		generatedSubtitle = headlinePayload.subtitle ?? '';
		if (Array.isArray(headlinePayload.suggestions)) {
			headlineSuggestions = headlinePayload.suggestions
				.map((s) => ({
					headline: typeof s?.headline === 'string' ? collapseAdjacentDuplicateWords(s.headline) : '',
					subtitle: typeof s?.subtitle === 'string' ? collapseAdjacentDuplicateWords(s.subtitle) : '',
				}))
				.filter((s) => s.headline || s.subtitle);
		}
	}

	await check();
	const updatePayload = {
		sponsored: item.sponsored,
		guest_company: item.company,
		...(item.identity ? { guest_name: identityPeopleLabel(item.identity), guest_title: '' } : {}),
		transcript,
		transcript_segments: segments,
		description: sanitizeGeneratedDescriptionText(description),
		headline: collapseAdjacentDuplicateWords(generatedHeadline),
		subtitle: collapseAdjacentDuplicateWords(generatedSubtitle),
		metadata: {
			...(item.identity ? { identity: item.identity } : {}),
			auto_ingest: true,
			source_audio_wav_path: item.audio_wav_path,
			source_file: item.source_file ?? '',
			source_final_dir: item.source_final_dir ?? '',
			project_root_dir: item.project_root_dir ?? '',
			relative_key: item.relative_key,
			folder_token: item.folder_token,
			inferred_show: item.show ?? '',
			ingested_at: new Date().toISOString(),
			transcription_status: 'done',
			audioDuration,
			aiHeadlineSubtitleSuggestions: headlineSuggestions,
			aiHeadlineSubtitleSelectedIndex: headlineSuggestions.length > 0 ? 0 : null,
		},
	};
	await fetchJson(`${apiBase}/projects/${encodeURIComponent(projectId)}`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(updatePayload),
	});
	return projectId;
}

// Linux CIFS and Windows SMB can round the same modification time differently.
export function processed(history, fingerprint) {
	const prefix = fingerprint.slice(0, fingerprint.lastIndexOf('|') + 1);
	const stamp = Number(fingerprint.slice(prefix.length));
	return history
		.split(/\r?\n/)
		.some((line) => line.startsWith(prefix) && Math.abs(Number(line.slice(prefix.length)) - stamp) < 1);
}

async function readOptional(file) {
	try {
		return await fs.readFile(file, 'utf8');
	} catch (error) {
		if (error.code !== 'ENOENT') throw error;
	}
}

async function directory(dir, create = false) {
	if (create) {
		try {
			await fs.mkdir(dir);
		} catch (error) {
			if (error.code !== 'EEXIST') throw error;
		}
	}
	if (!(await fs.lstat(dir)).isDirectory()) throw new Error('Unsafe directory');
	return dir;
}

async function* discover(root, relative = '') {
	for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
		if (!entry.isDirectory() || /archived/i.test(entry.name)) continue;
		if (!relative && !/^\d+_/.test(entry.name)) continue;
		const key = path.posix.join(relative, entry.name);
		if (clientTypeFromFolderToken(entry.name)) yield key;
		else if (!/^(?:\.|0[1-4]_(?:MEDIA|EDIT|EXPORTS|FINAL)$)/i.test(entry.name)) yield* discover(root, key);
	}
}

async function clientDirectory(root, key) {
	const parts = key.split('/');
	if (
		parts.length < 2 ||
		!/^\d+_/.test(key) ||
		!clientTypeFromFolderToken(parts.at(-1)) ||
		parts.some((p) => !p || /^[. ]|[. ]$|[\\:\x00-\x1f]|archived/i.test(p))
	)
		throw new Error('Invalid client path');
	let dir = root;
	for (const part of parts) dir = await directory(path.join(dir, part));
	return dir;
}

// Reserve each billable call before sending. An ambiguous response needs inspection,
// never a blind retry. Completed stages survive API downtime and Pepper restarts.
async function paid(state, api, check, stage, init) {
	const file = path.join(state, stage);
	const saved = await readOptional(file + '.json');
	if (saved !== undefined) return JSON.parse(saved);
	await check();
	await fs.writeFile(file + '.pending', new Date().toISOString(), { flag: 'wx' });
	const result = await fetchJson(api + '/' + stage, init);
	await fs.writeFile(file + '.tmp', JSON.stringify(result), { flag: 'wx' });
	await fs.rename(file + '.tmp', file + '.json');
	await fs.unlink(file + '.pending');
	return result;
}

async function ingest(opts, key, name, client, final, counts) {
	const { api, ffmpeg, notify, dryRun, minAge, stableMs } = opts;
	const token = path.basename(client);
	const source = path.join(final, name);
	const stat = await fs.lstat(source);
	if (
		!stat.isFile() ||
		!stat.size ||
		formatInTimeZone(new Date(Math.max(stat.birthtimeMs, stat.mtimeMs)), envOr('PEPPER_INGEST_TIMEZONE', 'Europe/London')) < cutoff
	)
		return;
	const remote = mount + '/' + key;
	const video = remote + '/04_FINAL/' + name;
	const fp = [video.toLowerCase(), stat.size, stat.mtimeMs].join('|');
	if (processed(opts.exclusions, fp)) return;
	const exportsDir = path.join(client, '03_EXPORTS');
	const history = path.join(exportsDir, '_state', 'processed_fingerprints.txt');
	if (processed((await readOptional(history)) ?? '', fp)) return;
	if (Date.now() - stat.mtimeMs < minAge) {
		counts.waiting++;
		return;
	}
	const stem = normalizeFileStem(name);
	const check = async () => {
		const latest = await fs.lstat(source);
		const files = await fs.readdir(final, { withFileTypes: true });
		if (
			!latest.isFile() ||
			latest.mtimeMs !== stat.mtimeMs ||
			latest.size !== stat.size ||
			files.some((f) => f.name === '.pepper-publish-attempt.json') ||
			hasAdobeInProgressSibling(files, name, stem)
		)
			throw new Error('FINAL changed or still publishing');
	};
	if (!dryRun) await new Promise((resolve) => setTimeout(resolve, stableMs));
	await check();
	const identity = await readClientIdentity(client);
	const sponsored = await readClientSponsorship(client);
	const mode = inferMode(stem, token);
	const audioName = stem + '_Audio.wav';
	const relative = canonicalizeRelativeKey(key + '/03_EXPORTS/AUDIO/' + audioName);
	const item = {
		audio_wav_path: mount + '/' + relative,
		relative_key: relative,
		folder_token: token,
		company: identity
			? identity.companies.map((c) => c.name).join(' & ')
			: clientNameFromFolderToken(token),
		identity,
		mode,
		sponsored: mode === 'Interviews' && (sponsored ?? /SPONSORED/i.test(token + stem)),
		show: mode === 'Exhibitor' ? inferShowFromParent(path.basename(path.dirname(client))) : '',
		source_file: video,
		source_final_dir: remote + '/04_FINAL',
		project_root_dir: remote,
	};
	counts.eligible++;
	if (dryRun) {
		(counts.candidates ??= []).push(fp);
		return;
	}
	await directory(exportsDir, true);
	const stateRoot = await directory(path.dirname(history), true);
	const state = await directory(path.join(stateRoot, 'thumbnail-' + digest(fp)), true);
	for (const file of await fs.readdir(state)) {
		if (
			file.endsWith('.pending') &&
			(await readOptional(path.join(state, file.replace(/\.pending$/, '.json')))) === undefined
		)
			throw Object.assign(new Error('Inspect interrupted request'), { code: 'inspect-' + file });
	}
	const audio = path.join(await directory(path.join(exportsDir, 'AUDIO'), true), audioName);
	const temp = path.join(
		await directory(path.join(exportsDir, '_processing'), true),
		crypto.randomUUID() + '.wav',
	);
	try {
		await runFfmpeg(ffmpeg, source, temp);
		await check();
		await fs.rename(temp, audio);
	} finally {
		await fs.rm(temp, { force: true });
	}
	const project = await prepare(api, item, audio, paid.bind(null, state, api, check), check);
	await check();
	await fs.appendFile(history, fp + '\n');
	counts.completed++;
	if (notify) {
		try {
			const url = projectUrl('http://localhost:5173', project);
			await fetchJson(notify, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ url, project_id: project }),
				signal: AbortSignal.timeout(5000),
			});
		} catch {
			(counts.openInBrowser ??= []).push(project);
		}
	}
}

export async function run(options) {
	const opts = { minAge: 30000, stableMs: 5000, ...options };
	const { root, api, dryRun, recovery } = opts;
	const inbox = path.join(root, pool, 'thumbnail-inbox');
	opts.exclusions = (await readOptional(path.join(root, pool, 'thumbnail-exclusions.txt'))) ?? '';
	const counts = { eligible: 0, completed: 0, waiting: 0, errors: [] };
	const native = await readOptional(path.join(root, '.pepper', 'native-thumbnail.json'));
	if (native !== undefined) {
		// Approval commits watcher state last. Recover independently of client refresh.
		if (dryRun || !JSON.parse(native).fixture) return counts;
		const url = new URL(import.meta.url.endsWith('/tools/render-pool/thumbnail.mjs')
			? '../../src-tauri/resources/media-tools/thumbnail.mjs' : '../media-tools/thumbnail.mjs', import.meta.url);
		const { worker } = await import(url.href);
		const clients = new Set();
		const hints = [];
		const entries = await directory(inbox).then(dir => fs.readdir(dir, { withFileTypes: true })).catch(error => {
			if (error.code === 'ENOENT') return [];
			throw error;
		});
		for (const entry of entries) {
			if (!entry.isFile() || !/^(?:native-)?[a-f0-9]{32}\.json$/.test(entry.name)) continue;
			const signal = path.join(inbox, entry.name);
			clients.add(await fs.readFile(signal, 'utf8'));
			hints.push(signal);
		}
		if (recovery) for await (const key of discover(root)) clients.add(key);
		for (const key of clients) {
			if (!/_(HUDDLE|PRODUCT|EXHIBITOR)$/i.test(key)) continue;
			try {
				const client = await clientDirectory(root, key);
				if (!await readOptional(path.join(client, '03_EXPORTS/_state/approval-watcher.json'))) continue;
				counts.eligible++;
				if (worker(client, { action: 'prepare' }).skipped) counts.waiting++;
				else counts.completed++;
			} catch (error) {
				counts.errors.push({ key, reason: error.message });
			}
		}
		for (const signal of hints) await fs.unlink(signal);
		return counts;
	}
	if (!dryRun) {
		await ensureApiHealthy(api);
		await directory(inbox);
	}
	const seen = new Set();
	async function visit(key) {
		if (seen.has(key)) return;
		seen.add(key);
		try {
			const client = await clientDirectory(root, key);
			const final = path.join(client, '04_FINAL');
			try {
				await directory(final);
			} catch (error) {
				if (error.code === 'ENOENT') return;
				throw error;
			}
			const entries = await fs.readdir(final, { withFileTypes: true });
			for (const entry of entries) {
				if (!entry.isFile() || !/_FINAL\.(mp4|mov|mxf|m4v|avi|mkv|webm|mpg|mpeg)$/i.test(entry.name))
					continue;
				await ingest(opts, key, entry.name, client, final, counts);
			}
		} catch (error) {
			counts.errors.push({ key, reason: error.code ?? error.status ?? error.name });
		}
	}
	if (!dryRun) {
		for (const file of await fs.readdir(inbox, { withFileTypes: true })) {
			if (!file.isFile() || !/^[a-f0-9]{32}\.json$/.test(file.name)) continue;
			const signal = path.join(inbox, file.name);
			if (Date.now() - (await fs.stat(signal)).mtimeMs < opts.minAge) continue;
			const key = await fs.readFile(signal, 'utf8');
			await visit(key);
			// FINAL itself remains the durable input if this attempt failed.
			await fs.unlink(signal);
		}
	}
	if (recovery || dryRun) for await (const key of discover(root)) await visit(key);
	return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const [, , action, root, mode] = process.argv;
	if (action !== 'thumbnail' || !path.isAbsolute(root) || !['audit', 'publish', 'recover'].includes(mode))
		throw new Error('Expected thumbnail <absolute production root> audit|publish|recover');
	console.log(
		JSON.stringify(
			await run({
				root,
				recovery: mode === 'recover',
				dryRun: mode === 'audit',
				ffmpeg: process.env.PEPPER_FFMPEG,
				api: envOr('PEPPER_THUMBNAIL_API', 'http://127.0.0.1:9000'),
				notify: envOr('PEPPER_THUMBNAIL_NOTIFY', 'http://127.0.0.1:8999/open'),
			}),
		),
	);
}
