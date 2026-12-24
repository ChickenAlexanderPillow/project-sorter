import { MarkerInspector } from './MarkerInspector';
import { ClientPeople } from './ClientPeople';
import type { ClientIdentity } from './clientIdentity';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { LockKeyhole, AudioLines, Check, ChevronRight, File, GripVertical, Image, LoaderCircle, NotebookPen, RefreshCw, Trash2, Video } from 'lucide-react';
import { formatNoteTime, parseNoteTime } from './noteTiming';
import { startNativeFileDrag } from './nativeFileDrag';
import type { FileContextMenu } from './ClientFiles';
import { IssueLabel, issueMenu, markerMenu, markerDetails, IssueOptions, issueName } from './NoteIssues';
import { ListFilter, ChevronLeft, Paperclip, PenLine, X } from 'lucide-react';
import { SourceMediaPreview } from './SourceMediaPreview';
import { markerCaption, ClientNotesSync, setTaskDone, patchMarker, type NoteTask as Task, type NoteReference as MediaReference } from './clientNotesSync';

type MediaFile = { name: string; path: string; relative_path: string; kind: string };
type Listing = { files: MediaFile[] };
export type ClientNoteMarker = ReturnType<typeof markerDetails>;
export type ClientNotePreview = { readOnly?: boolean; patch:(taskId:string,id:string,changes:Partial<MediaReference>)=>void; taskId: string; referenceId: string; path: string; name: string; kind: string; timecode: string; markers: ClientNoteMarker[]; revealMarker: (taskId: string, referenceId: string) => void; addTimestamp: (value: string, end?: string, owner?:string, issue?:Task['issue']) => ClientNoteMarker; editTimestamp: (taskId: string, referenceId: string, value: string, end?: string) => void };
type MediaCategory = 'all' | 'video' | 'audio' | 'stills' | 'stock';
const CATEGORIES: { id: MediaCategory; name: string }[] = [
  { id: 'all', name: 'All' }, { id: 'video', name: 'Video' },
  { id: 'audio', name: 'Audio' }, { id: 'stills', name: 'Stills' },
  { id: 'stock', name: 'Stock' },
];
const isStock = (file: MediaFile) => /(?:^|[\\/])090_STOCK(?:[\\/]|$)/i.test(file.relative_path);
const inCategory = (file: MediaFile, category: MediaCategory) => category === 'all' || (category === 'stock' ? isStock(file)
  : category === 'video' ? file.kind === 'video' && !isStock(file)
  : category === 'audio' ? file.kind === 'audio' && !isStock(file)
  : file.kind === 'image' && !isStock(file));
function MediaName({name}:{name:string}) {
  // Keep the take number and extension visible even in the narrow Notes pane.
  if(name.length<=18)return <span>{name}</span>;
  return <span className="cen-media-name" aria-label={name}><span>{name.slice(0,-9)}</span><span>{name.slice(-9)}</span></span>;
}
const signature = (tasks: Task[]) => JSON.stringify(tasks);
const makeTask = (): Task => ({ id: crypto.randomUUID(), text: '', completed: false, references: [] });
const isDraft = (task: Task) => !task.completed && !task.text.trim() && !(task.references || []).length;
const orderTasks = (tasks: Task[]) => [...tasks.filter(task => !task.completed), ...tasks.filter(task => task.completed)];
const prepareLoadedTasks = (saved: Task[]) => {
  let loadedTasks = orderTasks(saved.map(task => ({ ...task, references: task.references || [] })));
  const legacyMarkers = loadedTasks.filter(task => !task.owner && !task.text.trim() && task.references.length > 0 && task.references.every(reference => reference.timecode.trim()));
  for (const markerTask of legacyMarkers) {
    const path = markerTask.references[0]?.relative_path;
    const owner = loadedTasks.find(task => !task.owner && task.id !== markerTask.id && task.references.some(reference => reference.relative_path === path && !reference.timecode.trim()));
    if (owner) loadedTasks = loadedTasks.map(task => task.id === owner.id ? { ...task, references: [...task.references, ...markerTask.references] } : task).filter(task => task.id !== markerTask.id);
  }
  const normalizedTasks = normalizeTasks(orderTasks(loadedTasks));
  return { tasks: normalizedTasks };
};
const normalizeTasks = (tasks: Task[]) => {
  const draft = [...tasks].reverse().find(isDraft) || makeTask();
  return [...tasks.filter(task => !task.completed && !isDraft(task)), draft, ...tasks.filter(task => task.completed)];
};
const savedTasks = (tasks: Task[]) => tasks.filter(task => !isDraft(task));
function migrateInlineReferences(task: Task, files: MediaFile[]): Task {
  if (task.owner) return task;
  let text = task.text;
  const references = [...(task.references || [])];
  for (const file of [...files].sort((a, b) => b.relative_path.length - a.relative_path.length)) {
    const token = `@${file.relative_path}`;
    let index = text.indexOf(token);
    while (index >= 0) {
      let end = index + token.length, timecode = '';
      const suffix = text.slice(end).match(/^\s+\[([^\]]+)\]/);
      if (suffix) { timecode = suffix[1]; end += suffix[0].length; }
      const before = text.slice(0, index), after = text.slice(end);
      text = `${before}${before.endsWith(' ') && after.startsWith(' ') ? after.slice(1) : after}`;
      references.push({ id: crypto.randomUUID(), relative_path: file.relative_path, name: file.name, timecode });
      index = text.indexOf(token, index + 1);
    }
  }
  return { ...task, text: text.trim(), references };
}

