import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const settings = readFileSync(new URL("../src/components/WorkspaceSettings.tsx", import.meta.url), "utf8");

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

test("Settings can remove a workspace project without deleting the folder unless confirmed", () => {
  assert.match(settings, /<h4>Projects in the workspace<\/h4>/);
  assert.match(settings, /remove_workspace_project/);
  assert.match(settings, /Remove takes a project out of that list and leaves the folder on disk/);
  assert.match(settings, /delete_workspace_project_folder/);
  assert.match(settings, /Delete the project folder for/);
  assert.match(settings, /: "Remove"}/);
});
