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

type Listing = { files: ClientAsset[] };
type RecordingRow = { path: string; recording_metadata: { duration_ns?: string | null } | null };

function durationSecs(row?: RecordingRow | null) {
  const ns = row?.recording_metadata?.duration_ns;
  if (!ns || !/^\d{1,19}$/.test(ns)) return null;
  return Number(BigInt(ns) / 1_000_000n) / 1000;
}

export async function loadClientMedia(projectRoot: string, clientPath: string): Promise<ClientMediaSummary> {
  const [listing, recordings] = await Promise.all([
    invoke<Listing>('client_files_list', { clientPath, category: 'all' }),
    invoke<RecordingRow[]>('client_files_recordings', { projectRoot, clientPath }).catch(() => [] as RecordingRow[]),
  ]);
  const durations = new Map(recordings.map((row) => [row.path, durationSecs(row)]));
  const files: BatchMedia[] = listing.files.map((file) => ({
    ...file,
    duration_secs: durations.get(file.path) ?? null,
  }));
  return summarizeClientMedia(clientPath, files);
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
