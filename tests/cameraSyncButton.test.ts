import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const cameraSync = readFileSync(new URL("../src/components/CameraSync.tsx", import.meta.url), "utf8");
const cameraSyncCss = readFileSync(new URL("../src/components/CameraSync.css", import.meta.url), "utf8");
const clientFiles = readFileSync(new URL("../src/components/ClientFiles.tsx", import.meta.url), "utf8");
const integrations = readFileSync(new URL("../src/components/IntegrationsSettings.tsx", import.meta.url), "utf8");

test("Editing keeps a visible labeled Sync cameras button", () => {
  assert.match(clientFiles, /<CameraSyncButton /);
  assert.match(cameraSync, /export function CameraSyncButton/);
  assert.match(cameraSync, />\s*Sync cameras\s*</);
  assert.match(cameraSync, /aria-label="Sync cameras"/);
  assert.doesNotMatch(cameraSyncCss, /\.cs-header-button \{[^}]*width:\s*28px/);
});

test("Sync cameras still starts on the header click", () => {
  assert.match(cameraSync, /started\.current = true/);
  assert.match(cameraSync, /void run\(\)/);
  assert.match(clientFiles, /setSyncOpen\(true\)/);
});

test("Integrations still omits audio cleanup and camera sync cards", () => {
  assert.doesNotMatch(integrations, /id: "audio"/);
  assert.doesNotMatch(integrations, /id: "sync"/);
  assert.doesNotMatch(integrations, /Audio cleanup/);
});
