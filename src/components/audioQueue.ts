import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useSyncExternalStore } from 'react';
import { mediaPathKey } from './filedAsset';
import { reviewAudio, type draftAudio } from './audioSelection';

export type Warning = string | { track: string; reference: string; samples: number; estimated_samples: number };
export type Plan = {
  client: string;
  raw_dir: string;
  clean_dir: string;
  group: string | null;
  action: string;
  blocked: boolean;
  warnings: Warning[];
  tracks: {
    source: { path: string };
    kind: string;
    name: string;
    role: string;
    output: string;
    decision: string;
  }[];
  sync?: { decision: string; output: string };
};
export type Job = {
  id: string;
  state: string;
  plan: Plan;
  files: { state: string; error?: string; output?: string }[];
  sync_output?: string;
  warnings: Warning[];
  error?: string;
};
type Info = { installed: boolean; updateAvailable: boolean; version: string; disabled: boolean; rollback: boolean; history: boolean };
type Msg = {
  event: string;
  request_id: string;
  batch_id: string;
  plan: Plan;
  confirmation: string;
  error: string;
  percent: number;
  stage: string;
  file: string;
  file_percent?: number;
  jobs: Job[];
  paused: boolean;
  background: boolean;
  result: Job;
  output: string;
};
type State = {
  info?: Info;
  error: string;
  jobs: Job[];
  paused: boolean;
  background: boolean;
  progress: Record<string, { percent: number; label: string; file?: string; filePercent?: number }>;
  checking: AudioDraft[];
  busy: boolean;
  setup?: number;
  setupError?: string;
  driver?: boolean;
  weights?: boolean;
};
let state: State = {
  error: '',
  jobs: [],
  paused: false,
  background: false,
  progress: {},
  busy: false,
  checking: [],
};
const listeners = new Set<() => void>();
const waiting = new Map<string, { resolve: (m: Msg) => void; reject: (e: Error) => void }>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
const empty = state;
export const useAudio = (enabled = true) => useSyncExternalStore(subscribe, () => (enabled ? state : empty));
const patch = (data: Partial<State>) => {
  state = { ...state, ...data };
  listeners.forEach((f) => f());
};
export const active = (job: Job) => ['running', 'queued'].includes(job.state);
export const audioBusy = () =>
  state.busy || state.checking.length > 0 || waiting.size > 0 || state.jobs.some(active);
export const nameOf = (s: string) => s.split(/[\\/]/).pop();
export const fail = (e: unknown) => patch({ error: String(e) });
const send = <T>(command: string, data: object = {}) =>
  invoke<T>('audio_command', { input: { ...data, command } });
export const control = (command: string, data: object = {}) =>
  send(command, { request_id: crypto.randomUUID(), ...data }).catch(fail);
export const refreshAudio = () => control('status');

function receive(m: Msg) {
  const pending = waiting.get(m.request_id);
  if (pending) {
    waiting.delete(m.request_id);
    if (m.error) pending.reject(new Error(m.error));
    else pending.resolve(m);
  }
  switch (m.event) {
    case 'setup':
      patch({ setup: m.percent });
      break;
    case 'ready':
      patch({ setup: undefined, error: '' });
      break;
    case 'worker_error':
      if (!pending) {
        fail(m.error);
        if (m.batch_id) void refreshAudio();
      }
      break;
    case 'disconnected':
      waiting.forEach((p) => p.reject(new Error(m.error)));
      waiting.clear();
      patch({ error: m.error, jobs: [], setup: undefined });
      void control('restore');
      break;
    case 'status':
      patch({ jobs: m.jobs, paused: m.paused, background: m.background });
      break;
    case 'enqueued':
      patch({ progress: { ...state.progress, [m.batch_id]: { percent: 0, label: 'Queued' } } });
      void refreshAudio();
      break;
    case 'pause_requested':
    case 'resumed':
    case 'background':
      void refreshAudio();
      break;
    default: {
      if (!m.batch_id || m.event === 'yield' || m.event === 'engine_ready') return;
      if (m.event.startsWith('batch_') || m.event === 'file_completed' || m.event === 'sync_completed') {
        window.dispatchEvent(
          new CustomEvent('pepper-audio-files', { detail: m.result?.plan.clean_dir || m.output || '' }),
        );
        void refreshAudio();
      }
      const label = m.event.startsWith('sync')
        ? 'Syncing'
        : m.event === 'progress'
          ? 'Preparing'
          : m.event === 'file_progress'
            ? 'Cleaning'
            : m.event === 'file_skipped'
              ? 'Verified'
              : m.event === 'file_completed'
                ? 'Published'
                : 'Checking';
      const prev = state.progress[m.batch_id];
      patch({
        progress: {
          ...state.progress,
          [m.batch_id]: {
            percent: Math.max(m.percent || 0, prev?.percent || 0),
            label: label + (m.file ? ' · ' + nameOf(m.file) : ''),
            file: m.event === 'file_progress' ? m.file : undefined,
            filePercent: m.file_percent,
          },
        },
      });
    }
  }
}
let listening: Promise<unknown> | undefined;
export async function setup(command = 'info') {
  if (state.busy) return;
  patch({ busy: true, setupError: undefined, setup: undefined });
  try {
    await (listening ??= listen<Msg>('audio', (e) => receive(e.payload)));
    let info = await send<Info>(command);
    if (command === 'info' && info.updateAvailable && !info.disabled) {
      patch({ info, setup: 0 });
      info = await send<Info>('update');
    }
    patch({ info, jobs: info.disabled ? [] : state.jobs });
    if (info.installed && !info.disabled && info.history) await control('restore');
  } catch (e) {
    patch({ setupError: String(e) });
  } finally {
    patch({ busy: false, setup: undefined });
  }
}
async function submit(command: 'preview' | 'confirm', data: object) {
  const request_id = crypto.randomUUID();
  let sent!: Promise<{ weights: boolean; driver: boolean }>;
  const result = new Promise<Msg>((resolve, reject) => {
    patch({ error: '' });
    waiting.set(request_id, { resolve, reject });
    sent = send(command, { request_id, ...data });
    void sent
      .then((r) => patch({ weights: r.weights, driver: r.driver }))
      .catch((e) => {
        waiting.delete(request_id);
        reject(e);
      });
  });
  const [reply, capabilities] = await Promise.all([result, sent]);
  return { ...reply, ...capabilities };
}

