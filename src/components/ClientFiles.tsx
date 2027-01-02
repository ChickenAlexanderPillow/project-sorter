import type { ClientIdentity } from './clientIdentity';
import { Fragment, useId, useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ArrowUpRight, NotebookPen, ChartNoAxesGantt, Files, CircleAlert, FileVideo, FolderOpen, Headphones, Image, LoaderCircle, Package, RefreshCw, Search, SquarePen, X, PanelsTopLeft } from 'lucide-react';
import { applyPairedSelection, selectFilePaths } from './fileSelection';
import { startNativeFileDrag } from './nativeFileDrag';
import { AudioCompare } from './AudioCompare';
import { Reveal } from './AudioTools';
import { useAudioWorkspace } from './AudioWorkspace';
import { microphone, synced } from './audioSelection';
import { MoveClientMedia } from './MoveClientMedia';
import { mediaPathKey } from './filedAsset';
import { mediaRoleIcon } from './MediaTypes';
import { SourceMediaPreview } from './SourceMediaPreview';
import { previewPreparation } from './previewPreparation';
import { videoPosters } from './videoPosters';
import { useVisibleVideoPaths } from './useVisibleVideoPaths';
import { ProjectPicker } from './ProjectPicker';
import { RetainedView } from './RetainedView';
import { PremiereProjectHealth } from './PremiereProjectHealth';
import { CameraSyncBanner, CameraSyncButton, type SyncBrowseState } from './CameraSync';
import { fileAlreadySynced, sameMediaPath } from './syncSelection';
import { SyncMediaDigest } from './SyncMediaDigest.tsx';
import { ClipWaveform } from './ClipWaveform';
import { matchedLocalRange, rangeFractions, type SyncSpan } from './syncMatchRegions';
import { contentLabel, durationNsFromMetadata } from './syncMediaDigest';
import { jobForClient, loadClientSyncTimeline, startCameraSync, useCameraSyncJobs } from './cameraSyncQueue';
import type { CameraSyncJob, CameraSyncReport } from './cameraSyncTypes';
import { syncedPreviewMedia } from './syncedPreview';
import { activeNoteRangeIds, scrubMarker } from './activeNoteRanges';
import { formatNoteTime as timestamp, parseNoteTime as timestampSeconds } from './noteTiming';
import { markerMenu } from './NoteIssues';
import { ClientEditNotes, type ClientNotePreview, type ClientNoteMarker } from './ClientEditNotes';

import { clientRecordingFiles, clientOverlapGroups, clientAllMediaGroups, clientAssetCategory, clientFileTooltip, videoCounterpartPairs, type ClientAsset as Asset, type ClientRecordingAsset } from './clientFileGroups';
import { RecordingTimeline, RecordingPill, type RecordingPlacement } from './RecordingTimeline';
import type { RecordingMetadata } from './recordingGroups';
import { gangPreviewFiles } from './gangPreview';
import { GangVideoPreview } from './GangVideoPreview';
type Folder={label:string;path:string;available:boolean};
type Listing={files:Asset[];folders:Folder[];truncated:boolean};
// Reuse recent video rows while reopening a client. Always re-read the folder
// and keep the cached rows non-interactive until that read completes.
const recentVideos = new Map<string, { listing: Listing; time: number }>();
const SECTIONS=[{id:'video',name:'Video',Icon:FileVideo},{id:'audio',name:'Audio',Icon:Headphones},{id:'stills',name:'Stills',Icon:Image},{id:'stock',name:'Stock',Icon:Package},{id:'all',name:'All',Icon:Files}] as const;
export type FileContextMenu=(event:MouseEvent,title:string,items:{icon?:import('lucide-react').LucideIcon;label:string;action:()=>void;disabled?:boolean;separatorBefore?:boolean}[])=>void;
type Section=typeof SECTIONS[number]['id'];
const bytes=(size:number)=>size>=1024**3?`${(size/1024**3).toFixed(1)} GB`:size>=1024**2?`${(size/1024**2).toFixed(1)} MB`:`${Math.max(1,Math.round(size/1024))} KB`;
const PROJECT_ACTIONS:Record<string,string>={prproj:'Open in Premiere',aep:'Open in After Effects',aepx:'Open in After Effects',sesx:'Open in Audition',blend:'Open in Blender',drp:'Open in Resolve',otio:'Open timeline'};
const projectAction=(name:string)=>PROJECT_ACTIONS[name.split('.').pop()?.toLowerCase()||'']||'Open project';
const PROJECT_APPS:Record<string,string>={prproj:'Premiere Pro',aep:'After Effects',aepx:'After Effects',sesx:'Audition',blend:'Blender',drp:'DaVinci Resolve',otio:'OpenTimelineIO'};
const projectApp=(name:string)=>PROJECT_APPS[name.split('.').pop()?.toLowerCase()||'']||'Editing project';


type EditingProps = {
  projectRoot: string;
  clientPath: string;
  active: boolean;
  projectTemplates?: Record<string,string>;
  identity?: ClientIdentity | null;
  onIdentitySaved: (path:string,identity:ClientIdentity)=>void;
  onContextMenu: FileContextMenu;
  gangPreviewEnabled?: boolean;
};

