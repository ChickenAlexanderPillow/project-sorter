import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workspace = readFileSync(new URL("../src/components/ClientWorkspace.tsx", import.meta.url), "utf8");
const board = readFileSync(new URL("../src/components/WorkspaceBoard.tsx", import.meta.url), "utf8");
const status = readFileSync(new URL("../src/components/ClientStatus.tsx", import.meta.url), "utf8");
const compactCss = readFileSync(new URL("../src/components/ClientCompact.css", import.meta.url), "utf8");

test("Approval tabs, client steps, and the board use the Send icon", () => {
  assert.match(board, /Approval: Send/);
  assert.match(status, /shared \? Link : Send/);
  assert.match(workspace, /<Send size=\{15\}\/>Approval/);
  assert.doesNotMatch(workspace, /MessageSquareCheck/);
});

test("Approvals off still omits the approval icon instead of disabling it", () => {
  assert.match(workspace, /\{approvalsOn&&<button[^>]*id=\{`\$\{id\}-review`\}[\s\S]*?<Send size=\{15\}\/>Approval<\/button>\}/);
  assert.match(board, /if \(name === "Approval" && total === 0\) return null;/);
});

test("Board hover reveals activity without changing its width or flex", () => {
  assert.match(compactCss, /\.wb-entry \.wb-activity \{[\s\S]*position: absolute;/);
  assert.doesNotMatch(compactCss, /\.wb-entry:is\(:hover,:focus-visible\) \.wb-activity \{[^}]*max-width:/);
  assert.doesNotMatch(compactCss, /\.wb-entry:is\(:hover,:focus-visible\) \.wb-activity \{[^}]*flex:/);
  assert.match(compactCss, /\.wb-entry:is\(:hover,:focus-visible\) \.wb-activity \{ opacity: 1;/);
});
