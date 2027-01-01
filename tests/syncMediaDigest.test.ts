import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contentLabel, downsamplePeaks, durationNsFromMetadata, formatDurationNs } from '../src/components/syncMediaDigest.ts';

const cameraSync = readFileSync(new URL('../src/components/CameraSync.tsx', import.meta.url), 'utf8');
const cameraSyncCss = readFileSync(new URL('../src/components/CameraSync.css', import.meta.url), 'utf8');
const clientFiles = readFileSync(new URL('../src/components/ClientFiles.tsx', import.meta.url), 'utf8');
const digest = readFileSync(new URL('../src/components/SyncMediaDigest.tsx', import.meta.url), 'utf8');
const batchCss = readFileSync(new URL('../src/components/BatchView.css', import.meta.url), 'utf8');

test('content labels use kind and duration rather than a filename', () => {
  assert.equal(formatDurationNs('82000000000'), '1:22');
  assert.equal(contentLabel('video', '82000000000'), 'Video · 1:22');
  assert.equal(contentLabel('audio', null), 'Audio');
  assert.equal(durationNsFromMetadata({ duration_ns: '1500000000' }), '1500000000');
  assert.doesNotMatch(contentLabel('video', '1000000000'), /\.mov|\.wav/i);
});

test('waveform thumbnails keep the loudest peak in each bucket', () => {
  assert.deepEqual(downsamplePeaks([1, 9, 3, 4], 2), [9, 4]);
  assert.deepEqual(downsamplePeaks([], 8), []);
});

test('Sync selection identifies recordings by poster or waveform', () => {
  assert.match(digest, /videoPosters/);
  assert.match(digest, /command: 'waveform'/);
  assert.match(digest, /Audio waveform/);
  assert.match(digest, /Video frame/);
  assert.match(clientFiles, /<SyncMediaDigest /);
  assert.match(clientFiles, /contentLabel/);
  assert.match(cameraSync, /SyncMediaDigest/);
  assert.match(cameraSync, /Sync to this/);
  assert.doesNotMatch(cameraSync, /anchorName/);
  assert.match(cameraSync, /Preview a row to check it/);
});

test('agent-built Sync and Batch styles stay monochrome', () => {
  assert.doesNotMatch(cameraSyncCss, /#8aa88a|#3d4a3d|#314031|#e7f0e7/);
  assert.doesNotMatch(batchCss, /#8aa88a|#3d4a3d|#314031|#e7f0e7/);
  assert.match(batchCss, /--pepper-radius-control/);
  assert.match(batchCss, /--pepper-line/);
});