export function ClientFiles(props: EditingProps) {
  const { clientPath, projectRoot, projectTemplates, active, onContextMenu } = props;
  const id = useId();
  const key = 'pepper.editing.view:' + mediaPathKey(clientPath);
  const [view, setView] = useState(() => {
    try { return localStorage.getItem(key) === 'notes' ? 'notes' : 'media'; }
    catch { return 'media'; }
  });
  const [healthPath, setHealthPath] = useState<string | null>(null);
  const [syncSelecting, setSyncSelecting] = useState(false);
  const [pendingAnchor, setPendingAnchor] = useState<Asset | null>(null);
  const [alreadySyncedFile, setAlreadySyncedFile] = useState<Asset | null>(null);
  const [syncMatchingHold, setSyncMatchingHold] = useState(false);
  const [syncBrowse, setSyncBrowse] = useState<SyncBrowseState | null>(null);
  const [overlap, setOverlap] = useState(false);
  const syncJobs = useCameraSyncJobs();
  const sessionJob = jobForClient(clientPath, syncJobs.jobs);
  const [diskSync, setDiskSync] = useState<CameraSyncReport | null>(null);
  useEffect(() => {
    let active = true;
    void loadClientSyncTimeline(projectRoot, clientPath).then(report => {
      if (active) setDiskSync(report);
    }).catch(() => {
      if (active) setDiskSync(null);
    });
    return () => { active = false; };
  }, [projectRoot, clientPath, sessionJob?.id, sessionJob?.state]);
  const syncJob = sessionJob?.state === 'running' || sessionJob?.state === 'failed' || (sessionJob?.state === 'complete' && sessionJob.report)
    ? sessionJob
    : diskSync
      ? { id: sessionJob?.id || 'timeline', projectRoot, clientPath, anchorPath: diskSync.anchor_path || sessionJob?.anchorPath || '', state: 'complete' as const, report: diskSync }
      : sessionJob;
  useEffect(() => {
    if (syncJob?.state === 'complete' || syncJob?.state === 'running') setOverlap(true);
    if (syncJob?.state !== 'running') setSyncMatchingHold(false);
  }, [syncJob?.id, syncJob?.state]);
  const [revision, setRevision] = useState(0);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const refresh = (event: Event) => {
      if (mediaPathKey((event as CustomEvent<string>).detail) !== mediaPathKey(clientPath)) return;
      setRevision(value => value + 1);
    };
    window.addEventListener('pepper-camera-sync', refresh);
    return () => window.removeEventListener('pepper-camera-sync', refresh);
  }, [clientPath]);
  function select(next: string) {
    setHealthPath(null);
    setView(next);
    try { localStorage.setItem(key, next); } catch { /* Session-only selection. */ }
  }
  function refreshProjects() { setRevision(value => value + 1); }
  async function createProject() {
    if (!projectTemplates || creating) return;
    setCreating(true);
    setError('');
    try {
      await invoke<string>('create_client_edit_project', { projectRoot, clientPath, resourceMappings: projectTemplates });
      refreshProjects();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setCreating(false);
    }
  }
  return <section className="editing-workspace" aria-label="Editing" onKeyDown={event=>{
    if (event.key !== 'Escape') return;
    if (!syncSelecting && !pendingAnchor && !alreadySyncedFile) return;
    event.preventDefault();
    setSyncSelecting(false);
    setPendingAnchor(null);
    setAlreadySyncedFile(null);
    if (syncJob?.state !== 'complete' && syncJob?.state !== 'running') setOverlap(false);
  }}>
    <header className="editing-header">
      <nav className="cw-tabs cw-child-tabs" role="tablist" aria-label="Editing views">
        <button type="button" role="tab" id={id+'-notes'} aria-selected={view==='notes'} aria-controls={id+'-notes-panel'} onClick={()=>select('notes')}><NotebookPen size={14}/>People &amp; Notes</button>
        <button type="button" role="tab" id={id+'-media'} aria-selected={view==='media'} aria-controls={id+'-media-panel'} onClick={()=>select('media')}><Files size={14}/>Media</button>
      </nav>
      <div className="editing-project-actions">
        {creating ? <span className="editing-creating" role="status"><LoaderCircle size={14} className="cf-spin"/>Creating project</span> :
          <ProjectPicker active={active} projectRoot={projectRoot} clientPath={clientPath} revision={revision} onHealth={path=>{setSyncSelecting(false);setPendingAnchor(null);setHealthPath(path);}} onContextMenu={onContextMenu} onCreate={projectTemplates ? createProject : undefined}/>}
        <CameraSyncButton active={syncSelecting || overlap || syncJob?.state==='running'} onClick={()=>{
          setHealthPath(null);
          setView('media');
          if (syncSelecting || alreadySyncedFile) {
            setSyncSelecting(false);
            setPendingAnchor(null);
            setAlreadySyncedFile(null);
            setOverlap(false);
            return;
          }
          setSyncSelecting(true);
          setPendingAnchor(null);
          setAlreadySyncedFile(null);
          setOverlap(true);
        }}/>
      </div>
    </header>
    {error && <div className="cf-error" role="alert">{error}<button aria-label="Dismiss" onClick={()=>setError('')}><X size={14}/></button></div>}
    {healthPath && <div className="editing-health">
      <PremiereProjectHealth key={healthPath} projectRoot={projectRoot} clientPath={clientPath} projectPath={healthPath} onClose={()=>setHealthPath(null)}/>
    </div>}
    <CameraSyncBanner
      selecting={syncSelecting && !pendingAnchor && !alreadySyncedFile}
      confirming={!!pendingAnchor}
      alreadySynced={!!alreadySyncedFile}
      matching={syncMatchingHold && syncJob?.state==='running'}
      error={syncJob?.state==='failed' && !syncSelecting && !alreadySyncedFile ? (syncJob.error || 'Camera sync could not finish.') : ''}
      browse={syncSelecting ? syncBrowse : null}
      onConfirm={()=>{
        if (!pendingAnchor) return;
        startCameraSync(projectRoot, clientPath, pendingAnchor.path);
        setSyncSelecting(false);
        setPendingAnchor(null);
        setAlreadySyncedFile(null);
        setSyncMatchingHold(true);
        setOverlap(true);
      }}
      onViewSync={()=>{
        setSyncSelecting(false);
        setPendingAnchor(null);
        setAlreadySyncedFile(null);
        setOverlap(true);
      }}
      onResync={()=>{
        const path = alreadySyncedFile?.path || syncJob?.anchorPath;
        if (!path) return;
        startCameraSync(projectRoot, clientPath, path);
        setSyncSelecting(false);
        setPendingAnchor(null);
        setAlreadySyncedFile(null);
        setSyncMatchingHold(true);
        setOverlap(true);
      }}
      onCancel={()=>{
        setSyncSelecting(false);
        setPendingAnchor(null);
        setAlreadySyncedFile(null);
        if (syncJob?.state !== 'complete' && syncJob?.state !== 'running') setOverlap(false);
      }}
    />
    <RetainedView active={!healthPath&&view==='media'} id={id+'-media-panel'} labelledBy={id+'-media'}>
      <ClientMedia {...props} onHealth={path=>{setSyncSelecting(false);setPendingAnchor(null);setAlreadySyncedFile(null);setHealthPath(path);}} refreshProjects={refreshProjects} syncSelecting={syncSelecting} pendingAnchorPath={pendingAnchor?.path||alreadySyncedFile?.path||null} syncJob={syncJob} overlap={overlap} onOverlapChange={next=>{
        setOverlap(next);
        if (next) {
          setView('media');
          if (syncJob?.state !== 'complete' && syncJob?.state !== 'running') setSyncSelecting(true);
        } else {
          setSyncSelecting(false);
          setPendingAnchor(null);
          setAlreadySyncedFile(null);
        }
      }} onSyncBrowse={setSyncBrowse} onPickSyncFile={file=>{
        if (syncJob?.state==='running') return;
        if (syncSelecting) {
          if (fileAlreadySynced(file.path, syncJob)) {
            setAlreadySyncedFile(file);
            setPendingAnchor(null);
            return;
          }
          setAlreadySyncedFile(null);
          setPendingAnchor(file);
          return;
        }
        if (syncJob?.state==='complete') {
          if (sameMediaPath(file.path, syncJob.anchorPath)) {
            setAlreadySyncedFile(file);
            return;
          }
          startCameraSync(projectRoot, clientPath, file.path);
          setSyncSelecting(false);
          setPendingAnchor(null);
          setAlreadySyncedFile(null);
          setOverlap(true);
          return;
        }
        if (syncJob?.state==='failed') {
          startCameraSync(projectRoot, clientPath, file.path);
          setSyncSelecting(false);
          setPendingAnchor(null);
          setAlreadySyncedFile(null);
          setOverlap(true);
          return;
        }
        setPendingAnchor(file);
      }}/>
    </RetainedView>
    <RetainedView active={!healthPath&&view==='notes'} id={id+'-notes-panel'} labelledBy={id+'-notes'}>
      <EditingNotes {...props}/>
    </RetainedView>
  </section>;
}

