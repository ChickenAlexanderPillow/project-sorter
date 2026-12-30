import type { ClientInfo } from "../App";

export type Activity = { at: number; event: string };
export function projectTimes(files: {modified_ms: number | null; created_ms: number | null}[]) {
  let saved = 0, added = 0;
  for (const file of files) {
    const modified = file.modified_ms ?? 0;
    const created = file.created_ms ?? 0;
    if (created > modified) added = Math.max(added, created);
    else saved = Math.max(saved, modified);
  }
  return { edit_ms: saved || null, project_added_ms: added || null };
}

export type BoardOrder = "priority" | "recent" | "name";
export function manualPublication(path: string): Activity | undefined {
  try {
    const at = Number(localStorage.getItem("pepper.manualPublishedAt." + path));
    if (Number.isFinite(at) && at > 0) return { event: "Marked published", at };
  } catch { /* Older marks can have no date. */ }
}
export const oldestFirst = (group: string) =>
  ["Needs attention", "With client", "Ready to publish", "Waiting for worker"].includes(group);

export function compareActivity(a?: Activity, b?: Activity, oldest = false) {
  if (!a || !b) return Number(!!b) - Number(!!a);
  return oldest ? a.at - b.at : b.at - a.at;
}

export function age(at: number, now = Date.now()) {
  const minutes = Math.floor((now - at) / 60000);
  if (minutes < 1) return "Just now";
  return (minutes < 60 ? minutes + "m" : minutes < 1440 ? Math.floor(minutes / 60) + "h"
    : Math.floor(minutes / 1440) + "d") + " ago";
}

// Stage order uses the event that started the wait, even after a later edit.
export function latestActivity(status: ClientInfo["export_status"], approvedAt = 0, group = "", manual?: Activity): Activity | undefined {
  let latest: Activity | undefined;
  function add(event: string, value?: number | string | null) {
    const at = typeof value === "string" ? Date.parse(value) : value;
    if (at && Number.isFinite(at) && at > (latest?.at ?? 0)) latest = { at, event };
  }
  if (group === "Published") {
    add("Published", status.final_published_at);
    return latest;
  }
  if (group === "Ready to publish") {
    add("Approved", approvedAt);
    return latest;
  }
  if (group === "With client" || group === "Send for review") {
    const copy = status.approval_versions.find(v => v.version === status.latest_version);
    if (group === "With client") add("Review sent", copy?.frameio?.updated_at);
    else add("Exported", copy?.added_at);
    return latest;
  }
  if (!group) {
    add("Published", status.final_published_at);
    if (manual) add(manual.event, manual.at);
  }
  if (!group || group === "Editing") {
    add("Delivery saved", status.draft_ms);
    add("Client updated", status.details_ms);
    add("Project saved", status.edit_ms);
    add("Project added", status.project_added_ms);
    add("Media imported", status.import_ms);
  }
  for (const file of [...status.versions, ...status.approval_versions]) {
    add("Exported", file.added_at);
    if (file.frameio?.state === "ready") add("Review sent", file.frameio.updated_at);
    if (file.frameio?.state === "failed") add("Upload failed", file.frameio.updated_at);
  }
  add("Approved", approvedAt);
  if (status.publish_failed) add("Publish failed", status.publish_attempt_ms);
  return latest;
}
