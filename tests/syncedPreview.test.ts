import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mediaLocalTime, syncedPreviewMedia } from '../src/components/syncedPreview.ts';
import type { CameraSyncReport } from '../src/components/cameraSyncTypes.ts';
import type { ClientAsset } from '../src/components/clientFileGroups.ts';

const file = (path: string, kind: string): ClientAsset => ({
  path, name: path.split('/').pop() || path, relative_path: path, kind, variant: 'Raw', size: 1, modified_ms: 0,
});

const report = (tracks: CameraSyncReport['tracks'], anchor: string): CameraSyncReport => ({
  otio_path: null,
  edit_folder: '/edit',
  pairs: [],
  rejected: [],
  warnings: [],
  takes: [],
  unpaired_cameras: [],
  unpaired_recorders: [],
  anchor_path: anchor,
  tracks,
});

test('synced preview splits video and audio and keeps offsets from the anchor', () => {
  const files = [file('/cam.mov', 'video'), file('/rec.wav', 'audio')];
  const preview = syncedPreviewMedia(report([
    { path: '/rec.wav', kind: 'audio', time_offset: 0, standard_score: null, confidence: 'anchor' },
    { path: '/cam.mov', kind: 'video', time_offset: 0.4, standard_score: 16, confidence: 'likely' },
  ], '/rec.wav'), files);
  assert.deepEqual(preview.videos.map(item => item.path), ['/cam.mov']);
  assert.deepEqual(preview.audio.map(item => item.path), ['/rec.wav']);
  assert.equal(preview.offsets['/cam.mov'], 0.4);
  assert.equal(preview.offsets['/rec.wav'], 0);
});

test('synced preview keeps every angle and sequential audio offset', () => {
  const files = [file('/a.mov', 'video'), file('/b.mov', 'video'), file('/part-a.wav', 'audio'), file('/part-b.wav', 'audio')];
  const preview = syncedPreviewMedia(report([
    { path: '/a.mov', kind: 'video', time_offset: 0, standard_score: null, confidence: 'anchor' },
    { path: '/b.mov', kind: 'video', time_offset: 0.2, standard_score: 16, confidence: 'likely' },
    { path: '/part-a.wav', kind: 'audio', time_offset: 0, standard_score: 15, confidence: 'likely' },
    { path: '/part-b.wav', kind: 'audio', time_offset: -2, standard_score: 15, confidence: 'likely' },
  ], '/a.mov'), files);
  assert.deepEqual(preview.videos.map(item => item.path), ['/a.mov', '/b.mov']);
  assert.deepEqual(preview.audio.map(item => item.path), ['/part-a.wav', '/part-b.wav']);
  assert.equal(preview.offsets['/b.mov'], 0.2);
  assert.equal(preview.offsets['/part-b.wav'], -2);
});

test('media local time follows the shared clock minus the track offset', () => {
  assert.equal(mediaLocalTime(2, 0.4), 1.6);
  assert.equal(mediaLocalTime(0.2, 0.4), -0.2);
});

test('gang preview reads offsets from a reloaded OTIO report', () => {
  const files = [file('/host.wav', 'audio'), file('/guest.wav', 'audio')];
  const preview = syncedPreviewMedia({
    ...report([
      { path: '/host.wav', kind: 'audio', time_offset: 0, standard_score: null, confidence: 'timeline' },
      { path: '/guest.wav', kind: 'audio', time_offset: 0.25, standard_score: null, confidence: 'timeline' },
    ], '/host.wav'),
    otio_path: '/edit/Guest_PRODUCT_synced.otio',
  }, files);
  assert.deepEqual(preview.audio.map(item => item.path), ['/host.wav', '/guest.wav']);
  assert.equal(preview.offsets['/guest.wav'], 0.25);
  assert.equal(preview.videos.length, 0);
});