function EditingNotes({clientPath,identity,onIdentitySaved,onContextMenu}:EditingProps) {
  const [notePreview,setNotePreview]=useState<ClientNotePreview|null>(null);
  const [previewExpanded,setPreviewExpanded]=useState(false);
  useEffect(()=>{if(!notePreview)setPreviewExpanded(false);},[notePreview]);
  const [playback,setPlayback]=useState({currentTime:0,duration:0});
  const [contextKey,setContextKey]=useState<string|null>(null);
  const [markerFocusRequest,setMarkerFocusRequest]=useState(0);
  const [previewSeek,setPreviewSeek]=useState<number|undefined>(undefined);
  const previewPane=useRef<HTMLElement>(null);
  const autoSeekKey=useRef<string|null>(null);
  useEffect(()=>{setNotePreview(null);},[clientPath]);
  const activePreviewKey=notePreview?`${notePreview.taskId}:${notePreview.referenceId}:${notePreview.path}`:null;
  useEffect(()=>{setPlayback({currentTime:0,duration:0});setPreviewSeek(undefined);autoSeekKey.current=null;},[notePreview?.path]);
  const reportPreviewTime=useCallback((currentTime:number,duration:number)=>{
    setPlayback({currentTime,duration});
    if(!notePreview||!notePreview.referenceId||duration<=0||autoSeekKey.current===activePreviewKey)return;
    autoSeekKey.current=activePreviewKey;
    const selectedTime=timestampSeconds(notePreview.timecode);
    const first=selectedTime!==null&&selectedTime<=duration?selectedTime:notePreview.markers.filter(marker=>marker.taskId===notePreview.taskId).map(marker=>timestampSeconds(marker.timecode)).filter((value):value is number=>value!==null&&value<=duration).sort((a,b)=>a-b)[0];
    if(first!==undefined){setPreviewSeek(first);setPlayback({currentTime:first,duration});}
  },[activePreviewKey,notePreview]);
  const syncNoteMarkers=useCallback((markers:ClientNoteMarker[])=>setNotePreview(current=>current?{...current,markers}:null),[]);
  const selectNotePreview=(preview:ClientNotePreview|null)=>{setContextKey(preview?.timecode?preview.taskId+':'+preview.referenceId:null);
    if(preview?.timecode)setMarkerFocusRequest(value=>value+1);setNotePreview(preview);if(preview?.path!==notePreview?.path){setPlayback({currentTime:0,duration:0});setPreviewSeek(undefined);}else if(preview){const seconds=timestampSeconds(preview.timecode);if(seconds!==null){setPreviewSeek(seconds);setPlayback(current=>({...current,currentTime:seconds}));}}};
  const noteMarkers=notePreview?notePreview.markers.map(marker=>({ ...marker, timecode:timestamp(timestampSeconds(marker.timecode)??0),end_timecode:marker.end_timecode?timestamp(timestampSeconds(marker.end_timecode)??0):'',seconds:timestampSeconds(marker.timecode) })).filter((marker):marker is typeof marker & {seconds:number}=>marker.seconds!==null&&(!playback.duration||marker.seconds<=playback.duration)).sort((a,b)=>a.seconds-b.seconds):[];
  const previewTimelineMarkers=noteMarkers.map(marker=>({
    ...marker, activeNote:marker.taskId===notePreview?.taskId, contextRequest:contextKey===marker.taskId+':'+marker.referenceId?markerFocusRequest:undefined,
    onContextMenu:marker.readOnly?undefined:(event:MouseEvent)=>{
      event.preventDefault();
      event.stopPropagation();
      onContextMenu(event,marker.timecode,markerMenu(marker,marker.parent,
        issue=>notePreview?.patch(marker.taskId,marker.referenceId,{issue}),
        ()=>notePreview?.editTimestamp(marker.taskId,marker.referenceId,'')));
    },
    onPatch:marker.readOnly?undefined:(changes:Partial<import('./clientNotesSync').NoteReference>)=>notePreview?.patch(marker.taskId,marker.referenceId,changes),
    seconds:marker.seconds,endSeconds:marker.end_timecode?timestampSeconds(marker.end_timecode)??undefined:undefined,endTimecode:marker.end_timecode,timecode:marker.timecode,text:marker.text,key:`${marker.taskId}:${marker.referenceId}`,selected:notePreview?.taskId===marker.taskId&&notePreview?.referenceId===marker.referenceId,onEdit:marker.readOnly?undefined:(value:string,end='')=>{notePreview?.editTimestamp(marker.taskId,marker.referenceId,value,end);setNotePreview(current=>current?{...current,markers:value?current.markers.map(item=>item.taskId===marker.taskId&&item.referenceId===marker.referenceId?{...item,timecode:value,end_timecode:end}:item):current.markers.filter(item=>item.taskId!==marker.taskId||item.referenceId!==marker.referenceId)}:null);},onSelect:(seconds=marker.seconds)=>{setContextKey(null);autoSeekKey.current=`${marker.taskId}:${marker.referenceId}:${notePreview?.path}`;notePreview?.revealMarker(marker.taskId,marker.referenceId);setNotePreview(current=>current?{...current,taskId:marker.taskId,referenceId:marker.referenceId,timecode:marker.timecode}:null);setPreviewSeek(seconds);setPlayback(current=>({...current,currentTime:seconds}));}}));
  // A scrub changes the selected reference without replaying the marker click
  // (which intentionally seeks to In and focuses the notes panel).
  const followScrub=(time:number)=>{
    if(!notePreview)return;
    const hit=scrubMarker(previewTimelineMarkers,time);
    const taskId=hit?.taskId??notePreview.taskId;
    const referenceId=hit?.referenceId??'';
    autoSeekKey.current=taskId+':'+referenceId+':'+notePreview.path;
    setContextKey(null);
    setPreviewSeek(undefined);
    setPlayback(current=>({...current,currentTime:time}));
    setNotePreview(current=>!current||current.path!==notePreview.path||
      (current.taskId===taskId&&current.referenceId===referenceId)?current:
      {...current,taskId,referenceId,timecode:hit?.timecode??''});
  };
  const selectedMarker=previewTimelineMarkers.find(marker=>marker.selected);
  useEffect(()=>{
    if(!selectedMarker)return;
    const clickAway=(event:globalThis.MouseEvent)=>{
      const target=event.target;
      if(!(target instanceof Element)||target.closest(
        '.cen-marker-row,.marker-inspector,.note-marker-lane,.note-timeline-seek,.note-playback-bar,.frame-markup,.issue-in,.issue-navigation,.cen-ref-label,.note-preview-menu'
      ))return;
      setContextKey(null);
      setNotePreview(current=>current&&current.referenceId?{...current,referenceId:'',timecode:''}:current);
    };
    document.addEventListener('click',clickAway,true);
    return()=>document.removeEventListener('click',clickAway,true);
  },[selectedMarker?.key]);
  const notePreviewPane=notePreview&&<aside ref={previewPane} className="cf-preview cf-note-preview" aria-label="Media preview">
    <header className="cf-preview-heading"><strong title={notePreview.path}>{notePreview.name}</strong><button type="button" aria-label="Close media preview" onClick={()=>setNotePreview(null)}><X size={13}/></button></header>
    <div className="cf-preview-content">{['audio','image','video'].includes(notePreview.kind)?<div className={notePreview.kind==='video'?'cf-video-with-wave':undefined}><SourceMediaPreview path={notePreview.path} name={notePreview.name} showHeading={false} markerFocusRequest={markerFocusRequest} expanded={previewExpanded} onToggleExpanded={()=>setPreviewExpanded(value=>!value)} seekTo={previewSeek} onPlaybackTimeChange={reportPreviewTime} onScrub={followScrub} timelineMarkers={previewTimelineMarkers} onAddTimestamp={(seconds,endSeconds,stroke,issue)=>{if(notePreview.markers.find(m=>m.taskId===notePreview.taskId)?.readOnly??notePreview.readOnly)return;const value=timestamp(seconds),end=endSeconds===undefined?'':timestamp(endSeconds);setContextKey(null);const existing=notePreview.markers.find(marker=>marker.taskId===notePreview.taskId&&(!issue||(marker.issue||marker.parent||'note')===issue)&&timestamp(timestampSeconds(marker.timecode)??0)===value&&(marker.end_timecode?timestamp(timestampSeconds(marker.end_timecode)??0):'')===end);const marker=existing??notePreview.addTimestamp(value,end,notePreview.taskId,issue);
      if(stroke)notePreview.patch(marker.taskId,marker.referenceId,{drawings:[...marker.drawings,stroke]});
      autoSeekKey.current=`${marker.taskId}:${marker.referenceId}:${notePreview.path}`;setNotePreview(current=>current?{...current,taskId:marker.taskId,referenceId:marker.referenceId,timecode:value,markers:existing?current.markers:[...current.markers,marker]}:null);return `${marker.taskId}:${marker.referenceId}`;}}/>{notePreview.kind==='video'&&<ClipWaveform clientPath={clientPath} path={notePreview.path} fraction={playback.duration?playback.currentTime/playback.duration:0}/>}</div>:<div className="cf-empty"><FileVideo size={24}/><span>Preview unavailable for this file type</span></div>}</div>

  </aside>;
  return <div className="client-files cf-edit">
    <div className={`cf-body ${notePreview?'has-details has-note-preview':''} ${previewExpanded?'preview-expanded':''}`}>
    <div className="cen-top-wrap"><ClientEditNotes onIdentitySaved={onIdentitySaved} playback={playback} seek={seconds=>{
      const media=previewPane.current?.querySelector<HTMLMediaElement>('.controls-current video,.controls-current audio');
      if(media){media.pause();media.currentTime=seconds;}
      setPreviewSeek(seconds);
    }} onContextMenu={onContextMenu} identity={identity} key={clientPath} clientPath={clientPath} activePreviewId={notePreview?`${notePreview.taskId}:${notePreview.referenceId}`:null} activePreviewPath={notePreview?.path ?? null} playbackActiveIds={notePreview?activeNoteRangeIds(notePreview.markers,playback.currentTime):[]} onPreviewChange={selectNotePreview} onMarkersChange={syncNoteMarkers}/>
      {notePreview&&<aside className="cf-edit-sidepane" aria-label="Note details">{notePreviewPane}</aside>}
    </div>
    </div>
  </div>;
}

