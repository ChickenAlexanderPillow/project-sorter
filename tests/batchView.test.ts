import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const batch = readFileSync(new URL('../src/components/BatchView.tsx', import.meta.url), 'utf8');
const queue = readFileSync(new URL('../src/components/batchQueue.ts', import.meta.url), 'utf8');
const camera = readFileSync(new URL('../src/components/cameraSyncQueue.ts', import.meta.url), 'utf8');
const rust = readFileSync(new URL('../src-tauri/src/camera_sync.rs', import.meta.url), 'utf8');
const matcher = readFileSync(new URL('../src-tauri/src/camera_sync_match.rs', import.meta.url), 'utf8');

test('Batch sits alongside the existing list and board views', () => {
  assert.match(app, /aria-label="Clients"/);
  assert.match(app, /aria-label="Board"/);
  assert.match(app, /aria-label="Batch"/);
  assert.match(app, /<BatchView /);
  assert.match(app, /setWorkspaceView\("batch"\)/);
  assert.match(app, /role="group" aria-label="Workspace view"/);
  assert.match(app, /<ListChecks /);
  assert.doesNotMatch(app, /aria-label="Batch"[\s\S]{0,180}<LayoutGrid /);
});

test('Batch cards support multi-select and select-all', () => {
  assert.match(batch, /type="checkbox"/);
  assert.match(batch, /event\.key\.toLowerCase\(\) === 'a'/);
  assert.match(batch, /selectAllClientPaths/);
  assert.match(batch, /No clients in this project/);
  assert.match(batch, /Filter clients/);
  assert.match(batch, /SyncMediaDigest/);
});

test('Batch operations stay per client and always pass a chosen anchor', () => {
  assert.match(batch, /Clean all raw audio/);
  assert.match(batch, /Sync all raw audio/);
  assert.match(batch, /Clean and Sync/);
  assert.match(batch, /Confirm all/);
  assert.match(batch, /Suggested/);
  assert.match(batch, /scoreClientAnchorSuggestion/);
  assert.match(batch, /Scoring anchors/);
  assert.match(batch, /anchorLocked/);
  assert.match(queue, /Every sync requires an anchor/);
  assert.match(queue, /startCameraSync\(projectRoot, clientPath, anchor\.path\)/);
  assert.match(queue, /assertPerClientFiles/);
  assert.match(queue, /uncleanedRawAudio/);
  assert.match(queue, /score_camera_sync_anchors/);
  assert.match(queue, /cache_camera_sync_waveforms/);
  assert.doesNotMatch(queue, /startCameraSync\([^)]*undefined/);
  assert.doesNotMatch(batch, /startCameraSync/);
  assert.match(camera, /anchorPath/);
  assert.match(rust, /score_camera_sync_anchors/);
  assert.match(rust, /Batch work stays inside one client/);
  assert.match(matcher, /match_cached_only/);
  assert.match(matcher, /never decode/);
});
