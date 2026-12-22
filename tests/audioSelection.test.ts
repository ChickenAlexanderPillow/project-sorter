import test from 'node:test';
import assert from 'node:assert/strict';
import { audioActions, draftAudio, reviewAudio, suggestTake } from '../src/components/audioSelection.ts';
import type { Plan } from '../src/components/audioQueue.ts';

function mic(name: string, variant = 'Raw') {
  return {
    name,
    path: 'C:/North/' + variant + '/' + name,
    relative_path: name,
    kind: 'audio',
    variant,
    size: 100,
    modified_ms: 0,
  };
}
const a = mic('Guest.wav'),
  b = mic('Host.wav'),
  c = mic('CLEAN_Guest.wav', 'Clean'),
  d = mic('CLEAN_Host.wav', 'Clean');
const pairs = new Map([
  [a.path, c.path],
  [c.path, a.path],
]);
test('highlighted counterpart never contributes to batch actions', () => {
  assert.equal(audioActions([a], pairs), null);
  assert.equal(audioActions([a, c], pairs)?.duplicate, a);
  assert.equal(audioActions([c, d], pairs)?.sync, 'sync');
  assert.equal(audioActions([c, d], pairs)?.clean, false);
  assert.equal(audioActions([a, b], pairs)?.sync, 'clean_sync');
  assert.equal(audioActions([b, c], pairs)?.clean, false);
  assert.equal(audioActions([a, mic('Theme.wav', 'Music')], pairs), null);
});
test('presets preserve the default recipe and sync ignores the wet mix', () => {
  assert.equal(draftAudio('North', [a], 'clean', '').wet_percent, undefined);
  const mixed = draftAudio('North', [a], 'clean', '', 90);
  assert.equal(mixed.profile, 'dialogue_v31');
  assert.equal(mixed.wet_percent, 90);
  assert.equal(draftAudio('North', [c, d], 'sync', 'Interview', 90).wet_percent, undefined);
});
test('take naming avoids existing and queued outputs', () => {
  const taken = mic('CLEAN_Synced_Take 01.mov', 'Clean');
  assert.equal(suggestTake([a, b], [taken], [], 'clean_sync', ['Take 02']), 'Take 03');
  assert.equal(
    suggestTake(
      [a, b].map((f) => ({ ...f, relative_path: 'Interview/' + f.name })),
      [],
      [],
      'clean_sync',
    ),
    'Interview',
  );
});
test('automatic submission skips verified jobs and stops at conflicts', () => {
  const plan = { tracks: [{ decision: 'reuse' }], blocked: false, warnings: [] } as Plan;
  assert.equal(reviewAudio(plan).reuse, true);
  assert.equal(reviewAudio({ ...plan, sync: { decision: 'sync', output: 'x' } }).reuse, false);
  assert.equal(reviewAudio({ ...plan, blocked: true }).review, true);
  assert.equal(reviewAudio({ ...plan, warnings: ['Unverified'] }).review, true);
  plan.tracks[0].decision = 'replace';
  assert.equal(reviewAudio(plan).review, true);
});
