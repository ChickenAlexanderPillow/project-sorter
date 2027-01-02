import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ArrowUpRight, ChevronDown, FolderOpen, LoaderCircle, Plus, RefreshCw } from 'lucide-react';
import type { FileContextMenu } from './ClientFiles';
import type { ClientAsset } from './clientFileGroups';
import { ProjectHealthIndicator } from './PremiereProjectHealth';
import { premiere, projectAge, projectChoices } from './projectChoices';
import { mediaPathKey } from './filedAsset';
import './ProjectPicker.css';

type Props = {
  projectRoot: string;
  clientPath: string;
  revision: number;
  active: boolean;
  onHealth: (path: string) => void;
  onContextMenu: FileContextMenu;
  onCreate?: () => void;
};

const apps: Record<string, string> = {
  prproj: 'Premiere', aep: 'After Effects', aepx: 'After Effects',
  sesx: 'Audition', blend: 'Blender', drp: 'Resolve', otio: 'OpenTimelineIO',
};
const recentListings = new Map<string, ClientAsset[]>();

export function ProjectPicker({ projectRoot, clientPath, revision, active, onHealth, onContextMenu, onCreate }: Props) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [opening, setOpening] = useState(false);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const clientKey = mediaPathKey(clientPath);
  const [files, setFiles] = useState(() => recentListings.get(clientKey));

  useEffect(() => {
    if (!active) return;
    let generation = 0;
    const refresh = () => {
      const request = ++generation;
      void invoke<{ files: ClientAsset[] }>('client_files_list', { clientPath, category: 'edit' })
        .then(result => {
          if (request === generation) {
            recentListings.delete(clientKey);
            recentListings.set(clientKey, result.files);
            if (recentListings.size > 32) {
              const oldest = recentListings.keys().next();
              if (!oldest.done) recentListings.delete(oldest.value);
            }
            setFiles(result.files);
            setError('');
          }
        })
        .catch(reason => { if (request === generation) setError(String(reason)); });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { generation++; window.removeEventListener('focus', refresh); };
  }, [clientPath, clientKey, revision, active, retry]);

  const close = () => menu.current?.hidePopover();
  useLayoutEffect(() => {
    if (!active) menu.current?.hidePopover();
  }, [active]);
  useEffect(() => {
    if (!expanded || !active || !files || files.length < 2) {
      if (expanded) close();
      return;
    }
    const scroll = (event: Event) => {
      if (!menu.current?.contains(event.target as Node)) close();
    };
    window.addEventListener('resize', close);
    document.addEventListener('scroll', scroll, true);
    return () => {
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', scroll, true);
    };
  }, [expanded, active, files]);

  const { projects, primary } = projectChoices(files ?? []);
  function position() {
    const el = menu.current!;
    const rect = anchor.current!.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    const above = below < 280 && rect.top > below;
    el.style.left = Math.max(8, Math.min(rect.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8)) + 'px';
    el.style.maxHeight = Math.min(380, (above ? rect.top : below) - 12) + 'px';
    el.style.top = (above ? rect.top - el.offsetHeight - 4 : rect.bottom + 4) + 'px';
  }
  async function launch(file: ClientAsset, reveal = false) {
    if (opening) return;
    close();
    setError('');
    setOpening(true);
    try {
      if (reveal) await invoke('open_file_location', {path: file.path});
      else await invoke('client_files_open_project', {clientPath, path: file.path});
    } catch (reason) {
      setError(String(reason));
    } finally {
      setOpening(false);
    }
  }
  function health(file: ClientAsset) {
    close();
    onHealth(file.path);
  }
  function context(event: React.MouseEvent, file: ClientAsset) {
    close();
    const app = apps[file.name.split('.').pop()?.toLowerCase() ?? ''];
    onContextMenu(event, file.name, [
      { label: app ? 'Open in ' + app : 'Open project', action: () => void launch(file) },
      ...(premiere(file) ? [{ label: 'Check media', action: () => health(file) }] : []),
      { label: 'Open file location', action: () => void launch(file, true) },
    ]);
  }
  if (files && !primary && !onCreate && !error) return null;
  const create = onCreate && <button type="button" className="pp-create" onClick={onCreate}>
    <Plus size={14}/>Create project
  </button>;
  return <div className="project-picker" ref={anchor}>
    {!files ? <button type="button" disabled={!error} onClick={() => setRetry(n => n + 1)}>
      {error ? <RefreshCw size={14}/> : <LoaderCircle size={14} className="cf-spin"/>}
      {error ? 'Retry projects' : 'Projects'}
    </button> : !primary ? create : <>
      <button type="button" className="pp-main" disabled={opening} title={'Open ' + primary.relative_path}
        onClick={() => void launch(primary)} onContextMenu={event => context(event, primary)}>
        {opening ? <LoaderCircle size={14} className="cf-spin"/> : <ArrowUpRight size={14}/>}<span>{primary.name}</span>
      </button>
      {projects.length > 1 && <>
      <button type="button" className="pp-toggle" aria-label="Choose project" popoverTarget={id}>
        <ChevronDown size={14}/>
      </button>
      <div ref={menu} id={id} popover="auto" className="pp-menu" role="group" aria-label="Editing projects"
        onBeforeToggle={event => {
          if (event.newState === 'open') requestAnimationFrame(() => {
            if (menu.current?.matches(':popover-open')) position();
          });
        }}
        onToggle={event => setExpanded(event.newState === 'open')}>
        {projects.map(file => <div className="pp-row" key={file.path} onContextMenu={event => context(event, file)}>
          <button type="button" className="pp-project" title={file.relative_path} disabled={opening} onClick={() => void launch(file)}>
            <span>{file.name}</span>
            <small title={file.modified_ms == null ? undefined : new Date(file.modified_ms).toLocaleString()}>{projectAge(file.modified_ms)}</small>
          </button>
          {expanded && file !== primary && premiere(file) && <ProjectHealthIndicator key={file.modified_ms} projectRoot={projectRoot} clientPath={clientPath}
            projectPath={file.path} onClick={() => health(file)}/>}
          <button type="button" className="pp-reveal" title="Open file location" aria-label={'Open file location for ' + file.name}
            onClick={() => void launch(file, true)}><FolderOpen size={14}/></button>
        </div>)}
      </div>
      </>}
      {premiere(primary) && <ProjectHealthIndicator key={primary.path + ':' + primary.modified_ms + ':' + revision}
        projectRoot={projectRoot} clientPath={clientPath} projectPath={primary.path} onClick={() => health(primary)}/>}
    </>}
    {error && <span className="pp-error" role="alert" title={error}>{error}</span>}
  </div>;
}