function ClientMedia({projectRoot,clientPath,onContextMenu,gangPreviewEnabled=false,onHealth,refreshProjects,syncSelecting=false,pendingAnchorPath=null,syncJob,overlap=false,onOverlapChange,onPickSyncFile,onSyncBrowse}:EditingProps & {onHealth:(path:string)=>void;refreshProjects:()=>void;syncSelecting?:boolean;pendingAnchorPath?:string|null;syncJob?:CameraSyncJob;overlap?:boolean;onOverlapChange?:(next:boolean)=>void;onPickSyncFile?:(file:Asset)=>void;onSyncBrowse?:(state:SyncBrowseState)=>void}) {
  const [audioRevision,setAudioRevision]=useState(0);
  const [moving,setMoving]=useState<Asset|null>(null);
  const [section,setSection]=useState<Section>('video');
  useEffect(()=>{if(syncSelecting||syncJob?.state==='complete'||syncJob?.state==='running'){setSection('all');setQuery('');}},[syncSelecting,syncJob?.state]);
  const [gangPreview,setGangPreview]=useState(true);
  const [gangMetadata,setGangMetadata]=useState<{key:string;data:Record<string,RecordingMetadata|null>}|null>(null);
  const [intervals,setIntervals]=useState<{key:string;data:Record<string,RecordingMetadata|null>}|null>(null);
  const [intervalsLoading,setIntervalsLoading]=useState(false);
  const [listing,setListing]=useState<Listing|null>(() => {
    const recent = recentVideos.get(clientPath);
    return recent && Date.now() - recent.time < 60_000 ? recent.listing : null;
  }),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [cached,setCached]=useState(!!listing);
  const [selectedPath,setSelectedPath]=useState<string|null>(listing?.files[0]?.path ?? null),[query,setQuery]=useState(''),[searchOpen,setSearchOpen]=useState(false);
  const [revision,setRevision]=useState(0),[opening,setOpening]=useState(false);
  const [hoveredPath,setHoveredPath]=useState<string|null>(null);
  const [previewClock,setPreviewClock]=useState({time:0,duration:0});
  const fileList=useRef<HTMLDivElement>(null);
  const request=useRef(0);
  const selection=useRef(new Map<Section,string>());
  const [selectedPaths,setSelectedPaths]=useState<string[]>(selectedPath ? [selectedPath] : []);
  const anchor=useRef<string|null>(null);
  const selections=useRef(new Map<Section,string[]>());
  const pointer=useRef<{id:number;x:number;y:number;paths:string[];category?:'video'|'audio'|'all'}|null>(null);
  const dragged=useRef(false),nativeBusy=useRef(false);
  const [displaySection,setDisplaySection]=useState<Section>('video');
  const [hasStills,setHasStills]=useState(false);
  const [hasStock,setHasStock]=useState(false);
  useEffect(()=>{
    let active=true;
    void Promise.all(['stills','stock'].map(category=>invoke<Listing>('client_files_list',{clientPath,category}))).then(([stills,stock])=>{if(active){setHasStills(stills.files.length>0);setHasStock(stock.files.length>0);if(!stills.files.length||!stock.files.length)setSection(current=>current==='stills'&&!stills.files.length||current==='stock'&&!stock.files.length?'video':current);}}).catch(()=>{});
    return()=>{active=false;};
  },[clientPath,revision]);
  useEffect(()=>{
    const id=++request.current;let active=true;setError('');
    const accept=(next:Listing)=>{
      if(!active||id!==request.current)return;
      if(section==='video'){
        recentVideos.delete(clientPath);
        if(next.files.length)recentVideos.set(clientPath,{listing:next,time:Date.now()});
        const oldest=recentVideos.keys().next();
        if(recentVideos.size>8&&!oldest.done)recentVideos.delete(oldest.value);
      }
      setCached(false);
      setListing(next);setDisplaySection(section);
      const previous=selection.current.get(section);
      const restored=previous && next.files.find(file=>mediaPathKey(file.path)===mediaPathKey(previous));
      const first=(section==='audio'?next.files.find(file=>file.variant==='Clean'):null)||next.files[0];
      const saved=(selections.current.get(section)||[]).filter(path=>next.files.some(file=>file.path===path));
      setSelectedPaths(saved.length?saved:restored?[restored.path]:first?[first.path]:[]);
      anchor.current=null;
      setSelectedPath(restored?restored.path:first?.path||null);
      setLoading(false);
    };
    setLoading(true);
    void invoke<Listing>('client_files_list',{clientPath,category:section}).then(accept).catch(error=>{
      if(active&&id===request.current){
        if(section==='video')recentVideos.delete(clientPath);
        if(cached){setListing(null);setCached(false);}
        setError(String(error));setLoading(false);
      }
    });
    return()=>{active=false;};
  },[clientPath,section,revision]);
  useEffect(()=>{
    const refresh=(event:Event)=>{
      const path=mediaPathKey((event as CustomEvent<string>).detail);
      if(!path.startsWith(mediaPathKey(clientPath)+'/')||!['audio','all'].includes(section))return;
      const id=++request.current;
      void invoke<Listing>('client_files_list',{clientPath,category:section}).then(next=>{
        if(request.current===id){setListing(next);setLoading(false);setAudioRevision(value=>value+1)}
      }).catch(e=>setError(String(e)));
    };
    window.addEventListener('pepper-audio-files',refresh);
    return()=>window.removeEventListener('pepper-audio-files',refresh);
  },[clientPath,section]);
  const intervalKey=`${projectRoot}\0${clientPath}\0${revision}`;
  // Warm matching durations while the client is open, before Video is selected.
  // Keep these separate from the full metadata used by the overlap timeline.
  useEffect(()=>{
    if(!gangPreviewEnabled)return;
    let active=true;
    void invoke<{path:string;recording_metadata:RecordingMetadata|null}[]>('client_files_recordings',{projectRoot,clientPath,rawVideoOnly:true})
      .then(rows=>{if(active)setGangMetadata({key:intervalKey,data:Object.fromEntries(rows.map(row=>[row.path,row.recording_metadata]))});})
      .catch(error=>{if(active){setGangMetadata({key:intervalKey,data:{}});setError(String(error));}});
    return()=>{active=false;};
  },[projectRoot,clientPath,intervalKey,gangPreviewEnabled]);
  useEffect(()=>{
    let active=true;
    const needed=(section==='all'&&displaySection==='all'&&overlap)||syncSelecting||syncJob?.state==='complete'||syncJob?.state==='failed'||syncJob?.state==='running';
    if(!needed||loading||!listing||intervals?.key===intervalKey){setIntervalsLoading(false);return;}
    setIntervalsLoading(true);
    void invoke<{path:string;recording_metadata:RecordingMetadata|null}[]>('client_files_recordings',{projectRoot,clientPath})
      .then(rows=>{if(active)setIntervals({key:intervalKey,data:Object.fromEntries(rows.map(row=>[row.path,row.recording_metadata]))});})
      .catch(error=>{if(active)setError(String(error));}).finally(()=>{if(active)setIntervalsLoading(false);});
    return()=>{active=false;};
  },[projectRoot,clientPath,section,displaySection,overlap,gangPreviewEnabled,loading,listing,intervalKey,intervals?.key,syncSelecting,syncJob?.state]);
  useEffect(()=>{
    onSyncBrowse?.({
      loading: loading && !listing,
      error: !listing && error ? error : '',
      syncableCount: (listing?.files||[]).filter(file=>file.kind==='video'||file.kind==='audio').length,
    });
  },[loading,listing,error,onSyncBrowse]);
  const category=SECTIONS.find(item=>item.id===displaySection)!;
  const visible=clientRecordingFiles(listing?.files||[],intervals?.key===intervalKey?intervals.data:{}).filter(file=>`${file.name} ${file.relative_path} ${file.variant} ${file.kind==='project'?projectApp(file.name):''}`.toLowerCase().includes(query.toLowerCase()));
  const selected=visible.find(file=>file.path===selectedPath)||visible[0]||null;
  useEffect(()=>{setPreviewClock({time:0,duration:0});},[selected?.path]);
  const gangFiles=gangPreviewEnabled&&displaySection==='video'&&gangMetadata?.key===intervalKey
    ?gangPreviewFiles(listing?.files||[],selected?.path||null,gangMetadata.data):[];
  const gangLoading=gangPreviewEnabled&&gangPreview&&displaySection==='video'&&selected?.kind==='video'&&selected.variant==='Raw'&&gangMetadata?.key!==intervalKey&&(listing?.files.filter(file=>file.kind==='video'&&file.variant==='Raw').length??0)>1;
  const variantOrder=displaySection==='video'?['Raw','Proxy']:displaySection==='audio'?['Synced','Clean','Raw','Music']:displaySection==='stills'?['Stills','Graphics']:['Stock'];
  const showIntervals=displaySection==='all'&&overlap&&intervals?.key===intervalKey;
  const audioView=displaySection==='audio'||displaySection==='all';
  const groups=showIntervals?clientOverlapGroups(visible).map(group=>({...group,subgroups:undefined as {variant:string;files:ClientRecordingAsset[]}[]|undefined})):displaySection==='all'?clientAllMediaGroups(visible):variantOrder.map(variant=>({variant,timeline:false,files:visible.filter(file=>(displaySection==='audio'&&synced(file)?'Synced':file.variant)===variant),subgroups:undefined as {variant:string;files:ClientRecordingAsset[]}[]|undefined})).filter(group=>group.files.length>0);
  const ordered=groups.flatMap(group=>(group.subgroups||[group]).flatMap(part=>part.files.map(file=>file.path)));
  const visibleVideoPaths=useVisibleVideoPaths(fileList,ordered.join('\0'));
  const visibleSelection=selectedPaths.filter(path=>ordered.includes(path));
  const audioPane=useRef<HTMLElement>(null);
  const resume=useRef<{path:string;time:number;playing:boolean;volume:number;muted:boolean}|null>(null);
  const selectedFiles=ordered.filter(p=>visibleSelection.includes(p)).map(p=>visible.find(f=>f.path===p)!);
  const audio=useAudioWorkspace(clientPath,audioView?listing?.files:undefined,audioView?selectedFiles.filter(microphone):[],jumpAudio,selectedPath,projectRoot);
  const pairs=new Map([...videoCounterpartPairs(listing?.files||[]),...audio.pairs]);
  const pairedSelection=visibleSelection.length===1||(visibleSelection.length===2&&!!selected&&pairs.get(selected.path)&&visibleSelection.includes(pairs.get(selected.path)!));
  const match=selected&&pairedSelection?pairs.get(selected.path):undefined;
  function jumpAudio(path:string){
    const target=listing?.files.find(f=>f.path===path);
    if(!target)return;
    const media=audioPane.current?.querySelector('audio');
    resume.current=media&&selected&&pairs.get(selected.path)===path?{path,time:media.currentTime,playing:!media.paused,volume:media.volume,muted:media.muted}:null;
    if(!ordered.includes(path))setQuery('');
    const next=applyPairedSelection([], [path], path, pairs, ordered);
    setSelectedPath(path);setSelectedPaths(next);selection.current.set(displaySection,path);selections.current.set(displaySection,next);anchor.current=path;
    requestAnimationFrame(()=>{
      const row=Array.from(fileList.current?.querySelectorAll<HTMLButtonElement>('[data-preview-path]')||[]).find(el=>el.dataset.previewPath===path);
      row?.focus({preventScroll:true});row?.scrollIntoView({block:'nearest'});
    });
  }
  const syncPreview=syncJob?.state==='complete'&&syncJob.report?syncedPreviewMedia(syncJob.report, listing?.files||[]):null;
  const clipMatch=(path:string)=>{
    if(!syncPreview)return null;
    const spans:SyncSpan[]=[...syncPreview.videos,...syncPreview.audio].map(file=>{
      const ns=durationNsFromMetadata(visible.find(item=>item.path===file.path)?.recording_metadata);
      return {path:file.path,offset:syncPreview.offsets[file.path]??0,duration:ns?Number(ns)/1e9:0};
    });
    const duration=spans.find(span=>span.path===path)?.duration||0;
    return rangeFractions(matchedLocalRange(path, spans), duration);
  };
  const choose=(file:Asset,extend=false,toggle=false)=>{
    if((syncSelecting||overlap||syncJob?.state==='complete'||syncJob?.state==='failed')&&(file.kind==='video'||file.kind==='audio')){
      onPickSyncFile?.(file);
      setSelectedPath(file.path);setSelectedPaths([file.path]);
      return [file.path];
    }
    const picked=selectFilePaths(selectedPaths,ordered,file.path,anchor.current,extend,toggle);
    if(!extend&&!toggle&&match===file.path){jumpAudio(file.path);return picked}
    const next=audioView||displaySection==='video'?applyPairedSelection(selectedPaths,picked,file.path,pairs,ordered,toggle):picked;
    const focus=next.length&&!next.includes(file.path)?next[next.length-1]:file.path;
    if(focus!==resume.current?.path)resume.current=null;
    setSelectedPaths(next);selections.current.set(displaySection,next);
    selection.current.set(displaySection,focus);setSelectedPath(focus);
    if(!extend)anchor.current=file.path;
    return next;
  };
  const pointerDown=(event:PointerEvent<HTMLButtonElement>,file:Asset)=>{
    if(event.button!==0||nativeBusy.current)return;
    dragged.current=false;
    const modifier=event.ctrlKey||event.metaKey;
    const paths=!event.shiftKey&&!modifier&&visibleSelection.includes(file.path)?visibleSelection:choose(file,event.shiftKey,modifier);
    pointer.current={id:event.pointerId,x:event.clientX,y:event.clientY,paths};
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const pointerMove=(event:PointerEvent<HTMLButtonElement>)=>{
    const pending=pointer.current;
    if(!pending||pending.id!==event.pointerId||Math.hypot(event.clientX-pending.x,event.clientY-pending.y)<6)return;
    pointer.current=null;dragged.current=true;
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
    if(!pending.paths.length&&!pending.category)return;
    nativeBusy.current=true;setError('');
    void startNativeFileDrag(clientPath,pending.paths,pending.category).catch(error=>setError(String(error))).finally(()=>{nativeBusy.current=false;});
  };
  const nameCounts=new Map<string,number>();
  for(const file of listing?.files||[])nameCounts.set(`${file.variant}/${file.name.toLowerCase()}`,(nameCounts.get(`${file.variant}/${file.name.toLowerCase()}`)||0)+1);
  const openFileLocation=async(path:string)=>{try{await invoke('open_file_location',{path});setError('');}catch(error){setError(String(error));}};
  const openProject=async(file:Asset)=>{
    if(opening)return;setOpening(true);setError('');
    try{await invoke('client_files_open_project',{clientPath,path:file.path});}catch(error){setError(String(error));}finally{setOpening(false);}
  };
  const syncVisual=syncSelecting||overlap||!!pendingAnchorPath||syncJob?.state==='complete'||syncJob?.state==='failed'||syncJob?.state==='running';
  const fileRow=(file:ClientRecordingAsset,placement?:RecordingPlacement)=>{const Icon=file.kind==='project'?SquarePen:file.kind==='audio'?Headphones:file.kind==='image'?Image:FileVideo;const duplicate=(nameCounts.get(`${file.variant}/${file.name.toLowerCase()}`)||0)>1;const parent=duplicate?file.relative_path.replace(/[\\/][^\\/]*$/,''):'';const detail=parent&&parent!==file.name?parent:'';const digest=syncVisual&&(file.kind==='video'||file.kind==='audio');const duration=digest?contentLabel(file.kind,durationNsFromMetadata(file.recording_metadata)):null;const fileButton=<button type="button" className={`cf-file ${visibleSelection.includes(file.path)?'selected':''} ${placement?'cf-interval-file':''} ${pendingAnchorPath===file.path||syncJob?.anchorPath===file.path?'cs-anchor':''}`} key={file.path} data-preview-path={file.path} data-preview-kind={file.kind} aria-pressed={visibleSelection.includes(file.path)} title={clientFileTooltip(file)} onContextMenu={event=>{if(!visibleSelection.includes(file.path))choose(file);onContextMenu(event,file.name,[...(audioView&&file.variant==='Raw'&&microphone(file)?audio.presets(file):[]),...(file.kind==='project'?[{label:projectAction(file.name),action:()=>void openProject(file)}]:[]),...(file.name.toLowerCase().endsWith('.prproj')?[{label:'Check media',action:()=>{onHealth(file.path);}}]:[]),...(['video','audio','image'].includes(file.kind)?[{label:'Change media type',action:()=>setMoving(file)}]:[]),{label:'Open file location',action:()=>void openFileLocation(file.path)}]);}} onPointerEnter={()=>{if(file.kind!=='project'){setHoveredPath(file.path);void previewPreparation.prepare(file.path).catch(()=>{});}}} onFocus={()=>{if(file.kind!=='project'){setHoveredPath(file.path);void previewPreparation.prepare(file.path).catch(()=>{});}}} onPointerDown={event=>pointerDown(event,file)} onPointerMove={pointerMove} onPointerUp={()=>{pointer.current=null;}} onPointerCancel={()=>{pointer.current=null;}} onDragStart={event=>event.preventDefault()} onClick={event=>{
              if(dragged.current){dragged.current=false;return;}
              if(event.detail===0||(!event.shiftKey&&!event.ctrlKey&&!event.metaKey))choose(file,event.shiftKey,event.ctrlKey||event.metaKey);
            }} onDoubleClick={()=>{if(!dragged.current&&file.kind==='project')void openProject(file);}}>{digest?<SyncMediaDigest file={file} clientPath={clientPath} size="row"/>:<Icon size={15}/>}<span>{file.name}</span>{duration&&<small>{duration}</small>}{placement?<RecordingPill {...placement}/>:detail&&<small>{detail}</small>}</button>;
    const clip=file.kind==='video'?<div className="cf-clip" key={file.path}>{fileButton}<ClipWaveform clientPath={clientPath} path={file.path} match={clipMatch(file.path)}/></div>:fileButton;
    if(audioView&&microphone(file))return audio.row(file,fileButton,onContextMenu);
    const pair=pairs.get(file.path);
    if(pair&&visibleSelection.includes(pair)&&!visibleSelection.includes(file.path))return <div className="au-row related">{clip}</div>;
    return clip;
  };
  return <><section className="client-files" aria-label="Client media">
    <header className="cf-toolbar">
      <nav className="cf-sections" aria-label="File categories">{SECTIONS.filter(item=>item.id==='stills'?hasStills:item.id==='stock'?hasStock:true).map(({id,name})=><button type="button" key={id} aria-pressed={section===id} title={id==='video'||id==='audio'||id==='all'?`Drag ${name} folders into your editor`:undefined} onPointerDown={event=>{
        if(event.button!==0||nativeBusy.current)return;
        dragged.current=false;
        if(id!=='video'&&id!=='audio'&&id!=='all')return;
        pointer.current={id:event.pointerId,x:event.clientX,y:event.clientY,paths:[],category:id};
        event.currentTarget.setPointerCapture(event.pointerId);
      }} onPointerMove={pointerMove} onPointerUp={()=>{pointer.current=null;}} onPointerCancel={()=>{pointer.current=null;}} onDragStart={event=>event.preventDefault()} onClick={()=>{if(dragged.current){dragged.current=false;return;}if(id!==section){setLoading(true);setSection(id);setQuery('');}}}>{name}</button>)}</nav>
      {listing && displaySection === section && <div className="cf-list-summary"><span>{query?`${visible.length} of ${listing.files.length}`:listing.files.length} {(listing.files.length===1?'file':'files')}</span>{listing.truncated&&<span title="Open the folder to see the full collection">First 2,000 shown</span>}</div>}
      <div className="cf-tools">
        {audioView&&audio.toolbar}
        {searchOpen&&<input autoFocus aria-label="Search client files" placeholder="Find a file" value={query} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Escape'){setQuery('');setSearchOpen(false);}}}/>}
        <button type="button" title={searchOpen?'Close file search':'Find a file'} aria-label={searchOpen?'Close file search':'Find a file'} aria-expanded={searchOpen} onClick={()=>{setSearchOpen(!searchOpen);if(searchOpen)setQuery('');}}><Search size={15}/></button>
        {(section==='all'||syncSelecting||overlap||syncJob?.state==='complete'||syncJob?.state==='running')&&<button type="button" className="cf-overlap-toggle" role="switch" aria-checked={overlap} aria-label="Show overlapping recordings" title="Overlapping recordings" onClick={()=>onOverlapChange?.(!overlap)}>{intervalsLoading?<LoaderCircle size={15} className="cf-spin"/>:<ChartNoAxesGantt size={15}/>}<span aria-hidden="true"><i/></span></button>}
        <button type="button" title="Refresh files" aria-label="Refresh client files" disabled={loading} onClick={()=>{listing?.files.forEach(file=>videoPosters.invalidate(file.path));setRevision(value=>value+1);refreshProjects();}}><RefreshCw className={loading?'cf-spin':''} size={14}/></button>

      </div>
    </header>
    <div className="cf-body" inert={cached}>
    {audioView&&audio.feedback}
    {error&&<div className="cf-error" role="alert"><CircleAlert size={15}/><span>{error}</span></div>}
    {loading&&!listing?<div className="cf-layout" aria-busy="true">
      <div className="cf-list-pane">
        <div className="cf-loading" role="status"><LoaderCircle size={19} className="cf-spin"/><span>Opening {category.name.toLowerCase()}…</span></div>
      </div>
      <div className="cf-preview" aria-hidden="true"/>
    </div>:!listing?null:!listing.files.length?<div className="cf-empty"><category.Icon size={29}/><strong>No {category.name.toLowerCase()} yet</strong></div>:<div className="cf-layout">
      <div className="cf-list-pane" aria-busy={loading}>
        <div className="cf-list" ref={fileList} tabIndex={0} onKeyDown={event=>{
          if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'){event.preventDefault();setSelectedPaths(ordered);selections.current.set(displaySection,ordered);}
          if(event.key==='Escape'){pointer.current=null;setSelectedPaths([]);selections.current.set(displaySection,[]);}
        }} aria-label={`${category.name} files`}>
          {groups.map(({variant,files,timeline,subgroups})=>{const Icon=mediaRoleIcon(files[0].path,variant);const selectRaw=(rows:ClientRecordingAsset[])=>{const paths=rows.filter(microphone).map(f=>f.path);if(!paths.length)return;const next=paths.flatMap(path=>applyPairedSelection([], [path], path, pairs, ordered));const unique=ordered.filter(path=>next.includes(path));setSelectedPaths(unique);setSelectedPath(paths[0]);selections.current.set(displaySection,unique);selection.current.set(displaySection,paths[0]);anchor.current=paths[0]};return <section className={`cf-variant ${timeline?'cf-overlap-group':''}`} key={`${variant}:${files[0].path}`} aria-label={variant}><h3><Icon size={13} aria-hidden="true"/>{variant}{audioView&&variant==='Raw'&&files.filter(microphone).length>1&&<button className="au-select" onClick={()=>selectRaw(files)}>Select raw</button>}</h3>{timeline?<RecordingTimeline files={files} className="cf-recording-timeline">{(file,placement)=><Fragment key={file.path}>{file.path===files.find(item=>item.kind===file.kind)?.path&&<h4 className="cf-overlap-type">{clientAssetCategory(file)}</h4>}{fileRow(file,placement)}</Fragment>}</RecordingTimeline>:showIntervals?(['Projects','Video','Audio','Stills','Other'].map(type=>{const typed=files.filter(file=>clientAssetCategory(file)===type);if(!typed.length)return null;const nested=clientAllMediaGroups(typed).find(group=>group.variant===type)?.subgroups||[{variant:type,files:typed}];return <div className="cf-overlap-kind" key={type}><h4 className="cf-overlap-type">{type}</h4>{nested.map(part=><div key={part.variant}>{part.variant!==type&&<h4 className="cf-overlap-type">{part.variant}</h4>}{part.files.map(file=>fileRow(file))}</div>)}</div>})):subgroups?subgroups.map(part=><div className="cf-overlap-kind" key={part.variant}>{part.variant!==variant&&<h4 className="cf-overlap-type">{part.variant}{audioView&&part.variant==='Raw'&&part.files.filter(microphone).length>1&&<button className="au-select" onClick={()=>selectRaw(part.files)}>Select raw</button>}</h4>}{part.files.map(file=>fileRow(file))}</div>):files.map(file=>fileRow(file))}</section>;})}
          {!visible.length&&<div className="cf-no-results">No matching files</div>}
        </div>
      </div>
      {!syncPreview&&selected?.kind==='project'&&<aside className="cf-project-sidebar" aria-label={`Project health for ${selected.name}`}>
        {selected.name.toLowerCase().endsWith('.prproj')?<PremiereProjectHealth key={`${clientPath}/${selected.path}/${selected.modified_ms}`} projectRoot={projectRoot} clientPath={clientPath} projectPath={selected.path}/>:<div className="cf-health-unsupported"><h3>Project health</h3><p>Media checks are available for Premiere Pro projects.</p></div>}
      </aside>}
      {(syncPreview||syncJob?.state==='running'||(selected&&selected.kind!=='project'))&&<aside className="cf-preview" ref={audioPane}>
        <header className="cf-preview-heading">{syncVisual&&<span className="cs-digest-slot">{selected&&(selected.kind==='video'||selected.kind==='audio')?<SyncMediaDigest file={selected} clientPath={clientPath} size="row"/>:null}</span>}<strong title={selected?.relative_path||syncJob?.anchorPath}>{syncJob?.state==='running'?'Matching':syncPreview?'Synced':syncVisual&&selected&&(selected.kind==='video'||selected.kind==='audio')?contentLabel(selected.kind,durationNsFromMetadata(selected.recording_metadata)):gangFiles.length>1&&gangPreview?`${gangFiles.length} videos · Together`:selected?.name||'Sync'}</strong>{syncPreview&&<span className="cs-preview-hint">Tap another file to rematch</span>}{!syncPreview&&match&&<button className="au-jump" onClick={()=>jumpAudio(match)}>Jump to {(listing?.files.find(file=>file.path===match)?.variant||'pair').toLowerCase()} <ArrowUpRight size={13}/></button>}{!syncPreview&&audioView&&selected&&<Reveal path={selected.path}/>}{!syncPreview&&gangLoading&&<LoaderCircle size={13} className="cf-spin" aria-label="Checking matching video durations"/>}{!syncPreview&&gangFiles.length>1&&<button type="button" className="cf-gang-toggle" aria-pressed={gangPreview} aria-label={gangPreview?'Preview separately':'Preview together'} title={gangPreview?'Preview separately':'Preview together'} onClick={()=>setGangPreview(value=>!value)}><PanelsTopLeft size={14}/></button>}</header>
        <div className="cf-preview-content">{syncJob?.state==='running'?<div className="cf-loading" role="status"><LoaderCircle size={18} className="cf-spin"/>Matching media…</div>:syncPreview&&(syncPreview.videos.length||syncPreview.audio.length)?<GangVideoPreview key={`${syncJob?.report?.otio_path||syncJob?.id}:${syncPreview.videos.map(file=>file.path).join('\0')}:${syncPreview.audio.map(file=>file.path).join('\0')}`} files={syncPreview.videos} audioFiles={syncPreview.audio} offsets={syncPreview.offsets} clientPath={clientPath}/>:!selected?null:gangLoading?<div className="cf-loading" role="status"><LoaderCircle size={18} className="cf-spin"/>Opening videos…</div>:gangFiles.length>1&&gangPreview?<GangVideoPreview key={`${revision}:${gangFiles.map(file=>file.path).join('\0')}`} files={gangFiles} clientPath={clientPath}/>:selected.kind==='other'?<div className="cf-empty"><FolderOpen size={24}/><button className="cf-health-action" onClick={()=>void openFileLocation(selected.path)}>Open file location</button></div>:(displaySection==='audio'||displaySection==='all')&&selected.kind==='audio'&&selected.variant!=='Music'?<AudioCompare key={selected.path+selected.modified_ms} file={selected} resume={resume.current?.path===selected.path?resume.current:null} revision={audioRevision} clientPath={clientPath}/>:selected.kind==='video'?<div className="cf-video-with-wave"><SourceMediaPreview preloadPaths={visibleVideoPaths.filter(path=>visible.some(file=>file.path===path))} preloadPath={visibleVideoPaths.includes(hoveredPath||'')?hoveredPath:null} path={selected.path} name={selected.name} showHeading={false} quietLoading onPlaybackTimeChange={(time,duration)=>setPreviewClock({time,duration})}/><ClipWaveform clientPath={clientPath} path={selected.path} fraction={previewClock.duration?previewClock.time/previewClock.duration:0} match={clipMatch(selected.path)}/></div>:<SourceMediaPreview preloadPaths={visibleVideoPaths.filter(path=>visible.some(file=>file.path===path))} preloadPath={visibleVideoPaths.includes(hoveredPath||'')?hoveredPath:null} path={selected.path} name={selected.name} showHeading={false} quietLoading/>}</div>
        <footer className="cf-file-meta"><span>{syncPreview?`${syncPreview.videos.length} video · ${syncPreview.audio.length} audio`:bytes(gangFiles.length>1&&gangPreview?gangFiles.reduce((total,file)=>total+file.size,0):selected?.size||0)}</span>{!syncPreview&&!(gangFiles.length>1&&gangPreview)&&selected?.modified_ms!=null&&<time dateTime={new Date(selected.modified_ms).toISOString()} title={new Date(selected.modified_ms).toLocaleString()}>{new Date(selected.modified_ms).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'})}</time>}</footer>
      </aside>}
    </div>}
    </div>
  </section>
  {moving&&<MoveClientMedia file={moving} projectRoot={projectRoot} onClose={()=>setMoving(null)} onMoved={(role,path)=>{
    recentVideos.delete(clientPath);
    const target:Section=role==='Stock'?'stock':role==='Miscellaneous'?'all':moving.kind==='image'?'stills':moving.kind==='audio'?'audio':'video';
    selection.current.set(target,path);
    selections.current.set(target,[path]);
    setMoving(null);
    setQuery('');
    setSection(target);
    setRevision(value=>value+1);refreshProjects();
  }}/>}</>;
}
