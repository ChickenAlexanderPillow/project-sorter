import { invoke } from '@tauri-apps/api/core';
import { useSyncExternalStore } from 'react';
import { mediaPathKey } from './filedAsset';
import type { CameraSyncJob, CameraSyncReport } from './cameraSyncTypes';

export type { CameraSyncJob, CameraSyncReport, CameraSyncTrack } from './cameraSyncTypes';

const GENERIC_SYNC_FAILURE = 'Camera sync could not finish.';
export function publicSyncError(reason: unknown) {
  const text = String(reason);
  return /bbc|audio[- ]offset[- ]finder/i.test(text) ? GENERIC_SYNC_FAILURE : text;
}

type State = { jobs: CameraSyncJob[] };
let state: State = { jobs: [] };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const emit = () => listeners.forEach(listener => listener());
const patch = (jobs: CameraSyncJob[]) => {
  state = { jobs };
  emit();
};

export const useCameraSyncJobs = () => useSyncExternalStore(subscribe, () => state);
export const cameraSyncJobs = () => state.jobs;
export const activeCameraSync = (job: CameraSyncJob) => job.state === 'running';
export const jobForClient = (clientPath: string, jobs = state.jobs) =>
  [...jobs].reverse().find(job => mediaPathKey(job.clientPath) === mediaPathKey(clientPath));

export async function loadClientSyncTimeline(projectRoot: string, clientPath: string) {
  return invoke<CameraSyncReport | null>('load_client_sync_timeline', { projectRoot, clientPath });
}

export function startCameraSync(projectRoot: string, clientPath: string, anchorPath: string) {
  const running = state.jobs.find(
    job => job.state === 'running' && mediaPathKey(job.clientPath) === mediaPathKey(clientPath),
  );
  if (running) return running.id;
  const id = crypto.randomUUID();
  const job: CameraSyncJob = { id, projectRoot, clientPath, anchorPath, state: 'running' };
  patch([...state.jobs.filter(item => mediaPathKey(item.clientPath) !== mediaPathKey(clientPath)), job]);
  void invoke<CameraSyncReport>('sync_camera_recordings', { projectRoot, clientPath, anchorPath })
    .then(report => {
      patch(state.jobs.map(item => (item.id === id ? { ...item, state: 'complete', report, error: undefined } : item)));
      window.dispatchEvent(new CustomEvent('pepper-camera-sync', { detail: clientPath }));
    })
    .catch(reason => {
      patch(state.jobs.map(item => (item.id === id ? { ...item, state: 'failed', error: publicSyncError(reason) } : item)));
    });
  return id;
}

export function clearCameraSync(clientPath: string) {
  patch(state.jobs.filter(job => mediaPathKey(job.clientPath) !== mediaPathKey(clientPath) || job.state === 'running'));
}
