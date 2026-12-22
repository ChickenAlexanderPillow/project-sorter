import type { ClientAsset } from './clientFileGroups.ts';
import type { Job, Plan } from './audioQueue.ts';
import { mediaPathKey } from './filedAsset.ts';

export type AudioMode = 'clean' | 'clean_sync' | 'sync';
export const microphone = (f: ClientAsset) =>
  f.kind === 'audio' &&
  ['Raw', 'Clean'].includes(f.variant) &&
  /\.(wav|wave|mp3|flac|m4a|aac|ogg|wma|aiff?)$/i.test(f.name) &&
  f.size > 0;
export const synced = (f: ClientAsset) => f.variant === 'Clean' && /\.mov$/i.test(f.name);

export function audioActions(files: ClientAsset[], pairs: Map<string, string>) {
  if (files.length < 2 || !files.every(microphone)) return null;
  const paths = new Set(files.map((f) => f.path));
  const duplicate = files.find((f) => paths.has(pairs.get(f.path) ?? ''));
  const raw = files.filter((f) => f.variant === 'Raw');
  return {
    duplicate,
    clean: raw.length === files.length && raw.some((f) => !pairs.has(f.path)),
    sync: raw.length ? ('clean_sync' as const) : ('sync' as const),
  };
}

export function suggestTake(
  files: ClientAsset[],
  listing: ClientAsset[],
  jobs: Job[],
  action: AudioMode,
  reserved: string[] = [],
) {
  const paths = files.map((f) => mediaPathKey(f.path));
  const names = new Set(listing.filter(synced).map((f) => f.name.toLowerCase()));
  const prefix = 'clean_synced_';
  const pending = new Set(reserved.map((n) => n.toLowerCase()));
  for (const job of [...jobs].reverse()) {
    const p = job.plan;
    if (
      !p.group ||
      !p.sync ||
      p.action !== action ||
      p.tracks.length !== paths.length ||
      pending.has(p.group.toLowerCase())
    )
      continue;
    if (
      p.tracks.every((t, i) => mediaPathKey(t.source.path) === paths[i]) &&
      listing.some((f) => mediaPathKey(f.path) === mediaPathKey(p.sync!.output))
    )
      return p.group;
  }
  const parents = files.map((f) => f.relative_path.split(/[\\/]/).slice(0, -1).join('/'));
  const folder = parents[0]?.split('/').pop() || '';
  if (
    folder &&
    parents.every((p) => p === parents[0]) &&
    files.every((f) => f.variant === 'Raw') &&
    !/^(?:\d+[_ -]*)?(audio|raw|audio_raw|mics|media|sound)$/i.test(folder) &&
    folder.length <= 90 &&
    !names.has(prefix + folder.toLowerCase() + '.mov') &&
    !pending.has(folder.toLowerCase())
  )
    return folder;
  for (let i = 1; ; i++) {
    const n = 'Take ' + String(i).padStart(2, '0');
    if (!names.has(prefix + n.toLowerCase() + '.mov') && !pending.has(n.toLowerCase())) return n;
  }
}

export function draftAudio(
  clientPath: string,
  files: ClientAsset[],
  action: AudioMode,
  group: string,
  wet = 100,
  reprocess = false,
  replace = false,
) {
  return {
    clientPath,
    action,
    group: action === 'clean' ? '' : group.trim(),
    profile: 'dialogue_v31',
    ...(action !== 'sync' && wet !== 100 ? { wet_percent: wet } : {}),
    replace_sync: replace,
    tracks: files.map((f) => ({
      path: f.path,
      role: Array.from(
        f.name
          .replace(/\.[^.]+$/, '')
          .replace(/^CLEAN_/i, '')
          .trim() || 'Mic',
      )
        .slice(0, 100)
        .join(''),
      reprocess: reprocess && f.variant === 'Raw',
    })),
  };
}
export function reviewAudio(plan: Plan) {
  const render = plan.tracks.some((t) => ['clean', 'replace'].includes(t.decision));
  const reuse = !render && (!plan.sync || plan.sync.decision === 'reuse');
  const replace = plan.tracks.some((t) => t.decision === 'replace') || plan.sync?.decision === 'replace';
  return { render, reuse, review: plan.blocked || replace || plan.warnings.length > 0 };
}
