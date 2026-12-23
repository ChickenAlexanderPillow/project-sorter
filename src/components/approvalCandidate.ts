type Version = {
  version: number;
  filename: string;
  relative_path: string;
  added_at: string;
  size?: number | null;
};
type Status<T extends Version> = {
  latest_filename: string | null;
  latest_version: number | null;
  approval_ready: boolean;
  approval_in_progress: boolean;
  issue: string | null;
  versions: T[];
  approval_versions: T[];
};

// Match the watcher's finalized copy. Version numbers alone can also match
// a superseded identity render or a different export with the same number.
export function approvalCandidate<T extends Version>(path: string, status: Status<T>) {
  const { latest_filename: filename, latest_version: version } = status;
  if (!filename || version == null || !status.approval_ready || status.approval_in_progress || status.issue)
    return;
  const source = filename.toLowerCase();
  const expected = "approval/" + source.replace(/\.[^.]+$/, "") + "_approval_1080p_wm_tc.mp4";
  const clean = status.versions.find((v) => {
    const relative = v.relative_path.replace(/\\/g, "/").toLowerCase();
    return (
      v.version === version &&
      v.size !== 0 &&
      (relative === source || relative === "approval/pending/" + source)
    );
  });
  const copy = status.approval_versions.find(
    (v) =>
      v.version === version && v.size !== 0 && v.relative_path.replace(/\\/g, "/").toLowerCase() === expected,
  );
  if (!clean || !copy) return;
  // Preserve existing local approval decisions across upgrades.
  const key = JSON.stringify([
    path,
    clean.relative_path,
    clean.size,
    clean.added_at,
    copy.relative_path,
    copy.size,
    copy.added_at,
  ]);
  return { clean, copy, key };
}
