import type { ClientAsset } from './clientFileGroups.ts';
import type { CameraSyncReport, CameraSyncTrack } from './cameraSyncTypes.ts';

const nameOf = (path: string) => path.split(/[\\/]/).pop() || path;

export function assetFromTrack(track: CameraSyncTrack, files: ClientAsset[]): ClientAsset {
  const found = files.find(file => file.path === track.path || file.path.replace(/\\/g, '/') === track.path.replace(/\\/g, '/'));
  if (found) return found;
  return {
    name: nameOf(track.path),
    path: track.path,
    relative_path: nameOf(track.path),
    kind: track.kind === 'audio' ? 'audio' : 'video',
    variant: track.kind === 'audio' ? 'Raw' : 'Raw',
    size: 0,
    modified_ms: null,
  };
}

export function syncedPreviewMedia(report: CameraSyncReport, files: ClientAsset[]) {
  const tracks = report.tracks?.length
    ? report.tracks
    : fallbackTracks(report);
  const videos = tracks.filter(track => track.kind !== 'audio').map(track => assetFromTrack(track, files));
  const audio = tracks.filter(track => track.kind === 'audio').map(track => assetFromTrack(track, files));
  const offsets = Object.fromEntries(tracks.map(track => [track.path, track.time_offset]));
  return { videos, audio, offsets, anchorPath: report.anchor_path };
}

function fallbackTracks(report: CameraSyncReport): CameraSyncTrack[] {
  const tracks: CameraSyncTrack[] = [];
  const seen = new Set<string>();
  if (report.anchor_path) {
    tracks.push({
      path: report.anchor_path,
      kind: /\.(wav|wave|mp3|aac|m4a|flac|aif|aiff|ogg|opus|wma)$/i.test(report.anchor_path) ? 'audio' : 'video',
      time_offset: 0,
      standard_score: null,
      confidence: 'anchor',
    });
    seen.add(report.anchor_path);
  }
  for (const pair of report.pairs) {
    if (!seen.has(pair.camera)) {
      tracks.push({
        path: pair.camera,
        kind: 'video',
        time_offset: pair.time_offset,
        standard_score: pair.standard_score,
        confidence: pair.confidence,
      });
      seen.add(pair.camera);
    }
    if (!seen.has(pair.recorder)) {
      tracks.push({
        path: pair.recorder,
        kind: 'audio',
        time_offset: 0,
        standard_score: null,
        confidence: 'anchor',
      });
      seen.add(pair.recorder);
    }
  }
  return tracks;
}

export function mediaLocalTime(clock: number, offset: number) {
  return clock - offset;
}
