import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const gang = readFileSync(new URL('../src/components/GangVideoPreview.tsx', import.meta.url), 'utf8');
const peaks = readFileSync(new URL('../src/components/waveformPeaks.ts', import.meta.url), 'utf8');
const bars = readFileSync(new URL('../src/components/WaveformBars.tsx', import.meta.url), 'utf8');
const clipWave = readFileSync(new URL('../src/components/ClipWaveform.tsx', import.meta.url), 'utf8');

test('gang playback follows media time and does not restart play on every frame', () => {
  assert.match(gang, /if\(media\.paused\)\{markSpin\(media\);void media\.play\(\)/);
  assert.match(gang, /HARD_SEEK=0\.16/);
  assert.match(gang, /FORCE_SEEK=0\.03/);
  assert.match(gang, /void resume\(false\)/);
  assert.match(gang, /mediaClock\(\)/);
  assert.doesNotMatch(gang, /setClock\(next\)/);
  assert.doesNotMatch(gang, /useState\(0\),\[duration/);
  assert.match(gang, /data-wave-playhead/);
});

test('gang followers stay locked with a cheap rate nudge instead of free-running', () => {
  assert.match(gang, /AUDIO_SOFT=0\.02/);
  assert.match(gang, /RATE_NUDGE=0\.035/);
  assert.match(gang, /rateNow\*\(drift>0\?1-RATE_NUDGE:1\+RATE_NUDGE\)/);
  assert.match(gang, /heads\.current/);
  assert.match(gang, /PLAYHEAD_EPS/);
  assert.doesNotMatch(gang, /findIndex\(item=>item\.path===file\.path\)/);
});

test('gang scrub paints immediately and coalesces decoder seeks', () => {
  assert.match(gang, /scrubbing=useRef\(false\)/);
  assert.match(gang, /SCRUB_PREVIEW_MS=90/);
  assert.match(gang, /setPointerCapture/);
  assert.match(gang, /window\.addEventListener\('pointerup', onFinishScrub\.current\)/);
  assert.match(gang, /window\.addEventListener\('mouseup', onFinishScrub\.current\)/);
  assert.match(gang, /onLostPointerCapture/);
  assert.match(gang, /if\(scrubbing\.current\)\{previewScrub/);
  assert.match(gang, /if\(!scrubbing\.current\)return;/);
  assert.match(gang, /event\.button!==0/);
  assert.match(gang, /scrubbing\.current&&event\.buttons!==0/);
  assert.match(gang, /keyboardSeek/);
  assert.match(gang, /releasePointerCapture/);
  assert.match(gang, /if\(video&&!video\.seeking\)video\.currentTime=target/);
  assert.match(gang, /if\(!media\.seeking&&Math\.abs\(drift\)>seekLimit&&!holdSeek\)media\.currentTime=target/);
  assert.doesNotMatch(gang, /mediaElements\(\)\.some\(media=>media\.seeking\)/);
  assert.match(gang, /paintClock\(target, false\)/);
  assert.match(gang, /ignoreChange/);
});

test('gang clock stays on the earliest playing angle instead of the first listed file', () => {
  assert.match(gang, /bestOffset=Number.POSITIVE_INFINITY/);
  assert.match(gang, /if\(offset<bestOffset\)\{best=media;bestOffset=offset;\}/);
  assert.match(gang, /trackUsable/);
  assert.match(gang, /mediaLocalTime\(clockRef.current, offset\)<-0.02&&media.paused/);
  assert.match(gang, /SYNC_MS=80/);
  assert.match(gang, /startDueTracks\(followed\)/);
  assert.match(gang, /requestVideoFrameCallback/);
  assert.match(gang, /STALL_MS=160/);
  assert.match(gang, /CLOCK_STALL_MS=180/);
  assert.match(gang, /CLOCK_ADVANCE=0\.02/);
  assert.match(gang, /SPIN_MS=450/);
  assert.match(gang, /FRAME_SEEK=1\/30/);
  assert.match(gang, /followClock\(mediaSeconds\)/);
  assert.match(gang, /warmMedia\(video\)/);
  assert.match(gang, /holdSeek/);
  assert.doesNotMatch(gang, /\+0\.001/);
});

test('gang playback holds the clock when a track waits instead of pausing every angle', () => {
  assert.match(gang, /onWaiting=\{\(\)=>\{if\(wanted\.current&&!scrubbing\.current\)setWaiting\(true\);\}\}/);
  assert.doesNotMatch(gang, /onWaiting=\{\(\)=>\{if\(wanted\.current&&!scrubbing\.current\)\{pauseMedia\(\);setWaiting\(true\);\}\}/);
  assert.match(gang, /if\(mediaSeconds==null\)\{\s*void resume\(\);/);
  assert.doesNotMatch(gang, /followed\?\?Math\.min/);
});

test('waveform decode is concurrency capped and clip rows wait until visible', () => {
  assert.match(peaks, /WAVEFORM_DECODE_LIMIT = 2/);
  assert.match(peaks, /enqueueDecode/);
  assert.match(clipWave, /IntersectionObserver/);
  assert.match(clipWave, /rootMargin: '96px'/);
  assert.match(gang, /peakBuf/);
  assert.match(gang, /requestAnimationFrame/);
});

test('waveform bars are memoized and expose a playhead node', () => {
  assert.match(bars, /memo\(function WaveformBars/);
  assert.match(bars, /data-wave-playhead/);
});
