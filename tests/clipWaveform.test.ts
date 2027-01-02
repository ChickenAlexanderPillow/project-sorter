import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const clientFiles = readFileSync(new URL('../src/components/ClientFiles.tsx', import.meta.url), 'utf8');
const gang = readFileSync(new URL('../src/components/GangVideoPreview.tsx', import.meta.url), 'utf8');
const gangCss = readFileSync(new URL('../src/components/GangVideoPreview.css', import.meta.url), 'utf8');
const clipWave = readFileSync(new URL('../src/components/ClipWaveform.tsx', import.meta.url), 'utf8');
const clips = readFileSync(new URL('../src/components/ClientClips.tsx', import.meta.url), 'utf8');
const preview = readFileSync(new URL('../src-tauri/src/audio_preview.rs', import.meta.url), 'utf8');
const clipCss = readFileSync(new URL('../src/components/ClipWaveform.css', import.meta.url), 'utf8');
const workspaceCss = readFileSync(new URL('../src/components/ClientWorkspace.css', import.meta.url), 'utf8');

test('video clip rows show a coupled audio waveform below the clip', () => {
  assert.match(clientFiles, /file\.kind==='video'\?<div className="cf-clip"/);
  assert.match(clientFiles, /<ClipWaveform /);
  assert.match(clipWave, /loadWaveformPeaks/);
  assert.match(clipWave, /IntersectionObserver/);
  assert.match(clips, /<ClipWaveform /);
});

test('gang preview keeps videos side by side and waveforms aligned below both', () => {
  assert.match(gang, /gang-grid/);
  assert.match(gang, /waveTracks=\[\.\.\.files, \.\.\.audioFiles\]/);
  assert.match(gang, /gang-audio/);
  const figures = [...gang.matchAll(/<figure[\s\S]*?<\/figure>/g)].map((match) => match[0]);
  assert.ok(figures.length);
  for (const figure of figures) {
    assert.doesNotMatch(figure, /ClipWaveform|gang-wave|WaveformBars/);
  }
  assert.match(gangCss, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(gangCss, /padding:var\(--gang-pad\)/);
  assert.match(gangCss, /padding:6px var\(--gang-pad\)/);
  assert.match(gang, /matchedLocalRange/);
  assert.match(gang, /if\(media\.paused\)void media\.play\(\)/);
  assert.match(gang, /AUDIO_SOFT=0\.02/);
  assert.match(gang, /setPointerCapture/);
  assert.match(gang, /beginScrub\(\)/);
});

test('waveform command can decode audio from a video clip', () => {
  assert.match(preview, /waveform_media/);
  assert.match(preview, /clip_waveform/);
  assert.match(preview, /peaks_from_samples/);
});

test('Sync overlap rows keep digest, name, and waveform on one clip', () => {
  assert.match(workspaceCss, /\.cf-file\.cf-interval-file:has\(\.cs-digest\)/);
  assert.match(workspaceCss, /grid-template-columns:48px minmax\(84px,1fr\) max-content minmax\(96px,1\.15fr\)/);
  assert.match(workspaceCss, /\.cf-file\.cf-interval-file:has\(\.cs-digest\)>small\{max-width:none\}/);
  assert.match(clipCss, /\.cf-clip:has\(\.cf-file\.selected\)/);
  assert.match(clipCss, /\.cf-preview-content \.cf-video-with-wave > \.ig-preview-media/);
});
