import test from 'node:test';
import assert from 'node:assert/strict';
import { completedSyncPaths, fileAlreadySynced, sameMediaPath } from '../src/components/syncSelection.ts';
import type { CameraSyncJob } from '../src/components/cameraSyncTypes.ts';

const job = (state: CameraSyncJob['state'], anchor: string, tracks: string[] = []): CameraSyncJob => ({
  id: 'job',
  projectRoot: '/project',
  clientPath: '/project/client',
  anchorPath: anchor,
  state,
  report: state === 'complete' ? {
    otio_path: null,
    edit_folder: '/edit',
    pairs: [],
    rejected: [],
    warnings: [],
    takes: [],
    unpaired_cameras: [],
    unpaired_recorders: [],
    anchor_path: anchor,
    tracks: tracks.map((path) => ({ path, kind: 'video', time_offset: 0, standard_score: null, confidence: 'likely' })),
  } : undefined,
});

test('paths compare without slash or case differences', () => {
  assert.equal(sameMediaPath('C:\\Media\\A.mov', 'c:/media/a.mov'), true);
  assert.equal(sameMediaPath('/a.mov', '/b.mov'), false);
});

test('a completed sync marks its anchor and matched tracks', () => {
  const current = job('complete', '/client/A.mov', ['/client/A.mov', '/client/B.mov']);
  assert.equal(fileAlreadySynced('/client/B.mov', current), true);
  assert.equal(fileAlreadySynced('/client/C.mov', current), false);
  assert.equal(fileAlreadySynced('/client/A.mov', job('failed', '/client/A.mov')), false);
  assert.deepEqual(completedSyncPaths(job('running', '/client/A.mov')), []);
});
