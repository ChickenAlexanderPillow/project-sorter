// Run after package.ps1 on the API host. Empty disposable workspace, GET /healthz only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

test('packaged worker requires opt-in, performs recovery and accepts a publish hint', async (t) => {
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'Pepper thumbnail lab '));
	const root = path.join(temp, 'The Huddle/Production');
	const local = path.join(temp, 'local');
	const pool = path.join(root, '.pepper/render-pool/v1');
	await fs.mkdir(root, { recursive: true });
	const exe = fileURLToPath(new URL('../../src-tauri/resources/approvals/RenderPool.exe', import.meta.url));
	const worker = spawn(exe, ['--managed', root, local, randomUUID().replaceAll('-', '')], {
		windowsHide: true,
	});
	worker.stdout.resume();
	worker.stderr.pipe(process.stderr);
	const exit = once(worker, 'exit');
	t.after(async () => {
		worker.stdin.end();
		const timeout = setTimeout(() => worker.kill(), 10000);
		const [code] = await exit;
		clearTimeout(timeout);
		await fs.rm(temp, { recursive: true, force: true });
		assert.equal(code, 0);
	});
	async function waitFor(file, exists = true) {
		for (let i = 0; i < 100; i++) {
			assert.equal(worker.exitCode, null);
			if (
				(await fs.stat(file).then(
					() => true,
					() => false,
				)) === exists
			)
				return;
			await delay(250);
		}
		assert.fail('Timeout ' + file);
	}
	const control = path.join(pool, 'control.json');
	await waitFor(control);
	const { data } = JSON.parse(await fs.readFile(control));
	data.mode = 'active';
	const sha256 = createHash('sha256').update(JSON.stringify(data)).digest('hex');
	await fs.writeFile(control, JSON.stringify({ sha256, data }));
	await fs.writeFile(
		path.join(pool, 'handover', data.ticket + '.txt'),
		[data.schema, data.workspace, data.ticket, 'approval-flow-watcher stopped'].join(' '),
	);
	const status = path.join(local, 'thumbnail-status.json');
	await fs.writeFile(path.join(local, 'thumbnail-workspace'), 'wrong-workspace');
	await delay(5500);
	await assert.rejects(fs.stat(status), { code: 'ENOENT' });
	await fs.writeFile(path.join(local, 'thumbnail-workspace'), data.workspace);
	await waitFor(status);
	const result = JSON.parse(await fs.readFile(status));
	assert.deepEqual(result.errors, [], JSON.stringify(result));
	const signal = path.join(pool, 'thumbnail-inbox', 'a'.repeat(32) + '.json');
	await fs.mkdir(path.join(root, '1_Remote/Test_PRODUCT'), { recursive: true });
	await fs.writeFile(signal, '1_Remote/Test_PRODUCT');
	await fs.utimes(signal, new Date(0), new Date(0));
	await waitFor(signal, false);
	await waitFor(path.join(root, '.n8n-thumbnail-ingest.lock'), false);
});
