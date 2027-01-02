import { invoke } from '@tauri-apps/api/core';
import { draftAudio } from './audioSelection';
import { runAudio, setup } from './audioQueue';
import { startCameraSync } from './cameraSyncQueue';
import type { ClientAsset } from './clientFileGroups';
import { mediaPathKey } from './filedAsset';
import {
  actionNeedsAnchor,
  assertPerClientFiles,
  canClean,
  canSync,
  summarizeClientMedia,
  type BatchAction,
  type BatchMedia,
  type ClientMediaSummary,
} from './batchSelection';
import { pickScoredAnchor, type AnchorPairMatch } from './batchAnchorScore';

type Listing = { files: ClientAsset[] };
type RecordingRow = {
  path: string;
  recording_metadata: { duration_ns?: string | null; start_ns?: string | null } | null;
};
type ScoreReport = {
  client_path: string;
  pairs: AnchorPairMatch[];
  missing_waveforms: string[];
};

function durationSecs(row?: RecordingRow | null) {
  const ns = row?.recording_metadata?.duration_ns;
  if (!ns || !/^\d{1,19}$/.test(ns)) return null;
  return Number(BigInt(ns) / 1_000_000n) / 1000;
}

function startNs(row?: RecordingRow | null) {
  const ns = row?.recording_metadata?.start_ns;
  return ns && /^-?\d{1,20}$/.test(ns) ? ns : null;
}

export async function loadClientMedia(projectRoot: string, clientPath: string): Promise<ClientMediaSummary> {
  const [listing, recordings] = await Promise.all([
    invoke<Listing>('client_files_list', { clientPath, category: 'all' }),
    invoke<RecordingRow[]>('client_files_recordings', { projectRoot, clientPath }).catch(() => [] as RecordingRow[]),
  ]);
  const byPath = new Map(recordings.map((row) => [row.path, row]));
  const files: BatchMedia[] = listing.files.map((file) => ({
    ...file,
    duration_secs: durationSecs(byPath.get(file.path)),
    start_ns: startNs(byPath.get(file.path)),
  }));
  const summary = summarizeClientMedia(clientPath, files);
  void cacheClientWaveforms(projectRoot, clientPath, summary.syncMedia.map((file) => file.path));
  return summary;
}

export async function cacheClientWaveforms(projectRoot: string, clientPath: string, paths: string[]) {
  if (!paths.length) return;
  assertPerClientFiles(clientPath, paths.map((path) => ({ path })));
  await invoke('cache_camera_sync_waveforms', { projectRoot, clientPath, paths }).catch(() => undefined);
}

export async function scoreClientAnchorSuggestion(
  projectRoot: string,
  clientPath: string,
  summary: ClientMediaSummary,
): Promise<ClientMediaSummary> {
  assertPerClientFiles(clientPath, summary.syncMedia);
  if (summary.syncMedia.length < 2) return summary;
  const files = summary.syncMedia.map((file) => ({
    path: file.path,
    start_ns: file.start_ns ?? null,
    duration_secs: file.duration_secs ?? null,
  }));
  let report = await invoke<ScoreReport>('score_camera_sync_anchors', {
    projectRoot,
    clientPath,
    files,
  }).catch(() => null);
  if (report?.missing_waveforms.length) {
    await cacheClientWaveforms(projectRoot, clientPath, report.missing_waveforms);
    report = await invoke<ScoreReport>('score_camera_sync_anchors', {
      projectRoot,
      clientPath,
      files,
    }).catch(() => report);
  }
  if (!report) return summary;
  if (report.pairs.some((pair) => pair.left && pair.right)) {
    assertPerClientFiles(
      clientPath,
      report.pairs.flatMap((pair) => [{ path: pair.left }, { path: pair.right }]),
    );
  }
  const picked = pickScoredAnchor(clientPath, summary.syncMedia, report.pairs);
  return { ...summary, suggestedAnchor: picked.anchor };
}

async function cleanClientRawAudio(clientPath: string, summary: ClientMediaSummary) {
  const raw = summary.uncleanedRawAudio;
  if (!raw.length) return;
  assertPerClientFiles(clientPath, raw);
  await setup();
  const draft = draftAudio(clientPath, raw, 'clean', '');
  const review = await runAudio(draft);
  if (!review) return;
  if (review.plan.blocked) throw Error('Check audio conflicts before cleaning this client.');
  await runAudio(review.draft, review);
}

export async function runClientBatch(options: {
  projectRoot: string;
  clientPath: string;
  action: BatchAction;
  summary: ClientMediaSummary;
  anchorPath: string | null;
}) {
  const { projectRoot, clientPath, action, summary, anchorPath } = options;
  if (mediaPathKey(summary.clientPath) !== mediaPathKey(clientPath)) {
    throw Error('Batch work stays inside one client.');
  }
  assertPerClientFiles(clientPath, summary.files);
  if (action !== 'sync' && canClean(summary)) await cleanClientRawAudio(clientPath, summary);
  if (!actionNeedsAnchor(action)) return;
  if (!canSync(summary)) {
    if (action === 'clean_sync' && canClean(summary)) return;
    throw Error('This client needs at least two raw media files to sync.');
  }
  if (!anchorPath) throw Error('Every sync requires an anchor.');
  const anchor = summary.syncMedia.find((file) => file.path === anchorPath);
  if (!anchor) throw Error('The anchor must belong to this client.');
  assertPerClientFiles(clientPath, [anchor]);
  startCameraSync(projectRoot, clientPath, anchor.path);
}

export async function runBatchSelection(options: {
  projectRoot: string;
  action: BatchAction;
  cards: { clientPath: string; summary: ClientMediaSummary; anchorPath: string | null; included: boolean }[];
}) {
  const errors: string[] = [];
  for (const card of options.cards) {
    if (!card.included) continue;
    try {
      await runClientBatch({
        projectRoot: options.projectRoot,
        clientPath: card.clientPath,
        action: options.action,
        summary: card.summary,
        anchorPath: card.anchorPath,
      });
    } catch (error) {
      errors.push(`${card.clientPath.split(/[\\/]/).pop()}: ${String(error).replace(/^Error: /, '')}`);
    }
  }
  if (errors.length) throw Error(errors.join(' · '));
}
