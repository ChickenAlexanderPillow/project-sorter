import { joinFsPath } from "./components/fsPath.ts";

export const LOCAL_APPROVAL_MODE_TITLE = "Frame.io is off. Local mode is active.";
export const LOCAL_APPROVAL_MODE_DETAIL =
  "Pepper creates the approval copy on this computer. Upload that file yourself.";

export function approvalCopyPath(clientPath: string, relativePath: string) {
  return joinFsPath(clientPath, "03_EXPORTS", relativePath);
}

export function approvalFolderPath(clientPath: string) {
  return joinFsPath(clientPath, "03_EXPORTS", "APPROVAL");
}

export function localApprovalBoardGroup(frameIoEnabled: boolean, decision?: string) {
  if (decision === "approved") return "Ready to publish";
  if (decision === "error") return "Needs attention";
  return frameIoEnabled ? "Checking approval" : "Local review";
}

export function localApprovalBoardDetail(frameIoEnabled: boolean, decision?: string) {
  if (decision || frameIoEnabled) return decision ? undefined : "Checking approval";
  return "Frame.io is off. Upload the copy yourself.";
}
