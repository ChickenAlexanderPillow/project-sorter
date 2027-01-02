import { mediaPathKey } from './filedAsset.ts';
import type { CameraSyncJob } from './cameraSyncTypes.ts';

export function sameMediaPath(left?: string | null, right?: string | null) {
  return !!left && !!right && mediaPathKey(left) === mediaPathKey(right);
}

export function completedSyncPaths(job?: CameraSyncJob | null) {
  if (!job || job.state !== 'complete') return [];
  const paths = new Set<string>();
  if (job.anchorPath) paths.add(mediaPathKey(job.anchorPath));
  if (job.report?.anchor_path) paths.add(mediaPathKey(job.report.anchor_path));
  for (const track of job.report?.tracks ?? []) paths.add(mediaPathKey(track.path));
  return [...paths];
}

export function fileAlreadySynced(path: string, job?: CameraSyncJob | null) {
  return completedSyncPaths(job).includes(mediaPathKey(path));
}

export function isCurrentSyncAnchor(path: string, job?: CameraSyncJob | null) {
  return !!job && sameMediaPath(path, job.anchorPath);
}
