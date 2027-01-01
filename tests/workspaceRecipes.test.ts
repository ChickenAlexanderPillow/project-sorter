import { test } from "node:test";
import assert from "node:assert/strict";
import {
  configuredSuffixes,
  creationPreview,
  folderSuffix,
  interviewChoice,
  approvalsEnabled,
  outputEnabled,
  profileOutputEnabled,
  setTypeOutput,
  studioSessionApplies,
  typeByIdOrSuffix,
} from "../src/components/workspaceRecipes.ts";
import type { WorkspaceClientType, WorkspaceConfig, WorkspaceProfile } from "../src/components/workspaceTypes.ts";

const huddle: WorkspaceClientType = {
  id: "huddle",
  name: "Huddle",
  folderTemplateId: "standard",
  features: ["premiere_project"],
  featureOptions: { premiere_project: ["standard", "video_call"] },
  folderSuffix: "HUDDLE",
  choices: [{
    id: "interview",
    name: "Interview type",
    options: [
      { id: "physical", name: "In person", storedValue: "PHYSICAL" },
      { id: "video_call", name: "Video call", storedValue: "VIDEO_CALL" },
    ],
  }],
  outputs: {
    premiere: { enabled: true, templateByChoice: { physical: "premiere_standard", video_call: "premiere_video_call" } },
    booking: { enabled: true },
    interview_choice: { enabled: true, choiceId: "interview" },
    studio_session: { enabled: true, appliesTo: { choiceId: "interview", optionIds: ["video_call"] } },
    approval: { enabled: true },
    thumbnail: { enabled: true, layout: "interview" },
    final: { enabled: true },
  },
};

const interview: WorkspaceClientType = {
  id: "interview",
  name: "Interview",
  folderTemplateId: "standard",
  features: ["premiere_project"],
  featureOptions: {},
  folderSuffix: "INTERVIEW",
  choices: [{
    id: "setting",
    name: "Shoot setting",
    options: [
      { id: "on_site", name: "On site", storedValue: "PHYSICAL" },
      { id: "remote", name: "Remote", storedValue: "VIDEO_CALL" },
    ],
  }],
  outputs: {
    premiere: { enabled: true },
    interview_choice: { enabled: true, choiceId: "setting" },
    thumbnail: { enabled: true, layout: "interview" },
    final: { enabled: true },
  },
};

const config = {
  schemaVersion: 2,
  revision: 1,
  contentHash: "hash",
  workspaceId: "workspace",
  displayName: "Test",
  packId: "generic",
  projects: [],
  projectShowNames: [],
  clientTypes: [interview],
  profiles: [],
  folderTemplates: [],
  resources: [],
} as WorkspaceConfig;

test("Huddle recipes keep booking, interview choice, and video-call studio sessions", () => {
  assert.equal(outputEnabled(huddle, "booking"), true);
  assert.equal(interviewChoice(huddle)?.name, "Interview type");
  assert.equal(studioSessionApplies(huddle, "VIDEO_CALL"), true);
  assert.equal(studioSessionApplies(huddle, "PHYSICAL"), false);
});

test("Generic interview suffixes parse and a project rule can turn thumbnails off", () => {
  assert.deepEqual(configuredSuffixes(config), ["INTERVIEW"]);
  assert.equal(typeByIdOrSuffix(config, null, "Guest_INTERVIEW")?.id, "interview");
  assert.equal(folderSuffix(interview), "INTERVIEW");
  const profile: WorkspaceProfile = {
    id: "standard",
    name: "Standard",
    projectIds: [],
    allowedClientTypeIds: ["interview"],
    defaultClientTypeId: "interview",
    outputOverrides: { thumbnail: { enabled: false } },
  };
  assert.equal(profileOutputEnabled(profile, interview, "thumbnail"), false);
  assert.equal(profileOutputEnabled(profile, interview, "premiere"), true);
});

test("Turning approvals off keeps the rest of the type recipe and can be set on a project rule", () => {
  const next = setTypeOutput(huddle, "approval", false);
  assert.equal(outputEnabled(next, "approval"), false);
  assert.equal(outputEnabled(next, "booking"), true);
  assert.equal(outputEnabled(next, "premiere"), true);
  assert.equal(outputEnabled(next, "thumbnail"), true);
  const profile: WorkspaceProfile = {
    id: "standard",
    name: "Standard",
    projectIds: [],
    allowedClientTypeIds: ["huddle"],
    defaultClientTypeId: "huddle",
    outputOverrides: { approval: { enabled: false } },
  };
  assert.equal(profileOutputEnabled(profile, huddle, "approval"), false);
  assert.equal(profileOutputEnabled(profile, huddle, "booking"), true);
  const huddleConfig = {
    ...config,
    packId: "huddle",
    profiles: [profile],
    clientTypes: [next],
  } as WorkspaceConfig;
  assert.equal(approvalsEnabled(huddleConfig, null, "huddle", "Acme_HUDDLE"), false);
  assert.equal(approvalsEnabled({ ...huddleConfig, clientTypes: [huddle] }, profile, "huddle", "Acme_HUDDLE"), false);
  assert.equal(approvalsEnabled({ ...huddleConfig, clientTypes: [huddle] }, null, "huddle", "Acme_HUDDLE"), true);
});

test("Version 1 Huddle types still infer booking from the type id", () => {
  const legacy: WorkspaceClientType = {
    id: "huddle",
    name: "Huddle",
    folderTemplateId: "standard",
    features: ["premiere_project"],
    featureOptions: { premiere_project: ["standard", "video_call"] },
  };
  assert.equal(outputEnabled(legacy, "booking"), true);
  assert.equal(outputEnabled(legacy, "thumbnail"), true);
  const next = setTypeOutput(legacy, "seasons", true);
  assert.equal(next.features.includes("seasons"), true);
  assert.match(creationPreview(huddle), /Interview type/);
});
