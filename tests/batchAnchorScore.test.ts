import test from 'node:test';
import assert from 'node:assert/strict';
import { pickScoredAnchor, scoreClientAnchors, timestampAgrees } from '../src/components/batchAnchorScore.ts';
import { suggestedAnchor } from '../src/components/batchSelection.ts';

function media(
  name: string,
  extras: Partial<{
    kind: string;
    variant: string;
    size: number;
    duration_secs: number;
    start_ns: string;
    client: string;
  }> = {},
) {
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
    start_ns: extras.start_ns ?? null,
  };
}

test('anchor scoring prefers the file that aligns cleanly with more of the same client', () => {
  const files = [
    media('A_Cam.mov', { duration_secs: 90, start_ns: '0' }),
    media('B_Cam.mov', { duration_secs: 40, start_ns: '200000000' }),
    media('Guest.wav', { duration_secs: 30, start_ns: '100000000' }),
    media('Scratch.wav', { duration_secs: 12 }),
  ];
  const pairs = [
    { left: files[1].path, right: files[0].path, standard_score: 8.2, time_offset: -0.2 },
    { left: files[1].path, right: files[2].path, standard_score: 11.4, time_offset: -0.1 },
    { left: files[0].path, right: files[2].path, standard_score: 6.1, time_offset: 0.1 },
    { left: files[0].path, right: files[3].path, standard_score: 2.4, time_offset: 4 },
  ];
  const picked = pickScoredAnchor('C:/Show/North', files, pairs);
  assert.equal(suggestedAnchor(files)?.name, 'A_Cam.mov');
  assert.equal(picked.anchor?.name, 'B_Cam.mov');
  const bCam = picked.scores.find((row) => row.path === files[1].path);
  assert.equal(bCam?.alignedCount, 2);
  assert.ok((bCam?.peak ?? 0) > 11);
  assert.equal(bCam?.timestampAgreements, 2);
});

test('timestamp agreement breaks a tie when peak height and aligned counts match', () => {
  const files = [
    media('A_Cam.mov', { duration_secs: 40, start_ns: '0' }),
    media('B_Cam.mov', { duration_secs: 40, start_ns: '0' }),
    media('Guest.wav', { duration_secs: 40, start_ns: '1500000000' }),
    media('Host.wav', { duration_secs: 40, start_ns: '0' }),
  ];
  const pairs = [
    { left: files[0].path, right: files[2].path, standard_score: 9, time_offset: 1.5 },
    { left: files[1].path, right: files[3].path, standard_score: 9, time_offset: 8 },
  ];
  assert.equal(timestampAgrees(files[0], files[2], 1.5), true);
  assert.equal(timestampAgrees(files[1], files[3], 8), false);
  const scores = scoreClientAnchors('C:/Show/North', files, pairs);
  const aCam = scores.find((row) => row.path === files[0].path);
  const bCam = scores.find((row) => row.path === files[1].path);
  assert.equal(aCam?.alignedCount, 1);
  assert.equal(bCam?.alignedCount, 1);
  assert.equal(aCam?.timestampAgreements, 1);
  assert.equal(bCam?.timestampAgreements, 0);
  assert.ok((aCam?.combined ?? 0) > (bCam?.combined ?? 0));
  assert.equal(pickScoredAnchor('C:/Show/North', files, pairs).anchor?.name, 'A_Cam.mov');
});

test('anchor scoring never mixes files from another client', () => {
  const north = [media('A_Cam.mov'), media('Guest.wav')];
  const south = media('B_Cam.mov', { client: 'C:/Show/South' });
  assert.throws(
    () =>
      scoreClientAnchors('C:/Show/North', north, [
        { left: north[0].path, right: south.path, standard_score: 12, time_offset: 0 },
      ]),
    /one client/,
  );
  assert.throws(() => pickScoredAnchor('C:/Show/North', [...north, south], []), /one client/);
});

test('anchor scoring prefers a timestamped recording over an untimestamped mock file', () => {
  const files = [
    media('Mac cam.mov', { duration_secs: 23.5, start_ns: '1000000000' }),
    media('IMG_9395.MOV', { duration_secs: 7.8, start_ns: '2000000000' }),
    media('mock_audio_host.wav', { duration_secs: 6 }),
    media('mock_audio_guest_delay_0p8s.wav', { duration_secs: 7.8 }),
  ];
  const pairs = [
    { left: files[0].path, right: files[1].path, standard_score: 18.8, time_offset: -14.2 },
    { left: files[2].path, right: files[3].path, standard_score: 36.2, time_offset: 0.8 },
  ];
  const picked = pickScoredAnchor('C:/Show/North', files, pairs);
  assert.equal(picked.anchor?.name, 'Mac cam.mov');
});

test('missing waveform matches fall back to the duration suggestion', () => {
  const files = [media('Guest.wav', { duration_secs: 12 }), media('A_Cam.mov', { duration_secs: 80 })];
  const picked = pickScoredAnchor('C:/Show/North', files, [
    { left: files[0].path, right: files[1].path, standard_score: 1.2, time_offset: 0 },
  ]);
  assert.equal(picked.anchor?.name, 'A_Cam.mov');
});
