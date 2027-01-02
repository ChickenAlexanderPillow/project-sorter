import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const cameraSync = readFileSync(new URL("../src/components/CameraSync.tsx", import.meta.url), "utf8");
const cameraSyncCss = readFileSync(new URL("../src/components/CameraSync.css", import.meta.url), "utf8");
const clientFiles = readFileSync(new URL("../src/components/ClientFiles.tsx", import.meta.url), "utf8");
const integrations = readFileSync(new URL("../src/components/IntegrationsSettings.tsx", import.meta.url), "utf8");
const jobs = readFileSync(new URL("../src/components/Jobs.tsx", import.meta.url), "utf8");
const gang = readFileSync(new URL("../src/components/GangVideoPreview.tsx", import.meta.url), "utf8");
const queue = readFileSync(new URL("../src/components/cameraSyncQueue.ts", import.meta.url), "utf8");

test("Editing keeps a visible labeled Sync button with a left icon", () => {
  assert.match(clientFiles, /<CameraSyncButton /);
  assert.match(cameraSync, /export function CameraSyncButton/);
  assert.match(cameraSync, /<Link2 /);
  assert.match(cameraSync, />\s*Sync\s*</);
  assert.match(cameraSync, /aria-label="Sync"/);
  assert.doesNotMatch(cameraSync, /Sync cameras/);
  assert.doesNotMatch(cameraSyncCss, /\.cs-header-button \{[^}]*width:\s*28px/);
});

test("Sync enters selection mode and confirms the anchor file", () => {
  assert.match(clientFiles, /setSyncSelecting\(true\)/);
  assert.match(cameraSync, /Select the recording to sync to/);
  assert.match(cameraSync, /Sync to this file/);
  assert.match(clientFiles, /startCameraSync\(projectRoot, clientPath, pendingAnchor\.path\)/);
  assert.doesNotMatch(clientFiles, /setSyncOpen\(true\)/);
  assert.doesNotMatch(clientFiles, /setPendingAnchor\(listing/);
});

test("A later tap rematches against a new anchor", () => {
  assert.match(clientFiles, /Tap another file to rematch/);
  assert.match(clientFiles, /startCameraSync\(projectRoot, clientPath, file\.path\)/);
});

test("Sync runs in the background and appears in Jobs", () => {
  assert.match(queue, /invoke<CameraSyncReport>\('sync_camera_recordings'/);
  assert.match(queue, /anchorPath/);
  assert.match(jobs, /useCameraSyncJobs/);
  assert.match(jobs, /<strong>Sync<\/strong>/);
  assert.match(clientFiles, /syncJob\?\.state==='running'/);
});

test("Finished sync reuses the gang preview with audio waveforms", () => {
  assert.match(clientFiles, /<GangVideoPreview /);
  assert.match(clientFiles, /audioFiles=\{syncPreview\.audio\}/);
  assert.match(gang, /audioFiles/);
  assert.match(gang, /loadWaveformPeaks/);
  assert.match(gang, /gang-audio/);
  assert.match(gang, /waveTracks/);
});

test("Integrations still omits audio cleanup and camera sync cards", () => {
  assert.doesNotMatch(integrations, /id: "audio"/);
  assert.doesNotMatch(integrations, /id: "sync"/);
  assert.doesNotMatch(integrations, /Audio cleanup/);
});
