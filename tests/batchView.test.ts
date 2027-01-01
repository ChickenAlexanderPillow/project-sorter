import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const batch = readFileSync(new URL('../src/components/BatchView.tsx', import.meta.url), 'utf8');
const queue = readFileSync(new URL('../src/components/batchQueue.ts', import.meta.url), 'utf8');
const camera = readFileSync(new URL('../src/components/cameraSyncQueue.ts', import.meta.url), 'utf8');

test('Batch sits alongside the existing list and board views', () => {
  assert.match(app, /aria-label="Clients"/);
  assert.match(app, /aria-label="Board"/);
  assert.match(app, /aria-label="Batch"/);
  assert.match(app, /<BatchView /);
  assert.match(app, /setWorkspaceView\("batch"\)/);
});

test('Batch cards support multi-select and select-all', () => {
  assert.match(batch, /type="checkbox"/);
  assert.match(batch, /event\.key\.toLowerCase\(\) === 'a'/);
  assert.match(batch, /selectAllClientPaths/);
});

test('Batch operations stay per client and always pass a chosen anchor', () => {
  assert.match(batch, /Clean all raw audio/);
  assert.match(batch, /Sync all raw audio/);
  assert.match(batch, /Clean and Sync/);
  assert.match(batch, /Confirm all/);
  assert.match(batch, /Suggested/);
  assert.match(queue, /Every sync requires an anchor/);
  assert.match(queue, /startCameraSync\(projectRoot, clientPath, anchor\.path\)/);
  assert.match(queue, /assertPerClientFiles/);
  assert.match(queue, /uncleanedRawAudio/);
  assert.doesNotMatch(queue, /startCameraSync\([^)]*undefined/);
  assert.match(camera, /anchorPath/);
});
