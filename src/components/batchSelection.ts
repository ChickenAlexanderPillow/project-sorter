import {
  clientAllMediaGroups,
  clientMediaStem,
  clientRecordingFiles,
  type ClientAsset,
} from './clientFileGroups.ts';
import { microphone } from './audioSelection.ts';
import { mediaPathKey } from './filedAsset.ts';

export type BatchAction = 'clean' | 'sync' | 'clean_sync';

export type BatchMedia = ClientAsset & { duration_secs?: number | null; start_ns?: string | null };

export type ClientMediaSummary = {
  clientPath: string;
  files: BatchMedia[];
  rawVideo: BatchMedia[];
  cleanVideo: BatchMedia[];
  proxyVideo: BatchMedia[];
  rawAudio: BatchMedia[];
  cleanAudio: BatchMedia[];
  uncleanedRawAudio: BatchMedia[];
  syncMedia: BatchMedia[];
  suggestedAnchor: BatchMedia | null;
};

export function rawVideoFiles(files: BatchMedia[]) {
  return files.filter((file) => file.kind === 'video' && file.variant === 'Raw' && file.size > 0);
}

export function rawAudioFiles(files: BatchMedia[]) {
  return files.filter((file) => file.variant === 'Raw' && microphone(file));
}

export function cleanVideoFiles(files: BatchMedia[]) {
  return files.filter((file) => file.kind === 'video' && file.variant === 'Clean' && file.size > 0);
}

export function proxyVideoFiles(files: BatchMedia[]) {
  return files.filter((file) => file.kind === 'video' && file.variant === 'Proxy' && file.size > 0);
}

export function cleanAudioFiles(files: BatchMedia[]) {
  return files.filter((file) => file.variant === 'Clean' && microphone(file));
}

/** Raw audio that does not already have a clean counterpart, matching All-media pairing. */
export function uncleanedRawAudioFiles(files: BatchMedia[]) {
  const cleaned = new Set(cleanAudioFiles(files).map((file) => clientMediaStem(file.name)));
  return rawAudioFiles(files).filter((file) => !cleaned.has(clientMediaStem(file.name)));
}

export function syncMediaFiles(files: BatchMedia[]) {
  return [...rawVideoFiles(files), ...rawAudioFiles(files)];
}

function rankAnchor(left: BatchMedia, right: BatchMedia) {
  const duration = (right.duration_secs ?? 0) - (left.duration_secs ?? 0);
  if (duration) return duration;
  if (right.size !== left.size) return right.size - left.size;
  return left.name.localeCompare(right.name);
}

/** Suggestion only. Sync still waits for the user to confirm this file. */
export function suggestedAnchor(files: BatchMedia[]): BatchMedia | null {
  const videos = rawVideoFiles(files).slice().sort(rankAnchor);
  if (videos[0]) return videos[0];
  const audio = rawAudioFiles(files).slice().sort(rankAnchor);
  return audio[0] ?? null;
}

export function summarizeClientMedia(clientPath: string, files: BatchMedia[]): ClientMediaSummary {
  const grouped = clientAllMediaGroups(clientRecordingFiles(files, {}));
  const video = grouped.find((group) => group.variant === 'Video');
  const audio = grouped.find((group) => group.variant === 'Audio');
  const take = (group: typeof video, variant: string) =>
    (group?.subgroups.find((part) => part.variant === variant)?.files ?? []) as BatchMedia[];
  const rawVideo = take(video, 'Raw');
  const cleanVideo = take(video, 'Clean');
  const proxyVideo = take(video, 'Proxy');
  const rawAudio = take(audio, 'Raw').filter(microphone);
  const cleanAudio = take(audio, 'Clean').filter(microphone);
  const uncleanedRawAudio = uncleanedRawAudioFiles([...rawAudio, ...cleanAudio]);
  const syncMedia = [...rawVideo, ...rawAudio];
  return {
    clientPath,
    files,
    rawVideo,
    cleanVideo,
    proxyVideo,
    rawAudio,
    cleanAudio,
    uncleanedRawAudio,
    syncMedia,
    suggestedAnchor: suggestedAnchor(files),
  };
}

export function mediaBelongsToClient(clientPath: string, path: string) {
  const client = mediaPathKey(clientPath).replace(/\/+$/, '');
  const media = mediaPathKey(path);
  return media === client || media.startsWith(client + '/');
}

export function assertPerClientFiles(clientPath: string, files: { path: string }[]) {
  const mixed = files.find((file) => !mediaBelongsToClient(clientPath, file.path));
  if (mixed) throw Error('Batch work stays inside one client.');
}

export function toggleClientPath(selected: string[], path: string) {
  return selected.includes(path) ? selected.filter((item) => item !== path) : [...selected, path];
}

export function selectAllClientPaths(visible: string[]) {
  return [...visible];
}

export function canClean(summary: ClientMediaSummary) {
  return summary.uncleanedRawAudio.length > 0;
}

export function canSync(summary: ClientMediaSummary) {
  return summary.syncMedia.length >= 2 && !!summary.suggestedAnchor;
}

export function actionNeedsAnchor(action: BatchAction) {
  return action !== 'clean';
}

export function confirmReady(
  action: BatchAction,
  cards: { included: boolean; summary: ClientMediaSummary; anchorPath: string | null }[],
) {
  const active = cards.filter((card) => card.included);
  if (!active.length) return false;
  if (action === 'clean') return active.some((card) => canClean(card.summary));
  return active.every((card) => {
    if (!canSync(card.summary) && action === 'sync') return false;
    if (action === 'clean_sync' && !canClean(card.summary) && !canSync(card.summary)) return false;
    if (!actionNeedsAnchor(action)) return true;
    if (!canSync(card.summary)) return action === 'clean_sync' && canClean(card.summary);
    return !!card.anchorPath && card.summary.syncMedia.some((file) => file.path === card.anchorPath);
  });
}

export function countLabel(summary: ClientMediaSummary) {
  const parts = [
    summary.rawVideo.length ? `${summary.rawVideo.length} raw video` : '',
    summary.cleanVideo.length ? `${summary.cleanVideo.length} clean video` : '',
    summary.proxyVideo.length ? `${summary.proxyVideo.length} proxy` : '',
    summary.rawAudio.length ? `${summary.rawAudio.length} raw audio` : '',
    summary.cleanAudio.length ? `${summary.cleanAudio.length} clean audio` : '',
  ].filter(Boolean);
  return parts.join(' · ') || 'No raw media';
}
