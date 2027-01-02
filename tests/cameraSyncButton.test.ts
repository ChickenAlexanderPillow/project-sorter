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

test("An already synced recording says so and offers view or re-sync", () => {
  assert.match(cameraSync, /Already synced/);
  assert.match(cameraSync, /View sync/);
  assert.match(cameraSync, /Re-sync/);
  assert.match(clientFiles, /fileAlreadySynced/);
  assert.doesNotMatch(cameraSync, /Matching media to/);
  assert.match(cameraSyncCss, /\.cs-banner \{[^}]*height:\s*40px/);
});

test("Overlapping recordings follow the Sync state", () => {
  assert.match(clientFiles, /aria-label="Show overlapping recordings"/);
  assert.match(clientFiles, /onOverlapChange/);
  assert.match(clientFiles, /setOverlap\(true\)/);
  assert.match(clientFiles, /syncJob\?\.state === 'complete'/);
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
  assert.match(clientFiles, /loadClientSyncTimeline/);
  assert.match(clientFiles, /sessionJob\?\.state === 'complete' && sessionJob\.report/);
  assert.match(queue, /load_client_sync_timeline/);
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
