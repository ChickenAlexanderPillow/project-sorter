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

test('media local time follows the shared clock minus the track offset', () => {
  assert.equal(mediaLocalTime(2, 0.4), 1.6);
  assert.equal(mediaLocalTime(0.2, 0.4), -0.2);
});
