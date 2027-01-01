import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/components/IntegrationsSettings.tsx", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");

test("Integrations opens as a connection grid instead of every panel at once", () => {
  assert.match(source, /integrations-grid/);
  assert.match(source, /Choose an integration to connect/);
  assert.match(source, /All integrations/);
  for (const id of ["media", "templates", "frameio", "restream", "gmail"]) {
    assert.match(source, new RegExp(`id: "${id}"`));
  }
  assert.doesNotMatch(source, /id: "audio"/);
  assert.doesNotMatch(source, /id: "sync"/);
  assert.doesNotMatch(source, /Audio cleanup/);
  assert.doesNotMatch(source, /AudioSetup/);
  assert.match(app, /<IntegrationsSettings/);
  assert.doesNotMatch(app, /<AudioSetup integration \/>/);
});

test("Mac media location copy stays available on the media integration", () => {
  assert.match(source, /macApp \? "Media location"/);
  assert.match(app, /macApp \? "Media location"/);
});

test("Media location free space keeps a visible storage progress bar", () => {
  assert.match(source, /StorageMeter/);
  assert.match(source, /integration-storage-track/);
  assert.match(source, /card\.id === "media" && mediaConnected/);
  assert.match(source, /mediaLocationUsedLabel/);
});
