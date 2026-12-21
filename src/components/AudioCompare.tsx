import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { SourceMediaPreview } from './SourceMediaPreview';
import type { ClientAsset } from './clientFileGroups';
import { audioPosition } from './audioPosition';
import { Warnings } from './AudioTools';
import type { Warning } from './audioQueue';

type Choice = { label: string; path?: string; original?: string; delay?: number; kind?: string };
type Info = { choices: Choice[]; warnings?: Warning[] };
export function AudioCompare({
  clientPath,
  file,
  revision,
  resume,
}: {
  clientPath: string;
  file: ClientAsset;
  revision: number;
  resume: { time: number; playing: boolean; volume: number; muted: boolean } | null;
}) {
  const path = file.path;
  const mov = /\.mov$/i.test(path);
  const [info, setInfo] = useState<Info>();
  const [error, setError] = useState('');
  const [stream, setStream] = useState(0);
  const [source, setSource] = useState(!mov);
  const [preview, setPreview] = useState(mov ? '' : path);
  const [seek, setSeek] = useState(resume?.time ?? 0);
  const wrapper = useRef<HTMLDivElement>(null);
  const restore = useRef(resume);
  useEffect(() => {
    const element = wrapper.current;
    if (!element || !restore.current) return;
    function apply(e?: Event) {
      const a = e?.target ?? element?.querySelector('audio');
      const r = restore.current;
      if (!r || !(a instanceof HTMLAudioElement) || a.readyState < 1) return;
      restore.current = null;
      a.currentTime = Math.min(r.time, a.duration);
      a.volume = r.volume;
      a.muted = r.muted;
      if (r.playing) void a.play().catch(() => {});
    }
    element.addEventListener('loadedmetadata', apply, true);
    apply();
    return () => element.removeEventListener('loadedmetadata', apply, true);
  }, []);
  const current = useRef(0);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [fraction, setFraction] = useState(0);
  const [loop, setLoop] = useState<number | null>(null);
  useEffect(() => {
    setPeaks([]);
    setLoop(null);
    if (!preview) return;
    let ignore = false;
    const timer = setTimeout(() => {
      void invoke<number[]>('audio_command', {
        input: {
          command: 'waveform',
          clientPath,
          path: source ? preview : path,
          index: mov && !source ? stream : undefined,
        },
      })
        .then((data) => {
          if (!ignore && Array.isArray(data)) setPeaks(data);
        })
        .catch(() => {});
    }, 250);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [preview, stream, source, path, clientPath, mov]);
  const inspect = <T,>(index?: number) =>
    invoke<T>('audio_command', { input: { command: 'audition', clientPath, path, index } });
  useEffect(() => {
    let active = true;
    if (!mov) return;
    void inspect<Info>()
      .then((data) => {
        if (active) setInfo(data);
      })
      .catch((e) => {
        if (active && mov) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [path, revision]);
  const item = info?.choices[stream];
  useEffect(() => {
    if (!mov || !item || source) return;
    let active = true;
    setError('');
    void inspect<{ path: string }>(stream)
      .then((data) => {
        if (active) setPreview(data.path);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [item, stream, source, mov]);
  const change = (i: number, original: boolean) => {
    if (stream === i && original === source) return;
    const next = info!.choices[i];
    // All synced streams already share the same timeline.
    const previous = source ? 0 : (item?.delay ?? 0);
    const offset = original ? 0 : (next.delay ?? 0);
    const time = source === original ? current.current : audioPosition(current.current, previous, offset);
    current.current = time;
    setSeek(time);
    setSource(original);
    setStream(i);
    setPreview(original ? (mov ? next.original! : path) : mov ? '' : next.path!);
  };
  useEffect(() => {
    const root = wrapper.current;
    if (!root || loop === null) return;
    const replay = (event: Event) => {
      if (event.target instanceof HTMLAudioElement) {
        event.target.currentTime = loop;
        void event.target.play().catch(() => {});
      }
    };
    root.addEventListener('ended', replay, true);
    return () => root.removeEventListener('ended', replay, true);
  }, [loop]);
  return (
    <div ref={wrapper} className="au-player">
      {item && (
        <div className="au-switch">
          {mov && (
            <>
              <span>Solo</span>
              <select
                aria-label="Audition microphone"
                value={stream}
                onChange={(e) => change(Number(e.target.value), false)}
              >
                {info!.choices.map((c, i) => (
                  <option key={i} value={i}>
                    {c.label}
                  </option>
                ))}
              </select>
              {item.delay != null && <span>+{(item.delay / 48).toFixed(2)} ms</span>}
            </>
          )}
          {(!mov || item.original) && (
            <>
              <button aria-pressed={source} onClick={() => change(stream, true)}>
                {mov ? item.kind : file.variant}
              </button>
              <button aria-pressed={!source} onClick={() => change(stream, false)}>
                {mov ? 'Synced' : item.label}
              </button>
            </>
          )}
        </div>
      )}
      {info?.warnings && <Warnings items={info.warnings} />}
      {preview && peaks.length > 0 && !error && (
        <div className="au-overview">
          <svg viewBox="0 0 512 120" preserveAspectRatio="none" aria-hidden="true">
            {peaks.map((v, i) => {
              const h = Math.max(0.8, 54 * Math.sqrt(v / 255));
              return (
                <path
                  key={i}
                  d={`M${i + 0.5} ${60 - h}v${h * 2}`}
                  stroke={i < 512 * fraction ? '#eee' : '#888'}
                  strokeWidth=".8"
                />
              );
            })}
            <path d={`M${fraction * 512} 0v120`} stroke="#fff" />
          </svg>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            aria-label="Seek waveform"
            value={fraction}
            onChange={(e) => {
              const media = wrapper.current?.querySelector('audio');
              if (media && Number.isFinite(media.duration)) {
                setLoop(null);
                media.currentTime = media.duration * Number(e.target.value);
              }
            }}
          />
          <button
            aria-pressed={loop !== null}
            title="Loop five seconds from here"
            onClick={() => {
              const media = wrapper.current?.querySelector('audio');
              if (media && Number.isFinite(media.duration))
                setLoop(loop === null ? Math.min(current.current, Math.max(0, media.duration - 5)) : null);
            }}
          >
            Loop 5s
          </button>
        </div>
      )}
      {error ? (
        <div className="au-warn">{error}</div>
      ) : preview ? (
        <SourceMediaPreview
          key={preview}
          path={preview}
          showHeading={false}
          seekTo={seek}
          onPlaybackTimeChange={(t, d) => {
            if (d > 0) {
              current.current = t;
              setFraction(t / d);
              const media = wrapper.current?.querySelector('audio');
              if (loop !== null && media && !media.paused && (t >= Math.min(loop + 5, d - 0.1) || t < loop - 0.05))
                media.currentTime = loop;
            }
          }}
        />
      ) : (
        <div className="cf-loading">Opening microphone…</div>
      )}
    </div>
  );
}
