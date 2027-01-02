import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const form = readFileSync(new URL("../src/components/AddExistingClient.tsx", import.meta.url), "utf8");
const rust = readFileSync(new URL("../src-tauri/src/existing_client.rs", import.meta.url), "utf8");
const guide = readFileSync(new URL("../Pepper-User-Guide.md", import.meta.url), "utf8");

test("Client list can add an existing client folder without deleting it", () => {
  assert.match(app, /aria-label="Add an existing client"/);
  assert.match(app, /<AddExistingClient/);
  assert.match(form, /Add an existing client/);
  assert.match(form, /The original folder stays on disk/);
  assert.match(form, /list_addable_project_clients/);
  assert.match(form, /add_existing_project_client/);
  assert.match(form, /Choose folder/);
  assert.match(form, /The original folder stays where it is/);
  assert.doesNotMatch(form, /delete/i);
  assert.match(guide, /folder button beside \*\*\+\*\*/);
});

test("Adding an existing client lists or copies and never removes the original folder", () => {
  assert.match(rust, /Listing or copying never moves or deletes the original folder/);
  assert.match(rust, /needsCopy/);
  assert.match(rust, /copy_dir_preserving_source/);
  assert.match(rust, /The original folder was left unchanged/);
  assert.doesNotMatch(rust, /fs::rename\(&canonical_client/);
  assert.doesNotMatch(rust, /remove_dir_all\(&canonical_client/);
  assert.doesNotMatch(rust, /remove_dir\(&canonical_client/);
});
