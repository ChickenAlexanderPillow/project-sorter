import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actionNeedsAnchor,
  assertPerClientFiles,
  canSync,
  confirmReady,
  countLabel,
  mediaBelongsToClient,
  selectAllClientPaths,
  suggestedAnchor,
  summarizeClientMedia,
  toggleClientPath,
} from '../src/components/batchSelection.ts';

function media(name: string, extras: Partial<{ kind: string; variant: string; size: number; duration_secs: number; client: string }> = {}) {
  const client = extras.client ?? 'C:/Show/North';
  const variant = extras.variant ?? 'Raw';
  const kind = extras.kind ?? (/\.(wav|mp3)$/i.test(name) ? 'audio' : 'video');
  return {
    name,
    path: `${client}/${variant}/${name}`,
    relative_path: `${variant}/${name}`,
    kind,
    variant,
    size: extras.size ?? 100,
    modified_ms: 0,
    duration_secs: extras.duration_secs ?? null,
  };
}

test('suggested anchor prefers the longest raw video and never starts a sync', () => {
  const files = [
    media('Guest.wav', { duration_secs: 90 }),
    media('B_Cam.mov', { duration_secs: 40, size: 400 }),
    media('A_Cam.mov', { duration_secs: 80, size: 200 }),
  ];
  const anchor = suggestedAnchor(files);
  assert.equal(anchor?.name, 'A_Cam.mov');
  assert.equal(actionNeedsAnchor('sync'), true);
  assert.equal(actionNeedsAnchor('clean_sync'), true);
  assert.equal(actionNeedsAnchor('clean'), false);
});

test('suggested anchor falls back to the longest raw audio', () => {
  const files = [media('Host.wav', { duration_secs: 12 }), media('Guest.wav', { duration_secs: 30 })];
  assert.equal(suggestedAnchor(files)?.name, 'Guest.wav');
});

test('batch selection stays per client and never mixes paths', () => {
  const north = summarizeClientMedia('C:/Show/North', [media('A_Cam.mov'), media('Guest.wav')]);
  const southFile = media('B_Cam.mov', { client: 'C:/Show/South' });
  assert.equal(canSync(north), true);
  assert.equal(mediaBelongsToClient('C:/Show/North', north.rawVideo[0].path), true);
  assert.equal(mediaBelongsToClient('C:/Show/North', southFile.path), false);
  assert.throws(() => assertPerClientFiles('C:/Show/North', [southFile]), /one client/);
});

test('sync confirmation requires an anchor on every included client', () => {
  const north = summarizeClientMedia('C:/Show/North', [media('A_Cam.mov'), media('Guest.wav')]);
  const south = summarizeClientMedia('C:/Show/South', [
    media('B_Cam.mov', { client: 'C:/Show/South' }),
    media('Host.wav', { client: 'C:/Show/South' }),
  ]);
  assert.equal(
    confirmReady('sync', [
      { included: true, summary: north, anchorPath: north.suggestedAnchor!.path },
      { included: true, summary: south, anchorPath: null },
    ]),
    false,
  );
  assert.equal(
    confirmReady('sync', [
      { included: true, summary: north, anchorPath: north.suggestedAnchor!.path },
      { included: false, summary: south, anchorPath: null },
    ]),
    true,
  );
});

test('select all and toggle stay on the visible client cards', () => {
  assert.deepEqual(toggleClientPath(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleClientPath(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(selectAllClientPaths(['a', 'b', 'c']), ['a', 'b', 'c']);
  assert.match(countLabel(summarizeClientMedia('C:/Show/North', [media('A_Cam.mov'), media('Guest.wav')])), /1 raw video · 1 raw audio/);
});

test('All-media grouping keeps already cleaned raw audio marked and out of a new clean pass', () => {
  const summary = summarizeClientMedia('C:/Show/North', [
    media('A_Cam.mov'),
    media('Guest.wav'),
    media('CLEAN_Guest.wav', { variant: 'Clean' }),
    media('Host.wav'),
    media('TAKE.mp4', { variant: 'Proxy' }),
  ]);
  assert.equal(summary.rawAudio.length, 2);
  assert.equal(summary.cleanAudio.length, 1);
  assert.deepEqual(summary.uncleanedRawAudio.map((file) => file.name), ['Host.wav']);
  assert.equal(summary.proxyVideo.length, 1);
  assert.match(countLabel(summary), /1 raw video · 1 proxy · 2 raw audio · 1 clean audio/);
});
