import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { run, processed } from './thumbnail.mjs';

test('CIFS fingerprint precision preserves history, a changed file stays eligible', () => {
	assert.ok(processed('a|42|123.9999\r\n', 'a|42|124'));
	assert.ok(!processed('a|42|123.9999', 'a|42|125'));
	assert.ok(!processed('a|42|123', 'a|43|123'));
});

test('Publish, recovery, interrupted billable work and legacy compatibility', async (t) => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'Pepper Thumbnail '));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const inbox = path.join(root, '.pepper/render-pool/v1/thumbnail-inbox');
	const key = '1_Remote/Example_HUDDLE';
	const client = path.join(root, key);
	const final = path.join(client, '04_FINAL');
	const name = 'Example_HUDDLE_FINAL.mp4';
	const video = path.join(final, name);
	await fs.mkdir(inbox, { recursive: true });
	await fs.mkdir(final, { recursive: true });
	await fs.writeFile(
		path.join(client, '.pepper-client.json'),
		JSON.stringify({
			sponsored: true,
			identity: {
				companies: [{ id: 'a', name: 'Alpha' }],
				people: [{ id: 'p', name: 'Alice', company_id: 'a' }],
			},
		}),
	);
	const ffmpeg = fileURLToPath(new URL('vendor/ffmpeg.exe', import.meta.url));
	execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', video], {
		windowsHide: true,
	});
	const original = await fs.readFile(video);
	await fs.copyFile(video, path.join(final, 'Example_FINAL_1080.mp4'));
	for (const other of ['1_Remote/Other_SOCIAL', 'Archived/Other_PRODUCT', '1_Archived/Test_HUDDLE']) {
		const dir = path.join(root, other, '04_FINAL');
		await fs.mkdir(dir, { recursive: true });
		await fs.copyFile(video, path.join(dir, name));
	}
	const calls = [];
	let project,
		failSave = true,
		failPaid = false;
	const server = createServer(async (req, res) => {
		let body = '';
		for await (const chunk of req) body += chunk;
		calls.push(req.method + ' ' + req.url);
		if (req.url === '/missing-helper') res.statusCode = 503;
		const send = (value) => res.end(JSON.stringify(value));
		if (req.method === 'GET' && req.url.startsWith('/projects/')) {
			if (!project) res.statusCode = 404;
			return send(project ?? {});
		}
		if (req.url === '/projects') project = JSON.parse(body);
		if (req.url === '/transcribe-and-suggest') {
			if (failPaid) res.statusCode = 502;
			return send({ transcript: 'Sample text', audio_duration: '00:01' });
		}
		if (req.url === '/generate-description') return send({ description: 'Sample description' });
		if (req.url === '/generate-headline-subtitle') return send({ headline: 'Sample title' });
		if (req.method === 'PUT') {
			if (failSave) res.statusCode = 503;
			else Object.assign(project, JSON.parse(body));
		}
		send({});
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	t.after(() => server.close());
	const api = 'http://127.0.0.1:' + server.address().port;
	const opts = { root, ffmpeg, api, minAge: 0, stableMs: 1, notify: api + '/open' };
	const recover = () => run({ ...opts, recovery: true });
	const count = (endpoint) => calls.filter((c) => c === 'POST /' + endpoint).length;
	const audit = await run({ root, dryRun: true, minAge: 0 });
	assert.equal(audit.eligible, 1);
	const exclusions = path.join(inbox, '../thumbnail-exclusions.txt');
	await fs.writeFile(exclusions, audit.candidates[0]);
	assert.equal((await run({ root, dryRun: true, minAge: 0 })).eligible, 0);
	await fs.unlink(exclusions);
	assert.equal(calls.length, 0);
	assert.equal((await run(opts)).eligible, 0);
	const signal = path.join(inbox, 'a'.repeat(32) + '.json');
	await fs.writeFile(signal, key);
	assert.equal((await run(opts)).errors[0].reason, 503);
	failSave = false;
	assert.equal((await recover()).completed, 1);
	assert.equal((await recover()).eligible, 0);
	assert.equal(project.guest_name, 'Alice at Alpha');
	assert.equal(project.sponsored, true);
	assert.equal(
		project.metadata.source_file,
		'/mnt/production/The Huddle/Production/' + key + '/04_FINAL/' + name,
	);
	assert.equal(project.metadata.relative_key, key + '/03_EXPORTS/AUDIO/Example_HUDDLE_FINAL_Audio.wav');
	assert.equal(project.headline, 'Sample title');
	for (const route of [
		'projects',
		'transcribe-and-suggest',
		'generate-description',
		'generate-headline-subtitle',
		'open',
	])
		assert.equal(count(route), 1);
	assert.deepEqual(await fs.readFile(video), original);
	await fs.writeFile(signal, '1_Remote/../Example_HUDDLE');
	assert.equal((await run(opts)).errors.length, 1);
	await fs.utimes(video, new Date(), new Date(Date.now() - 60000));
	failPaid = true;
	assert.equal((await recover()).errors[0].reason, 502);
	assert.equal((await recover()).errors[0].reason, 'inspect-transcribe-and-suggest.pending');
	assert.equal(count('transcribe-and-suggest'), 2);
	failPaid = false;
	await fs.utimes(video, new Date(), new Date(Date.now() - 120000));
	const fallback = await run({ ...opts, recovery: true, notify: api + '/missing-helper' });
	assert.deepEqual(fallback.openInBrowser, [project.project_id]);
	assert.equal((await recover()).eligible, 0);
});
