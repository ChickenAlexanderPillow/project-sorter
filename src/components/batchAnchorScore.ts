import { mediaPathKey } from './filedAsset.ts';
import {
  assertPerClientFiles,
  mediaBelongsToClient,
  suggestedAnchor,
  type BatchMedia,
} from './batchSelection.ts';

export const ALIGN_SCORE = 5;
export const TIMESTAMP_AGREE_SECS = 1;

export type AnchorPairMatch = {
  left: string;
  right: string;
  standard_score: number;
  time_offset: number;
};

export type AnchorCandidateScore = {
  path: string;
  peak: number;
  alignedCount: number;
  timestampAgreements: number;
  combined: number;
};

function startSecs(file: BatchMedia) {
  const ns = file.start_ns;
  if (!ns || !/^-?\d{1,20}$/.test(ns)) return null;
  return Number(BigInt(ns)) / 1_000_000_000;
}

function pairKey(left: string, right: string) {
  const a = mediaPathKey(left);
  const b = mediaPathKey(right);
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

export function timestampAgrees(left: BatchMedia, right: BatchMedia, timeOffset: number) {
  const leftStart = startSecs(left);
  const rightStart = startSecs(right);
  if (leftStart === null || rightStart === null) return null;
  return Math.abs(timeOffset - (rightStart - leftStart)) <= TIMESTAMP_AGREE_SECS;
}

/** Score each candidate against the other files in this client only. */
export function scoreClientAnchors(
  clientPath: string,
  files: BatchMedia[],
  pairs: AnchorPairMatch[],
): AnchorCandidateScore[] {
  assertPerClientFiles(clientPath, files);
  const byPath = new Map(files.map((file) => [mediaPathKey(file.path), file]));
  const scores = new Map(
    files.map((file) => [
      mediaPathKey(file.path),
      { path: file.path, peak: 0, alignedCount: 0, timestampAgreements: 0, combined: 0 },
    ]),
  );
  const seen = new Set<string>();
  for (const pair of pairs) {
    if (!mediaBelongsToClient(clientPath, pair.left) || !mediaBelongsToClient(clientPath, pair.right)) {
      throw Error('Batch work stays inside one client.');
    }
    const left = byPath.get(mediaPathKey(pair.left));
    const right = byPath.get(mediaPathKey(pair.right));
    if (!left || !right) continue;
    const key = pairKey(pair.left, pair.right);
    if (seen.has(key) || mediaPathKey(pair.left) === mediaPathKey(pair.right)) continue;
    seen.add(key);
    if (pair.standard_score < ALIGN_SCORE) continue;
    const agreed = timestampAgrees(left, right, pair.time_offset) === true;
    for (const file of [left, right]) {
      const row = scores.get(mediaPathKey(file.path));
      if (!row) continue;
      row.alignedCount += 1;
      row.peak = Math.max(row.peak, pair.standard_score);
      if (agreed) row.timestampAgreements += 1;
    }
  }
  return [...scores.values()].map((row) => ({
    ...row,
    combined: row.alignedCount * 1000 + row.timestampAgreements * 50 + row.peak,
  }));
}

function rankScore(
  left: AnchorCandidateScore,
  right: AnchorCandidateScore,
  files: Map<string, BatchMedia>,
) {
  if (right.combined !== left.combined) return right.combined - left.combined;
  const leftFile = files.get(mediaPathKey(left.path));
  const rightFile = files.get(mediaPathKey(right.path));
  const duration = (rightFile?.duration_secs ?? 0) - (leftFile?.duration_secs ?? 0);
  if (duration) return duration;
  return (leftFile?.name ?? left.path).localeCompare(rightFile?.name ?? right.path);
}

function hasRecordingStart(file: BatchMedia | undefined) {
  return !!file && startSecs(file) !== null;
}

/** Highest combined score wins. Duration ranking is only the fallback. */
export function pickScoredAnchor(
  clientPath: string,
  files: BatchMedia[],
  pairs: AnchorPairMatch[],
): { anchor: BatchMedia | null; scores: AnchorCandidateScore[] } {
  const scores = scoreClientAnchors(clientPath, files, pairs);
  const lookup = new Map(files.map((file) => [mediaPathKey(file.path), file]));
  const ranked = scores.slice().sort((left, right) => rankScore(left, right, lookup));
  const aligned = ranked.filter((row) => row.alignedCount > 0);
  const timestamped = aligned.filter((row) => hasRecordingStart(lookup.get(mediaPathKey(row.path))));
  const winner = (timestamped.length ? timestamped : aligned)[0];
  if (!winner) return { anchor: suggestedAnchor(files), scores };
  return {
    anchor: files.find((file) => mediaPathKey(file.path) === mediaPathKey(winner.path)) ?? suggestedAnchor(files),
    scores,
  };
}