export type AudioDraft = ReturnType<typeof draftAudio>;
export type AudioReview = { draft: AudioDraft; plan: Plan; confirmation: string };

/** Reserve sources before starting a cold worker, even if the client is collapsed mid-request. */
export function waitForClientAudio(clientPath: string) {
  const prefix = mediaPathKey(clientPath) + '/';
  return new Promise<void>((resolve, reject) => {
    const check = () => {
      const jobs = state.jobs.filter((job) => mediaPathKey(job.plan.clean_dir).startsWith(prefix));
      const failed = jobs.find((job) => job.state === 'failed');
      if (failed) {
        unsub();
        reject(Error(failed.error || 'Cleanup failed.'));
        return;
      }
      if (!state.checking.some((draft) => draft.clientPath === clientPath) && !jobs.some(active)) {
        unsub();
        resolve();
      }
    };
    const unsub = subscribe(() => check());
    check();
  });
}

export async function runAudio(draft: AudioDraft, approved?: AudioReview): Promise<AudioReview | undefined> {
  const paths = new Set(draft.tracks.map((t) => mediaPathKey(t.path)));
  const same = (path: string) => paths.has(mediaPathKey(path));
  const groupTaken = (group: string | null) => !!draft.group && group?.toLowerCase() === draft.group.toLowerCase();
  if (
    state.checking.some(
      (d) => d.tracks.some((t) => same(t.path)) || (d.clientPath === draft.clientPath && groupTaken(d.group)),
    ) ||
    state.jobs.some(
      (j) =>
        active(j) &&
        (j.plan.tracks.some((t) => same(t.source.path) || same(t.output)) ||
          (mediaPathKey(j.plan.clean_dir).startsWith(mediaPathKey(draft.clientPath) + '/') &&
            groupTaken(j.plan.group))),
    )
  )
    throw Error('Already in the audio queue.');
  patch({ checking: [...state.checking, draft] });
  try {
    let checked = approved;
    if (!checked) {
      const result = await submit('preview', draft);
      const { plan, confirmation } = result;
      const { render, reuse, review } = reviewAudio(plan);
      if (render && !result.weights)
        throw Error('Repair audio in Settings before cleaning. Sync only is still available.');
      if (render && !result.driver)
        throw Error('Cleanup needs the bundled denoiser. Repair audio in Settings. Sync only is still available.');
      if (review) return { draft, plan, confirmation };
      if (reuse) {
        window.dispatchEvent(new CustomEvent('pepper-audio-files', { detail: plan.clean_dir }));
        return;
      }
      checked = { draft, plan, confirmation };
    }
    if (checked.draft !== draft || checked.plan.blocked) throw Error('Check these recordings again.');
    const { batch_id: id } = await submit('confirm', { ...draft, confirmation: checked.confirmation });
    if (!state.jobs.some((j) => j.id === id)) {
      patch({
        jobs: [
          ...state.jobs,
          {
            id,
            state: 'queued',
            plan: checked.plan,
            files: draft.tracks.map(() => ({ state: 'pending' })),
            warnings: [],
          },
        ],
      });
    }
  } finally {
    patch({ checking: state.checking.filter((d) => d !== draft) });
  }
}
