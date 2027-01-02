import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const settings = readFileSync(new URL("../src/components/WorkspaceSettings.tsx", import.meta.url), "utf8");
const ingest = readFileSync(new URL("../src/components/IngestWorkspace.tsx", import.meta.url), "utf8");
const sources = readFileSync(new URL("../src/components/MediaSources.tsx", import.meta.url), "utf8");

test("Settings keeps Add an existing project for folders not already in the workspace", () => {
  assert.match(settings, /<h4>Add an existing project<\/h4>/);
  assert.match(settings, /Choose a project folder that is not already in the workspace/);
  assert.match(settings, /\.pepper-project\.json/);
  assert.match(settings, /without recreating the project/);
  assert.match(settings, /list_addable_workspace_projects/);
  assert.match(settings, /add_workspace_project/);
  assert.match(settings, /Choose folder/);
  assert.match(settings, /chooseExistingProject/);
});

test("Settings can remove a workspace project without deleting the folder", () => {
  assert.match(settings, /<h4>Projects in the workspace<\/h4>/);
  assert.match(settings, /remove_workspace_project/);
  assert.match(settings, /Remove takes a project out of that list and leaves the folder on disk/);
  assert.doesNotMatch(settings, /delete_workspace_project_folder/);
  assert.doesNotMatch(settings, /Delete the project folder for/);
  assert.match(settings, /: "Remove"}/);
});

test("Collect and Import Remove take items out of Pepper and leave files on disk", () => {
  assert.match(sources, /Remove selected/);
  assert.match(sources, /The files stay on disk/);
  assert.doesNotMatch(sources, /Collected copies will be deleted from the project inbox/);
  assert.match(ingest, /from the import list/);
  assert.match(ingest, /The files stay on disk/);
  assert.doesNotMatch(ingest, /project inbox copy/);
});
