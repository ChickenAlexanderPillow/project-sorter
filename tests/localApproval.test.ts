import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LOCAL_APPROVAL_MODE_DETAIL,
  LOCAL_APPROVAL_MODE_TITLE,
  approvalCopyPath,
  approvalFolderPath,
  localApprovalBoardDetail,
  localApprovalBoardGroup,
} from "../src/localApproval.ts";

test("local mode copy states Frame.io is off and the user uploads the file", () => {
  assert.equal(LOCAL_APPROVAL_MODE_TITLE, "Frame.io is off. Local mode is active.");
  assert.match(LOCAL_APPROVAL_MODE_DETAIL, /upload that file yourself/i);
});

test("manual upload paths keep Windows and Mac separators", () => {
  assert.equal(
    approvalCopyPath("Z:\\The Huddle\\Client", "APPROVAL\\Show_V1_APPROVAL_1080p_WM_TC.mp4"),
    "Z:\\The Huddle\\Client\\03_EXPORTS\\APPROVAL\\Show_V1_APPROVAL_1080p_WM_TC.mp4",
  );
  assert.equal(
    approvalCopyPath("/Users/editor/Media/Client", "APPROVAL/Show_V1_APPROVAL_1080p_WM_TC.mp4"),
    "/Users/editor/Media/Client/03_EXPORTS/APPROVAL/Show_V1_APPROVAL_1080p_WM_TC.mp4",
  );
  assert.equal(approvalFolderPath("/Users/editor/Media/Client"), "/Users/editor/Media/Client/03_EXPORTS/APPROVAL");
});

test("the board keeps Frame.io review groups and uses local review when Frame.io is off", () => {
  assert.equal(localApprovalBoardGroup(true), "Checking approval");
  assert.equal(localApprovalBoardGroup(false), "Local review");
  assert.equal(localApprovalBoardGroup(false, "approved"), "Ready to publish");
  assert.equal(localApprovalBoardDetail(false), "Frame.io is off. Upload the copy yourself.");
  assert.equal(localApprovalBoardDetail(true), "Checking approval");
});

test("Approval UI and Frame.io settings describe local mode", () => {
  const workspace = readFileSync(new URL("../src/components/ClientWorkspace.tsx", import.meta.url), "utf8");
  const settings = readFileSync(new URL("../src/components/IntegrationsSettings.tsx", import.meta.url), "utf8");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  assert.match(workspace, /LOCAL_APPROVAL_MODE_TITLE/);
  assert.match(workspace, /Copy file path/);
  assert.match(workspace, /Open approval folder/);
  assert.match(workspace, /Frame\.io off/);
  assert.match(workspace, /cw-frameio-status/);
  assert.match(workspace, /\{approvalsOn&&<button[^>]*id=\{`\$\{id\}-review`\}/);
  assert.doesNotMatch(workspace, /className="cw-local-approval"/);
  assert.match(settings, /local mode is active/);
  assert.match(app, /Send for review/);
  assert.match(app, /Local copy/);
});
