import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findProjectProfile,
  findWorkspaceProject,
  joinWorkspacePath,
  profileClientTypes,
} from "../src/components/projectProfileMatch.ts";
import type { WorkspaceConfig } from "../src/components/workspaceTypes.ts";

const config = {
  schemaVersion: 1,
  revision: 1,
  contentHash: "hash",
  workspaceId: "workspace",
  displayName: "Test",
  projects: [{ id: "project:1_remote", name: "1_Remote", relativePath: "1_Remote" }],
  projectShowNames: [],
  clientTypes: [
    { id: "exhibitor", name: "Exhibitor", folderTemplateId: "standard", features: [], featureOptions: {} },
    { id: "huddle", name: "Huddle", folderTemplateId: "standard", features: [], featureOptions: {} },
  ],
  profiles: [
    { id: "standard", name: "Standard projects", projectIds: ["project:1_remote"], allowedClientTypeIds: ["exhibitor", "huddle"], defaultClientTypeId: "exhibitor" },
    { id: "fallback", name: "Other projects", projectIds: [], allowedClientTypeIds: ["exhibitor", "huddle"], defaultClientTypeId: "exhibitor" },
  ],
  folderTemplates: [],
  resources: [],
} as WorkspaceConfig;

test("matches Mac project paths and Windows catalog separators", () => {
  const project = findWorkspaceProject(config, "/Users/callumflett/Documents", "/Users/callumflett/Documents/1_Remote");
  assert.equal(project?.id, "project:1_remote");
  const mixed = findWorkspaceProject(
    { ...config, projects: [{ id: "project:1_remote", name: "1_Remote", relativePath: "1_Remote\\nested" }] },
    "Z:\\The Huddle\\Production",
    "Z:\\The Huddle\\Production\\1_Remote\\nested",
  );
  assert.equal(mixed?.relativePath, "1_Remote\\nested");
});

test("shows video types for an uncatalogued Mac folder such as ICE Test", () => {
  const project = findWorkspaceProject(config, "/Users/callumflett/Documents", "/Users/callumflett/Documents/ICE Test");
  assert.equal(project?.name, "ICE Test");
  const profile = findProjectProfile(config, project);
  assert.equal(profile?.id, "fallback");
  assert.deepEqual(profileClientTypes(config, profile).map((type) => type.id), ["exhibitor", "huddle"]);
});

test("joins preview paths with the workspace separator", () => {
  assert.equal(
    joinWorkspacePath("/Users/callumflett/Documents", "ICE Test", "Sample Client"),
    "/Users/callumflett/Documents/ICE Test/Sample Client",
  );
  assert.equal(
    joinWorkspacePath("Z:\\The Huddle\\Production", "1_Remote", "Sample Client"),
    "Z:\\The Huddle\\Production\\1_Remote\\Sample Client",
  );
});