export function ClientEditNotes({onIdentitySaved,playback,seek,onContextMenu,identity, clientPath, activePreviewId, activePreviewPath, playbackActiveIds=[], onPreviewChange, onMarkersChange }: { playback:{currentTime:number;duration:number}; seek:(seconds:number)=>void; onContextMenu: FileContextMenu; clientPath: string; identity?: ClientIdentity | null; onIdentitySaved:(path:string,identity:ClientIdentity)=>void; activePreviewId: string | null; activePreviewPath: string | null; playbackActiveIds?:string[]; onPreviewChange: (preview: ClientNotePreview | null) => void; onMarkersChange:(markers:ClientNoteMarker[])=>void }) {
  const [filter,setFilter]=useState<Task['issue']>('');
  const [replacement,setReplacement]=useState<MediaFile|null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [editingInstruction,setEditingInstruction]=useState<string|null>(null);
  const [editingTask,setEditingTask]=useState<string|null>(null);
  const [selectedTask,setSelectedTask]=useState<string|null>(null);
  useEffect(()=>{
    if(activePreviewId)setSelectedTask(activePreviewId.split(':')[0]);
  },[activePreviewId]);
  const [completing,setCompleting]=useState<Set<string>>(new Set());
  const completionTimers=useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(()=>()=>{completionTimers.current.forEach(clearTimeout);},[clientPath]);
  const [reordering, setReordering] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; before: boolean } | null>(null);
  const noteDrag = useRef<{ id: string; pointerId: number; startY: number; target: { id: string; before: boolean } | null } | null>(null);
  const draggedMedia = useRef(false);
  const [status, setStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [error, setError] = useState('');
  const [mention, setMention] = useState<{ taskId: string; start: number; query: string } | null>(null);
  const [mentionFile, setMentionFile] = useState<MediaFile | null>(null);
  const [category, setCategory] = useState<MediaCategory>('all');
  const [active, setActive] = useState(0);
  const [pickerPosition, setPickerPosition] = useState<{ left: number; top: number } | null>(null);
  const panel = useRef<HTMLElement>(null);
  const inputRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const picker = useRef<HTMLDivElement>(null);
  const sync = useRef<ClientNotesSync | null>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; path: string } | null>(null);
  const nativeBusy = useRef(false);
  const cursor = useRef<{ id: string; position: number } | null>(null);
  useEffect(() => {
    let current = true;
    setFilter('');
    setLoaded(false); setTasks([]); setError(''); setStatus('saving'); setMention(null); setMentionFile(null);
    // Keep the sync baseline in the same order as the editor. Rendering
    // completed rows last must not trigger another write on every poll.
    const prepare = (rows: Task[]) => savedTasks(prepareLoadedTasks(rows).tasks);
    const session = new ClientNotesSync({
      load: () => invoke<Task[]>('client_edit_notes_load', { clientPath }).then(prepare),
      save: (tasks, baseTasks) => invoke<Task[]>('client_edit_notes_save', { clientPath, tasks, baseTasks }).then(prepare),
    }, saved => {
      if (!current) return;
      setTasks(previous => {
        const draft = previous.find(isDraft);
        return normalizeTasks([...saved, ...(draft ? [draft] : [])]);
      });
      setLoaded(true);
    }, (nextStatus, reason) => { if (current) { setStatus(nextStatus); setError(reason); } });
    sync.current = session;
    const clientName = clientPath.split(/[\\/]/).filter(Boolean).pop()?.toLowerCase();
    const unlisten = listen<string>('client-notes-changed', ({ payload }) => {
      if (current && payload.toLowerCase() === clientName) void session.remoteChanged();
    }).catch(reason => console.warn('Notes watcher unavailable, continuing to poll', reason));
    void session.refresh();
    const interval = window.setInterval(() => { void session.refresh(); }, 1000);
    const refresh = () => { void session.refresh(true); };
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', refresh);
    window.addEventListener('pepper-refresh-notes', refresh);
    document.addEventListener('visibilitychange', visible);
    void invoke<Listing>('client_files_list', { clientPath, category: 'all' })
      .then(listing => { if (current) setFiles(listing.files.filter(file => file.kind !== 'project')); })
      .catch(() => { /* Notes remain usable when media folders are unavailable. */ });
    return () => {
      current = false;
      void unlisten.then(dispose => dispose?.());
      session.stop();
      if (sync.current === session) sync.current = null;
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pepper-refresh-notes', refresh);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [clientPath]);

  useEffect(() => {
    if (!mention) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!picker.current?.contains(event.target as Node)) { setMention(null); setMentionFile(null); }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setMention(null); setMentionFile(null); }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => { document.removeEventListener('pointerdown', onPointerDown); document.removeEventListener('keydown', onKeyDown, true); };
  }, [mention]);

  useLayoutEffect(() => {
    if (!loaded) return;
    if (!sync.current?.update(savedTasks(tasks))) return;
    const timer = window.setTimeout(() => { void sync.current?.refresh(); }, 380);
    return () => window.clearTimeout(timer);
  }, [loaded, tasks]);

  useEffect(() => {
    if (!loaded || !files.length) return;
    const migrated = tasks.map(task => migrateInlineReferences(task, files));
    if (signature(migrated) !== signature(tasks)) setTasks(migrated);
  }, [files, loaded]);

  const categories = CATEGORIES.filter(item => item.id === 'all' || files.some(file => inCategory(file, item.id)));
  const results = mention && !mentionFile ? files.filter(file => inCategory(file, category)
    && `${file.name} ${file.relative_path}`.toLowerCase().includes(mention.query.toLowerCase())) : [];
  const moveTask = (id: string, target: string) => setTasks(current => {
    const from = current.findIndex(task => task.id === id);
    const to = current.findIndex(task => task.id === target);
    if (from < 0 || to < 0 || from === to || isDraft(current[to]) || current[from].completed !== current[to].completed) return current;
    const next = [...current]; const [task] = next.splice(from, 1); next.splice(to, 0, task);
    return normalizeTasks(next);
  });
  const updateTask = (id: string, update: Partial<Task>) => setTasks(current => normalizeTasks(current.map(task => !task.read_only && task.id === id ? { ...task, ...update } : task)));
  const patch=(taskId:string,id:string,changes:Partial<MediaReference>|null)=>setTasks(current=>normalizeTasks(current.map(task=>!task.read_only&&task.id===taskId?patchMarker(task,id,changes):task)));
  const finish=(id:string,done:boolean)=>setTasks(current=>normalizeTasks(current.map(task=>task.id===id?setTaskDone(task,done):task)));
  const completeTask=(id:string)=>{
    if(completing.has(id))return;
    setCompleting(current=>new Set([...current,id]));
    const pending=setTimeout(()=>{finish(id,true);setCompleting(current=>{const next=new Set(current);next.delete(id);return next;});completionTimers.current.delete(pending);},240);
    completionTimers.current.add(pending);
  };
  const removeTask = (id: string) => {
    if (tasks.some(task => task.id === id && isDraft(task))) return;
    if (activePreviewId?.startsWith(`${id}:`)) onPreviewChange(null);
    setTasks(current => normalizeTasks(current.filter(task => task.read_only || task.id !== id)));
    setMention(null); setMentionFile(null);
  };
  const addAfter = () => {
    const draft = tasks.find(isDraft);
    if (draft) requestAnimationFrame(() => inputRefs.current.get(draft.id)?.focus());
    else {
      const task = makeTask();
      setTasks(current => normalizeTasks([...current, task]));
      requestAnimationFrame(() => inputRefs.current.get(task.id)?.focus());
    }
  };
  const closePicker = () => { setMention(null); setMentionFile(null); };
  const selectMedia = (file: MediaFile) => insertReference(file);
  const placePicker = (input: HTMLTextAreaElement) => {
    const panelRect = panel.current?.getBoundingClientRect();
    if (!panelRect) return;
    const inputRect = input.getBoundingClientRect();
    const width = Math.min(320, panelRect.width - 16);
    setPickerPosition({
      left: Math.max(8, Math.min(inputRect.left - panelRect.left, panelRect.width - width - 8)),
      top: inputRect.bottom - panelRect.top + 4,
    });
  };
  const insertReference = (chosen = mentionFile) => {
    if (!mention || !chosen) return;
    const field = inputRefs.current.get(mention.taskId);
    if (!field) return;
    const task = tasks.find(item => item.id === mention.taskId);
    if (!task) return;
    const before = task.text.slice(0, mention.start), after = task.text.slice(field.selectionStart ?? mention.start);
    const nextText = `${before}${before.endsWith(' ') && after.startsWith(' ') ? after.slice(1) : after}`;
    const reference: MediaReference = { id: crypto.randomUUID(), relative_path: chosen.relative_path, name: chosen.name, timecode: '' };
    setTasks(current => normalizeTasks(current.map(item => !item.read_only && item.id === task.id ? { ...item, text: nextText, references: [...(item.references || []), reference] } : item)));
    closePicker(); cursor.current = { id: task.id, position: before.length };
    requestAnimationFrame(() => {
      const input = inputRefs.current.get(task.id);
      if (input && cursor.current) { input.focus(); input.setSelectionRange(cursor.current.position, cursor.current.position); }
    });
  };
  useEffect(() => {
    if (!loaded || !activePreviewPath) return;
    const file = files.find(item => item.path === activePreviewPath);
    if (!file) { onMarkersChange([]); return; }
    onMarkersChange(tasks.flatMap(task => task.references.filter(ref => ref.relative_path === file.relative_path && ref.timecode.trim()).map(ref => markerDetails(task,ref))));
  }, [tasks, files, loaded, activePreviewPath, onMarkersChange]);
  function matches(task:Task,ref?:MediaReference) {
    return !filter || (ref?.issue || task.issue || 'note')===filter;
  }
  const visibleTask=(task:Task)=>isDraft(task)||editingTask===task.id||matches(task)||task.references.some(ref=>ref.timecode&&matches(task,ref));
  const activeTasks = tasks.filter(task => !task.completed&&visibleTask(task));
  const completedTasks = tasks.filter(task => task.completed&&visibleTask(task));
  const activeCount = activeTasks.filter(task => !isDraft(task)).length;
  const openReferencePreview = (task: Task, reference: MediaReference, file: MediaFile) => {
    setSelectedTask(task.id);
    onPreviewChange({ readOnly:task.read_only, patch,taskId: task.id, referenceId: reference.id, path: file.path, name: file.name, kind: file.kind, timecode: reference.timecode,
      revealMarker: (taskId, referenceId) => {
        setSelectedTask(taskId);
        requestAnimationFrame(() => {
          const row = [...(panel.current?.querySelectorAll<HTMLElement>('[data-marker-id]') || [])].find(node => node.dataset.markerId === referenceId && node.dataset.markerTask === taskId);
          const completed = row?.closest('details');
          if (completed) completed.open = true;
          row?.scrollIntoView({block:'nearest'});
          row?.querySelector<HTMLButtonElement>('.cen-note-marker')?.focus({ preventScroll: true });
        });
      },
      markers: tasks.flatMap(item => item.references.filter(mark => mark.relative_path === reference.relative_path && mark.timecode.trim()).map(mark => markerDetails(item,mark))),
      addTimestamp: (value, end='', owner=task.id, issue) => {
        const marker: MediaReference = { issue, id:crypto.randomUUID(), name:file.name, relative_path:file.relative_path, timecode:value, end_timecode:end, text:'', completed:false };
        setTasks(current => normalizeTasks(current.map(item => !item.read_only && item.id === owner ? { ...item, completed:false, references: [...item.references, marker] } : item)));
        return markerDetails({...task,id:owner,completed:false},marker);
      },
      editTimestamp: (taskId, referenceId, value, end='') => {
        if (!value.trim()) patch(taskId,referenceId,null);
        else setTasks(current => current.map(item => !item.read_only && item.id === taskId ? { ...item, references: item.references.map(mark => mark.id === referenceId ? { ...mark, timecode: value, end_timecode: end } : mark) } : item));
      },
    });
  };
  const issues=tasks.filter(visibleTask).flatMap(task=>task.references.filter(ref=>ref.timecode&&matches(task,ref))
    .sort((a,b)=>(parseNoteTime(a.timecode)??0)-(parseNoteTime(b.timecode)??0)).flatMap(ref=>{
      const file=files.find(item=>item.relative_path===ref.relative_path);
      return file?[{task,ref,file}]:[];
    }));
  const outstanding=issues.filter(({task,ref})=>!task.completed&&!ref.completed);
  const selectedIssue=issues.find(({task,ref})=>task.id+':'+ref.id===activePreviewId);
  const currentIssue=selectedIssue?outstanding.indexOf(selectedIssue):-1;
  function navigateIssue(direction:number){
    const order=direction>0?issues:[...issues].reverse();
    const start=selectedIssue?order.indexOf(selectedIssue)+1:0;
    const next=[...order.slice(start),...order.slice(0,start)].find(({task,ref})=>!task.completed&&!ref.completed);
    if(!next)return;
    const {task,ref,file}=next;
    openReferencePreview(task,ref,file);
    const row=Array.from(panel.current?.querySelectorAll<HTMLElement>('[data-marker-id]')||[]).find(el=>el.dataset.markerId===ref.id&&el.dataset.markerTask===task.id);
    row?.scrollIntoView({block:'nearest'});
  }
  const renderProgress=(task:Task)=>{
    const markers=task.references.filter(ref=>ref.timecode&&matches(task,ref));
    if(markers.length<2)return null;
    const done=markers.filter(ref=>ref.completed).length;
    return <span className="issue-progress" title={done+' of '+markers.length+' markers complete'}>{done}/{markers.length}</span>;
  };
  const renderReferences = (task: Task) => task.references?.filter((reference, index, references) => references.findIndex(item => item.relative_path === reference.relative_path) === index).map(reference => {
    const file = files.find(item => item.relative_path === reference.relative_path);
    const selectedReference = task.references.find(item => `${task.id}:${item.id}` === activePreviewId);
    const mediaSelected = selectedReference?.relative_path === reference.relative_path;
    const Icon = file?.kind === 'audio' ? AudioLines : file?.kind === 'image' ? Image : file?.kind === 'video' ? Video : File;
    return <div className="cen-ref-wrap" key={reference.id}>
      <div className="cen-ref-chip">
        <button type="button" className="cen-ref-label" aria-label={reference.name} title={reference.relative_path} disabled={!file} aria-pressed={mediaSelected}           onPointerDown={event => { if (!file || event.button !== 0 || nativeBusy.current) return; draggedMedia.current = false; drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, path: file.path }; event.currentTarget.setPointerCapture(event.pointerId); }}
          onPointerMove={event => {
            const pending = drag.current;
            if (!pending || pending.pointerId !== event.pointerId || Math.hypot(event.clientX - pending.x, event.clientY - pending.y) < 6) return;
            draggedMedia.current = true;
            drag.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            nativeBusy.current = true;
            void startNativeFileDrag(clientPath, [pending.path]).catch(reason => setError(String(reason))).finally(() => { nativeBusy.current = false; });
          }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onDragStart={event => event.preventDefault()} onClick={() => {
          if (draggedMedia.current) { draggedMedia.current = false; return; }
          if (!file) return;
          const first=task.references.filter(ref=>ref.relative_path===reference.relative_path&&ref.timecode&&matches(task,ref))
            .sort((a,b)=>(parseNoteTime(a.timecode)??Infinity)-(parseNoteTime(b.timecode)??Infinity))[0];
          openReferencePreview(task, first??reference, file);
        }}>
          <Icon size={12}/><MediaName name={reference.name}/>
        </button>

      </div>
      {renderMarkers(task, reference.relative_path)}
    </div>;
  });
  const typeMenu=(event:React.MouseEvent,task:Task,ref?:MediaReference)=>{
    const target=event.target as HTMLElement;
    if(task.read_only||isDraft(task)||target.closest('textarea:not([readonly]),input'))return;
    event.preventDefault();
    event.stopPropagation();
    if(ref)onContextMenu(event,ref.timecode,markerMenu(ref,task.issue,issue=>patch(task.id,ref.id,{issue}),()=>patch(task.id,ref.id,null)));
    else onContextMenu(event,'Note type',issueMenu(task.issue,issue=>updateTask(task.id,{issue})));
  };
  const renderMarkers = (task: Task, path: string) => {
    const markers = task.references.filter(reference => reference.relative_path===path && reference.timecode.trim()&&matches(task,reference));
    if (!markers.length) return null;
    return <div className="cen-note-markers" aria-label="Timestamps">{markers.sort((a,b) => (parseNoteTime(a.timecode)??Infinity)-(parseNoteTime(b.timecode)??Infinity)).map(reference => {
      const file = files.find(item => item.relative_path === reference.relative_path);
      const attached=reference.replacement?files.find(item=>item.relative_path===reference.replacement):undefined;
      const selected=activePreviewId===task.id+':'+reference.id;
      const caption=markerCaption(task.text,reference.text);
      return <div className={`cen-marker-row issue-row ${reference.completed?"done":""} ${activePreviewId === `${task.id}:${reference.id}` ? 'selected' : ''} ${playbackActiveIds.includes(`${task.id}:${reference.id}`)?'playback-active':''}`} aria-current={playbackActiveIds.includes(`${task.id}:${reference.id}`)?'time':undefined} onContextMenu={event=>typeMenu(event,task,reference)} onClick={event=>{
          event.stopPropagation();
          if(file&&!(event.target as HTMLElement).closest('button,input,[role="textbox"]'))openReferencePreview(task,reference,file);
        }} data-marker-id={reference.id} data-marker-task={task.id} key={reference.id}>
        <button type="button" role="checkbox" className="issue-check" aria-checked={task.completed||!!reference.completed}
          aria-label={(task.completed||reference.completed?'Reopen ':'Complete ')+reference.timecode}
          title={task.completed||reference.completed?'Reopen instruction':'Complete instruction'}
          onClick={()=>setTasks(current=>normalizeTasks(current.map(item=>item.id===task.id
            ? patchMarker(item,reference.id,{completed:!(task.completed||reference.completed)}) : item)))}>
          <Check size={10} strokeWidth={3}/>
        </button>
        <button type="button" className="cen-note-marker" onKeyDown={event=>{
          if(!task.read_only&&event.key==='Delete'){event.preventDefault();event.stopPropagation();patch(task.id,reference.id,null);}
        }} aria-pressed={activePreviewId === `${task.id}:${reference.id}`} disabled={!file} title={`Open ${reference.name} at ${reference.timecode}`} onClick={() => { if (file) openReferencePreview(task, reference, file); }}>{!!reference.drawings?.length&&<PenLine aria-label="Annotation" size={11}/>}<span>{formatNoteTime(parseNoteTime(reference.timecode)??0).replace(/^00:/,'')}{reference.end_timecode&&<><br/><span className="cen-range-end">&ndash; {formatNoteTime(parseNoteTime(reference.end_timecode)??0).replace(/^00:/,'')}</span></>}</span></button>
        {selected&&!task.read_only?<textarea rows={1} className="cen-marker-caption" aria-label="Marker instruction"
          placeholder="Add instruction…" value={editingInstruction===reference.id?reference.text||'':caption}
          onBlur={()=>setEditingInstruction(null)} onClick={event=>event.stopPropagation()}
          onChange={event=>{setEditingInstruction(reference.id);patch(task.id,reference.id,{text:event.target.value});}}
          onKeyDown={event=>{
            event.stopPropagation();
            if(event.key==='Escape'||(event.key==='Enter'&&!event.shiftKey)){event.preventDefault();event.currentTarget.blur();}
          }}/>:caption&&<span className="cen-marker-caption">{caption}</span>}
        <IssueLabel type={reference.issue!==task.issue?reference.issue:undefined}/>
        {selected&&!task.read_only&&<MarkerInspector marker={reference} parent={task.issue} files={files}
          playback={playback} seek={seek} patch={changes=>patch(task.id,reference.id,changes)}/>}
        {reference.replacement&&<button type="button" className="issue-file" title={attached?attached.relative_path+' \u2013 Preview or drag replacement media':'Replacement media unavailable'} disabled={!attached}
          onPointerDown={event=>{if(attached&&event.button===0){draggedMedia.current=false;drag.current={pointerId:event.pointerId,x:event.clientX,y:event.clientY,path:attached.path};event.currentTarget.setPointerCapture(event.pointerId);}}}
          onPointerMove={event=>{
            const pending=drag.current;
            if(!pending||pending.pointerId!==event.pointerId||Math.hypot(event.clientX-pending.x,event.clientY-pending.y)<6)return;
            drag.current=null;draggedMedia.current=true;event.currentTarget.releasePointerCapture(event.pointerId);
            void startNativeFileDrag(clientPath,[pending.path]).catch(reason=>setError(String(reason)));
          }} onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}
          onClick={()=>{if(!draggedMedia.current&&attached){
            panel.current?.closest('.cf-body')?.querySelectorAll<HTMLMediaElement>('.cf-note-preview video,.cf-note-preview audio').forEach(media=>media.pause());
            setReplacement(attached);
          }}}><Paperclip size={11}/><MediaName name={attached?.name||'Missing replacement'}/></button>}

      </div>;
    })}</div>;
  };

  return <section ref={panel} className="cen-panel" aria-label="Client notes">
    {identity && <ClientPeople onIdentitySaved={onIdentitySaved} clientPath={clientPath} identity={identity}/>}
    {replacement&&<dialog className="issue-preview" ref={node=>{if(node&&!node.open)node.showModal();}} onClose={()=>setReplacement(null)}>
      <header>{replacement.name}<button type="button" onClick={()=>setReplacement(null)}>Close</button></header>
      <SourceMediaPreview path={replacement.path} showHeading={false}/>
    </dialog>}
    <header className="cen-heading">
      <div className="cen-title"><NotebookPen size={14}/><strong>Notes</strong><span className="cen-count">{activeCount}</span></div>
      {outstanding.length>1&&<div className="issue-navigation">
        <button type="button" title="Previous timestamp" aria-label="Previous timestamp" onClick={()=>navigateIssue(-1)}><ChevronLeft size={13}/></button>
        <span>{currentIssue<0?String(outstanding.length):(currentIssue+1)+' of '+outstanding.length}</span>
        <button type="button" title="Next timestamp" aria-label="Next timestamp" onClick={()=>navigateIssue(1)}><ChevronRight size={13}/></button>
      </div>}
      <div className="cen-heading-actions">
        {(filter||tasks.some(task=>task.issue&&task.issue!=='note'||task.references.some(ref=>ref.issue&&ref.issue!=='note')))&&<div className={'issue-filter'+(filter?' filtered':'')}>
          <label title="Filter notes">
            <ListFilter size={14}/>{filter&&issueName(filter)}
            <select aria-label="Filter notes" value={filter} onChange={event=>{
              setFilter(event.target.value as Task['issue']);
            }}>
              <option value="">All types</option>
              <IssueOptions/>
            </select>
          </label>
          {filter&&<button type="button" title="Clear filter" aria-label="Clear filter" onClick={()=>setFilter('')}><X size={12}/></button>}
        </div>}
        <span className={`cen-save-status ${status}`} role="status">{!loaded ? status === 'error' ? 'Unavailable' : <LoaderCircle size={12} className="cf-spin"/> : status === 'saving' ? 'Saving…' : status === 'error' ? 'Not synced' : 'Synced'}</span>
        <button type="button" className="cen-refresh" title="Refresh notes" aria-label="Refresh notes" onClick={() => void sync.current?.refresh(true)}><RefreshCw size={12}/></button>
      </div>
    </header>
    {<>
      <div className="cen-task-list">
        {filter&&!activeCount&&<div className="cen-no-match" role="status">No open notes for {issueName(filter)}</div>}
        {activeTasks.map(task => <div data-locked={task.read_only||undefined} title={task.read_only?`Only ${task.owner} can edit the content. Anyone can change completion.`:undefined} onContextMenu={event=>typeMenu(event,task)} data-note-id={task.id} data-note-draft={isDraft(task)} className={`cen-task-row ${reordering===task.id?'reordering':''} ${selectedTask===task.id?'selected':''} ${completing.has(task.id)?'completing':''} ${dropTarget?.id===task.id ? dropTarget.before ? 'drop-before' : 'drop-after' : ''}`} key={task.id} onClick={event=>{if((event.target as Element).closest('button,input,[role="textbox"]'))return;setSelectedTask(task.id);if(!activePreviewId?.startsWith(task.id+':'))event.currentTarget.querySelector<HTMLButtonElement>('.cen-ref-label:not(:disabled)')?.click();}}>
          <button type="button" className="cen-reorder" disabled={task.read_only||isDraft(task)} title="Drag to reorder; use arrow keys to move" aria-label={`Reorder note: ${task.text}`} onPointerDown={event => {
            if (event.button !== 0 || isDraft(task)) return;
            event.preventDefault(); event.stopPropagation();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            noteDrag.current = { id: task.id, pointerId: event.pointerId, startY: event.clientY, target: null };
          }} onPointerMove={event => {
            const pending = noteDrag.current;
            if (!pending || pending.pointerId !== event.pointerId || Math.abs(event.clientY - pending.startY) < 4) return;
            setReordering(pending.id);
            const list = event.currentTarget.closest('.cen-task-list');
            if (!list) return;
            const bounds = list.getBoundingClientRect();
            if (event.clientY < bounds.top + 25) list.scrollTop -= 10;
            if (event.clientY > bounds.bottom - 25) list.scrollTop += 10;
            const rows = [...list.querySelectorAll<HTMLElement>('[data-note-id]')].filter(row => row.dataset.noteDraft !== 'true' && row.dataset.noteId !== pending.id);
            const target = rows.find(row => event.clientY < row.getBoundingClientRect().bottom) || rows[rows.length - 1];
            if (!target) return;
            const rect = target.getBoundingClientRect();
            pending.target = { id: target.dataset.noteId!, before: event.clientY < rect.top + rect.height / 2 };
            setDropTarget(pending.target);
          }} onPointerUp={event => {
            const pending = noteDrag.current;
            if (!pending || pending.pointerId !== event.pointerId) return;
            const target = pending.target;
            if (target) setTasks(current => {
              const moving = current.find(item => item.id === pending.id);
              if (!moving || moving.completed || isDraft(moving)) return current;
              const next = current.filter(item => item.id !== pending.id);
              const index = next.findIndex(item => item.id === target.id && !item.completed && !isDraft(item));
              if (index < 0) return current;
              next.splice(index + (target.before ? 0 : 1), 0, moving);
              return normalizeTasks(next);
            });
            noteDrag.current = null; setReordering(null); setDropTarget(null);
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }} onPointerCancel={() => { noteDrag.current = null; setReordering(null); setDropTarget(null); }} onLostPointerCapture={() => { noteDrag.current = null; setReordering(null); setDropTarget(null); }} onKeyDown={event=>{if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();const index=activeTasks.findIndex(item=>item.id===task.id);const target=activeTasks[index+(event.key==='ArrowUp'?-1:1)];if(target)moveTask(task.id,target.id);}}}><GripVertical size={13}/></button>
          <button type="button" className="cen-task-toggle" role="checkbox" aria-checked={completing.has(task.id)|| (task.references.some(r=>r.timecode&&r.completed)?'mixed':false)} aria-label={isDraft(task) ? 'New note checkbox' : `Mark complete: ${task.text}`} disabled={isDraft(task)} onClick={() => completeTask(task.id)}>{completing.has(task.id)?<Check size={12}/>:task.references.some(r=>r.timecode&&r.completed)?<span aria-hidden="true">&minus;</span>:null}</button>
          <div className="cen-task-input-wrap"><div className="cen-task-main">
            {task.read_only&&<LockKeyhole size={11} aria-label={`Only ${task.owner} can edit the content. Anyone can change completion.`}/>}<IssueLabel type={task.issue}/>
            <textarea rows={1} ref={node => { if (node) inputRefs.current.set(task.id, node); else inputRefs.current.delete(task.id); }} value={task.text} style={{ width: `${Math.max(task.text ? 6 : 15, Math.min(90, Math.max(...task.text.split('\n').map(line => line.length)) + 2))}ch` }} onMouseDown={event => { if(event.currentTarget.readOnly || !task.text) { if(event.detail > 1) event.preventDefault(); } }} readOnly={task.read_only||(!isDraft(task)&&editingTask!==task.id)} onDoubleClick={event=>{if(task.read_only)return;if(isDraft(task)&&!task.text){event.preventDefault();return;}if(editingTask!==task.id){event.preventDefault();setEditingTask(task.id);requestAnimationFrame(()=>{const field=inputRefs.current.get(task.id);field?.focus();field?.setSelectionRange(field.value.length,field.value.length);});}}} onFocus={()=>{if(isDraft(task))setEditingTask(task.id);}} onBlur={()=>setEditingTask(current=>current===task.id?null:current)} aria-label={isDraft(task) ? 'New editing note' : 'Editing task'} placeholder={isDraft(task) ? "Add a note..." : "Untitled note"} onChange={event => {
              event.currentTarget.style.height = 'auto'; event.currentTarget.style.height = `${event.currentTarget.scrollHeight}px`;
              const value = event.target.value, position = event.target.selectionStart ?? value.length;
              updateTask(task.id, { text: value });
              const before = value.slice(0, position), at = before.lastIndexOf('@');
              if (at >= 0 && !/[\s\n]/.test(before.slice(at + 1)) && (at === 0 || /[\s([{]/.test(before[at - 1]))) {
                placePicker(event.currentTarget);
                setMention({ taskId: task.id, start: at, query: before.slice(at + 1) }); setMentionFile(null); setCategory('all'); setActive(0);
              } else if (mention?.taskId === task.id) closePicker();
            }} onKeyDown={event => {
              if(event.currentTarget.readOnly)return;
              if (event.key === 'Enter' && mention?.taskId === task.id) {
                event.preventDefault();
                if (!mentionFile && results.length) selectMedia(results[active]);
                return;
              }
              if (mention?.taskId === task.id && !mentionFile && results.length && event.key === 'ArrowDown') { event.preventDefault(); setActive(value => (value + 1) % results.length); }
              else if (mention?.taskId === task.id && !mentionFile && results.length && event.key === 'ArrowUp') { event.preventDefault(); setActive(value => (value + results.length - 1) % results.length); }
              else if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); addAfter(); }
              else if (event.key === 'Backspace' && !task.text && !isDraft(task) && event.currentTarget.selectionStart === 0) { event.preventDefault(); removeTask(task.id); }
            }} />
            {Boolean(task.references?.length) && <div className="cen-ref-list">{renderReferences(task)}</div>}
            {renderProgress(task)}
          </div>
          </div>
          <button type="button" className="cen-attach" disabled={task.read_only} title="Attach media" aria-label="Attach media" onClick={()=>{const field=inputRefs.current.get(task.id);if(field){field.focus();field.setSelectionRange(task.text.length,task.text.length);placePicker(field);setMention({taskId:task.id,start:task.text.length,query:''});setCategory('all');setActive(0);}}}>@</button><button type="button" className={`cen-task-remove ${isDraft(task)?'empty':''}`} aria-label={`Remove task: ${task.text || 'empty task'}`} disabled={task.read_only||isDraft(task)} onClick={() => removeTask(task.id)}><Trash2 size={13}/></button>
        </div>)}
      </div>
      {completedTasks.length > 0 && <details className="cen-completed" aria-label="Completed editing tasks">
        <summary><ChevronRight size={12}/><span>Completed</span><small>{completedTasks.length}</small></summary>
        {completedTasks.map(task => <div data-locked={task.read_only||undefined} title={task.read_only?`Only ${task.owner} can edit the content. Anyone can change completion.`:undefined} onContextMenu={event=>typeMenu(event,task)} className={`cen-task-row completed ${selectedTask===task.id?'selected':''}`} key={task.id} onClick={()=>setSelectedTask(task.id)}>
          <span className="cen-reorder-space" aria-hidden="true"/><button type="button" className="cen-task-toggle checked" role="checkbox" aria-checked={true} aria-label={`Mark incomplete: ${task.text}`} onClick={() => finish(task.id,false)}><Check size={12}/></button>
          <div className="cen-task-input-wrap"><div className="cen-task-main">
            {task.read_only&&<LockKeyhole size={11} aria-label={`Only ${task.owner} can edit the content. Anyone can change completion.`}/>}<IssueLabel type={task.issue}/><textarea rows={1} ref={node => { if (node) inputRefs.current.set(task.id, node); else inputRefs.current.delete(task.id); }} value={task.text} style={{ width: `${Math.max(task.text ? 6 : 15, Math.min(90, Math.max(...task.text.split('\n').map(line => line.length)) + 2))}ch` }} onMouseDown={event => { if(event.currentTarget.readOnly || !task.text) { if(event.detail > 1) event.preventDefault(); } }} readOnly={task.read_only||editingTask!==task.id} onDoubleClick={event=>{if(task.read_only)return;if(editingTask!==task.id){event.preventDefault();setEditingTask(task.id);requestAnimationFrame(()=>{const field=inputRefs.current.get(task.id);field?.focus();field?.setSelectionRange(field.value.length,field.value.length);});}}} onBlur={()=>setEditingTask(null)} aria-label="Completed editing task" onChange={event => updateTask(task.id, { text: event.target.value })} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addAfter(); } }}/>{Boolean(task.references?.length) && <div className="cen-ref-list">{renderReferences(task)}</div>}</div></div>
          <button type="button" className="cen-task-remove" disabled={task.read_only} aria-label={`Remove task: ${task.text}`} onClick={() => removeTask(task.id)}><Trash2 size={13}/></button>
        </div>)}
      </details>}

    </>}
    {mention && <div className="cen-mentions" ref={picker} onWheel={event => event.stopPropagation()} style={pickerPosition ? { left: pickerPosition.left, top: pickerPosition.top } : undefined}>
      {!mentionFile ? <>
        <nav className="cf-sections cen-mention-tabs" aria-label="Media type">{categories.map(({ id, name }) => <button type="button" key={id} aria-pressed={category === id} onClick={() => { setCategory(id); setActive(0); }}>{name}</button>)}</nav>
        <div role="listbox" aria-label="Media files" className="cen-mention-results">{results.length ? results.map((file, index) => {
          const Icon = file.kind === 'audio' ? AudioLines : file.kind === 'image' ? Image : Video;
          return <button type="button" role="option" aria-selected={index === active} key={file.relative_path} onMouseDown={event => event.preventDefault()} onClick={() => selectMedia(file)}><Icon size={13}/><strong>{file.name}</strong><small>{file.relative_path}</small></button>;
        }) : <p>No matching media files</p>}</div>
      </> : <div className="cen-mention-timecode">
        <button type="button" className="cen-mention-back" onClick={() => { setMentionFile(null); requestAnimationFrame(() => inputRefs.current.get(mention.taskId)?.focus()); }}>Back to media</button>
        <strong title={mentionFile.relative_path}>@{mentionFile.name}</strong><small>{mentionFile.relative_path}</small>
        <footer><button type="button" className="cen-mention-cancel" onClick={closePicker}>Cancel</button><button type="button" onClick={() => insertReference()}>Insert reference</button></footer>
      </div>}
    </div>}
    {error && <p className="cen-error" role="alert" title={error}>Notes couldn’t sync. Check the shared folder connection. Retrying automatically.</p>}
  </section>;
}
