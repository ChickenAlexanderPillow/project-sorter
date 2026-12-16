import {computerDisplayName,type ComputerNameMap} from "./computerNames";
import type { RecordingMetadata } from './recordingGroups';
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, ArrowRight, Check, CheckCheck, CircleAlert, Copy, FileAudio, Folder, FolderInput, LoaderCircle, Network, Plus, ShieldCheck, X } from "lucide-react";
import type { CreateIngestClient } from "./NewIngestClient";
import type { WorkspaceClientType } from "./workspaceTypes";
import { RetainedView } from "./RetainedView";
import { GroupWorkspace } from "./GroupWorkspace";
import "./IngestWorkspace.css";
import { ClientLabel, parseClientLabel } from "./ClientLabel";
import { MediaSourceBrowser } from "./MediaSourceBrowser";
import { defaultRole, mediaKind, mediaRoleIcon, type SourceMedia } from "./MediaTypes";
import {IngestProgressBar} from "./IngestProgressBar";
import {advanceCollectProgress,emptyCollectProgress,pendingCollectFiles,recategorizePendingFiles,copySessionActive,currentFilePercent,overallCopiedPercent} from "./ingestProgress";
import { pendingIngestSources } from "./pendingIngestSources";
import {visibleIngestSources, type CopySession} from "./ingestSources";
import { IngestEject } from "./IngestEject";
import { MediaSources } from "./MediaSources";
import "./ImportSelection.css";

type IngestFile = { id:string; batch_id:string; collected_at:string|null; newly_collected:boolean; name:string; source:string; source_name:string; relative_path:string; inbox_path:string; role:string; size:number; sha256:string; source_modified:string|null; source_created:string|null; recording_metadata?:RecordingMetadata|null; timestamp_warning:string|null; status:string; group_id?:string|null; group_name:string|null; client:string|null; clients:string[]; client_paths:string[]; destinations:string[]; duplicate_of:string|null; counterpart_id:string|null };
type Manifest = { schema_version:number; files:IngestFile[]; reviewed_groups:string[] };
type Client = { name:string; path:string; status:string; client_type?:string|null };
type Lease = { locked:boolean; owner:string|null; stale:boolean; own?:boolean; collecting?:boolean; stopping?:boolean };
type SourcePlan = {revision:string;sources:SourceMedia[]};
type Progress = { updated_at:string; project_root:string; phase:string; source:string; completed:number; total:number; bytes_copied:number; file_size:number; completed_sources:string[] };
type ReviewDestination = { file_id:string; name:string; role:string; client:string; destination:string; collision:boolean; issue:string|null };
type StagedSource = SourceMedia;
function SourcesIcon({size=16}:{size?:number}) { return <FileAudio size={size}/>; }
const STEPS = [{ id:1, label:"Collect", icon:SourcesIcon }, { id:2, label:"Group", icon:Network }];
const blank:Manifest = { schema_version:1, files:[], reviewed_groups:[] };
const basename = (path:string) => path.split(/[\\/]/).filter(Boolean).pop() || path;
const bytes = (size:number) => size >= 1024 ** 3 ? `${(size / 1024 ** 3).toFixed(1)} GB` : `${(size / 1024 ** 2).toFixed(1)} MB`;
const fileClients = (file:IngestFile) => file.clients?.length ? file.clients : file.client ? [file.client] : [];
const fileRole = (row:ReviewDestination) => ({"Raw audio":"Raw Audio","Clean audio":"Clean Audio","Music":"Music","Proxy video":"Proxy Video","Full-resolution video":"Full-Res Video",Stills:"Stills",Graphics:"Graphics",Stock:"Stock",Miscellaneous:"Misc"} as Record<string,string>)[row.role] || "Media";
export function IngestWorkspace({computerNames,currentMachine,projectRoot, projectTitle, clients, onBack, onCreateClient, clientTypes, defaultClientType, onActivityChange}:{computerNames:ComputerNameMap;currentMachine:string;projectRoot:string; projectTitle:string; clients:Client[]; onBack:()=>void; onCreateClient:CreateIngestClient; clientTypes:WorkspaceClientType[]; defaultClientType:string; onActivityChange?:(active:boolean)=>void}) {
  const storageKey = `pepper.ingest.view:${projectRoot}`;
  const readView = () => { try { return JSON.parse(localStorage.getItem(storageKey) || "{}"); } catch { return {}; } };
  const initialView = useRef(readView()).current;
  const [manifest, setManifest] = useState<Manifest>(blank);
  const manifestRef = useRef(manifest);
  const [step, setStep] = useState<number>(Number(initialView.step)>1?2:1);
  const [staged, setStaged] = useState<StagedSource[]>((initialView.staged || []).map((item:StagedSource)=>({...item,name:item.name||basename(item.path),kind:item.kind||mediaKind(item.path)||"unknown",size:item.size||0,role:item.role||defaultRole(item.path)})));
  const [resolvingSources,setResolvingSources] = useState(false);
  const [busy, setBusy] = useState(false), [loaded, setLoaded] = useState(false), [error, setError] = useState("");
  const [saveState, setSaveState] = useState<"saved"|"saving"|"failed">("saved");
  const [lease, setLease] = useState<Lease>({locked:false, owner:null, stale:false});
  const operation=useRef(false);
  const operationEpoch=useRef(0);
  const operationStarted=useRef(0);
  const collectPlan=useRef<SourceMedia[]>([]);
  const collectProgress=useRef(emptyCollectProgress());
  const [operationType,setOperationType]=useState<'collect'|'file'|null>(null);
  const [progress, setProgress] = useState<Progress|null>(null);
  const [copySession,setCopySession]=useState<CopySession|null>(null);
  const [stopping,setStopping]=useState(false);
  const [planWriting,setPlanWriting]=useState(false);
  const [organising,setOrganising]=useState(false);
  const [planReady,setPlanReady]=useState(false);
  const planRevision=useRef("");
  const planInitialized=useRef(false);
  const planSnapshot=useRef(JSON.stringify(staged));
  const stagedRef=useRef(staged);stagedRef.current=staged;
  const planSaving=useRef(false);
  const copyActive=(busy&&operationType==='collect')||copySessionActive(lease,progress);
  const editingBusy=organising||(busy&&operationType==='file');
  const writerLocked=lease.locked&&!lease.collecting;
  const [review, setReview] = useState<ReviewDestination[]|null>(null), [reviewedConflicts, setReviewedConflicts] = useState(false);
  const [confirmationOpen,setConfirmationOpen]=useState(false);
  useEffect(() => { onActivityChange?.(busy || (lease.own&&lease.collecting) || saveState === "saving" || resolvingSources || planWriting); return () => onActivityChange?.(false); }, [busy,lease.own,lease.collecting,planWriting,saveState, resolvingSources, onActivityChange]);
  const reviewCache=useRef<{key:string;rows:ReviewDestination[]}|null>(null);
  const [validClientPaths,setValidClientPaths]=useState<string[]>([]);
  const [clientsChecked,setClientsChecked]=useState(false);
  const [sourceBrowser, setSourceBrowser] = useState(false), [filedNotice, setFiledNotice] = useState(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve()), saveVersion = useRef(0), live = useRef(true);
  const updateManifest = (next:Manifest) => { manifestRef.current = next; setManifest(next); };
  const load = async () => { const next = await invoke<Manifest>("ingest_load", {projectRoot}); if (live.current) updateManifest(next); };
  useEffect(() => { live.current = true; void load().then(() => setLoaded(true)).catch(e => { setError(String(e)); setLoaded(true); }); return () => { live.current = false; }; }, [projectRoot]);
  useEffect(() => { try { localStorage.setItem(storageKey, JSON.stringify({step, staged})); } catch { /* View persistence is optional. */ } }, [storageKey, step, staged]);
  useEffect(() => {
    let active = true;
    const poll = async () => {
      const ownOperation=operation.current, epoch=operationEpoch.current,pollSaveVersion=saveVersion.current;
      try {
        const [leaseResult,progressResult,manifestResult,planResult,sessionResult]=await Promise.allSettled([invoke<Lease>('ingest_lease_status',{projectRoot}),invoke<Progress|null>('ingest_progress',{projectRoot}),invoke<Manifest>('ingest_load',{projectRoot}),invoke<SourcePlan>('ingest_source_plan',{projectRoot}),invoke<CopySession|null>('ingest_copy_session',{projectRoot})]);
        if(!active||epoch!==operationEpoch.current)return;
        if(sessionResult.status==='fulfilled')setCopySession(sessionResult.value);
        if(progressResult.status==='fulfilled')setProgress(progressResult.value);
        if(manifestResult.status==='fulfilled'&&saveVersion.current===pollSaveVersion&&saveStatus.current==='saved'&&!filingActive.current&&JSON.stringify(manifestResult.value)!==JSON.stringify(manifestRef.current))updateManifest(manifestResult.value);
        if(leaseResult.status!=='fulfilled')return;
        const nextLease=leaseResult.value,nextProgress=progressResult.status==='fulfilled'?progressResult.value:null;
        setLease(nextLease);
        setStopping(Boolean(nextLease.collecting&&nextLease.stopping));
        if(planResult.status==='fulfilled'&&!filingActive.current){const plan=planResult.value;
        if(!planInitialized.current){
          planInitialized.current=true;planRevision.current=plan.revision;setPlanReady(true);
          if(!plan.revision)planSnapshot.current="[]";
        }
        if(!planSaving.current&&JSON.stringify(stagedRef.current)===planSnapshot.current){
          if(plan.revision){planRevision.current=plan.revision;planSnapshot.current=JSON.stringify(plan.sources);setStaged(plan.sources);}
          setPlanReady(true);
        }
        }
        if(ownOperation&&(!nextProgress||!Number.isFinite(Date.parse(nextProgress.updated_at))||Date.parse(nextProgress.updated_at)<operationStarted.current))return;
        if(ownOperation&&operationType==='collect'&&nextProgress){
          const aggregate=advanceCollectProgress(collectProgress.current,collectPlan.current,nextProgress);
          collectProgress.current=aggregate;
          setProgress({...nextProgress,completed_sources:aggregate.completed});
        }else if(progressResult.status==='fulfilled')setProgress(nextProgress);
      }catch{/* Operation errors are reported by the initiating action. */}
    };
    let polling=false;const refresh=async()=>{if(polling)return;polling=true;try{await poll();}finally{polling=false;}};
    void refresh();const timer=window.setInterval(()=>void refresh(),750);
    return()=>{active=false;window.clearInterval(timer);};
  },[projectRoot,busy,operationType]);

  const saveStatus=useRef(saveState);saveStatus.current=saveState;
  const filingActive=useRef(editingBusy);filingActive.current=editingBusy;
  useEffect(()=>{
    if(!planReady||copyActive||editingBusy||planSaving.current||JSON.stringify(staged)===planSnapshot.current)return;
    const timer=window.setTimeout(()=>{
      const sources=stagedRef.current;planSaving.current=true;setPlanWriting(true);
      queue.current=queue.current.catch(()=>undefined).then(()=>invoke<SourcePlan>('ingest_stage_sources',{projectRoot,revision:planRevision.current,sources})).then(plan=>{
        planRevision.current=plan.revision;planSnapshot.current=JSON.stringify(sources);
      }).catch(e=>{setError(String(e));return invoke<SourcePlan>('ingest_source_plan',{projectRoot}).then(plan=>{planRevision.current=plan.revision;planSnapshot.current=JSON.stringify(plan.sources);setStaged(plan.sources);});}).finally(()=>{planSaving.current=false;setPlanWriting(false);});
    },250);
    return()=>window.clearTimeout(timer);
  },[planReady,planWriting,staged,copyActive,editingBusy,projectRoot]);
  useEffect(() => { const drop = (e:Event) => { const paths=(e as CustomEvent<string[]>).detail;if(!Array.isArray(paths)||copyActive)return;setResolvingSources(true);void invoke<Omit<SourceMedia,'role'>[]>('media_resolve_files',{paths}).then(files=>{setStaged(current=>[...current,...files.filter(file=>!current.some(s=>s.path===file.path)).map(file=>({...file,role:defaultRole(file.path)}))]);if(!files.length)setError('No supported video, audio or image files were found.');setStep(1);}).catch(e=>setError(String(e))).finally(()=>setResolvingSources(false)); }; window.addEventListener("pepper-ingest-drop", drop); return () => window.removeEventListener("pepper-ingest-drop", drop); }, [copyActive]);
  const persist = (next:Manifest) => {
    updateManifest(next); setReview(null); setReviewedConflicts(false); setSaveState("saving");
    const version = ++saveVersion.current;
    queue.current = queue.current.catch(() => undefined).then(() => invoke("ingest_save", {projectRoot, manifest:next})).then(() => { if (live.current && version === saveVersion.current) setSaveState("saved"); }).catch(e => { if (live.current) { setSaveState("failed"); setError(String(e)); } throw e; });
    void queue.current.catch(() => undefined);
  };
  const mutate = (change:(current:Manifest)=>Manifest) => { if (editingBusy || writerLocked) return; persist(change(manifestRef.current)); };
  const readOnly = editingBusy || writerLocked || !loaded || !planReady || resolvingSources;
  const relativePath = (path:string) => { const prefix = projectRoot.replace(/[\\/]+$/, ""); return path.toLowerCase().startsWith(prefix.toLowerCase() + "\\") || path.toLowerCase().startsWith(prefix.toLowerCase() + "/") ? path.slice(prefix.length + 1).replace(/\\/g, "/") : path; };
  const clientSignature=JSON.stringify(clients.filter(client=>client.status!=="Not a client"&&(client.client_type||parseClientLabel(client.name).type)).map(client=>client.path));
  useEffect(()=>{
    let active=true;setValidClientPaths([]);setClientsChecked(false);
    const paths=JSON.parse(clientSignature) as string[];
    void invoke<string[]>('media_valid_client_paths',{paths}).then(valid=>{if(active){setValidClientPaths(valid);setClientsChecked(true);}}).catch(error=>{if(active)setError(`Could not check client media folders: ${String(error)}`);});
    return()=>{active=false;};
  },[clientSignature,projectRoot]);
  const clientOptions=clients.filter(client=>validClientPaths.includes(client.path)&&(client.client_type||parseClientLabel(client.name).type)).map(client=>({...client,path:relativePath(client.path)}));
  const reviewKey=JSON.stringify([manifest.files.map(file=>[file.id,file.status,file.role,file.name,file.sha256,file.client,file.clients,file.client_paths,file.destinations]),clientOptions.map(client=>client.path)]);
  useEffect(() => {
    if (!confirmationOpen || editingBusy || !loaded || !clientsChecked || saveState !== "saved") return;
    const cached=reviewCache.current;if(cached?.key===reviewKey){setReview(cached.rows);return;}
    let active = true; setReview(null);
    void queue.current.then(() => invoke<ReviewDestination[]>("ingest_preview_filing", {projectRoot,eligibleClientPaths:clientOptions.map(client=>client.path)})).then(rows => { if (active) {reviewCache.current={key:reviewKey,rows};setReview(rows);} }).catch(e => { if (active) {setError(String(e));setReview([]);} });
    return () => { active = false; };
  }, [confirmationOpen, busy, loaded, projectRoot, reviewKey, saveState, clientsChecked, validClientPaths]);

  const assignedPaths=(file:IngestFile)=>file.client_paths?.length?file.client_paths:fileClients(file);
  const unassigned = manifest.files.filter(file=>file.status!=='Filed'&&!assignedPaths(file).some(path=>clientOptions.some(client=>client.path===path))).length;
  const issues = review?.filter(r => r.issue) || [];
  const conflicts = review?.filter(r => r.collision) || [];
  const filingCount = new Set((review || []).map(r => r.file_id)).size;
  const canLeave = saveState === "saved" && !editingBusy;
  const canAdvance = (n:number) => n === 1 ? manifest.files.length > 0 : true;
  const go = (next:number) => { if(next===4){setError("");setReviewedConflicts(false);setConfirmationOpen(true);return;}setStep(next);setError(""); };
  const addSources = (files:SourceMedia[]) => { setStaged(current => [...current.filter(item=>!files.some(file=>file.path===item.path)),...files.filter(file=>mediaKind(file.path))]); go(1); };
  const setSourceTypes = (paths:string[],role:string) => {
    setStaged(current=>current.map(item=>paths.includes(item.path)&&Boolean(mediaKind(item.path))?{...item,role}:item));
    if(manifest.files.some(file=>paths.includes(file.inbox_path)&&file.status!=='Filed'&&Boolean(mediaKind(file.name)))) mutate(m=>({...m,files:recategorizePendingFiles(m.files,m.files.filter(file=>paths.includes(file.inbox_path)&&Boolean(mediaKind(file.name))).map(file=>file.id),role)}));
  };
  const videosNeedType=pendingIngestSources(staged,manifest.files).filter(item=>mediaKind(item.path)==='video'&&!['Proxy video','Full-resolution video','Stock','Miscellaneous'].includes(item.role)).length;
  const setFileTypes=(ids:string[],role:string)=>mutate(current=>({...current,files:recategorizePendingFiles(current.files,ids,role)}));
  const collect = async () => {
    if(operation.current || copyActive || videosNeedType || resolvingSources || !planReady)return;
    collectPlan.current=pendingIngestSources(staged,manifest.files);collectProgress.current={...emptyCollectProgress(),total:collectPlan.current.length};operationStarted.current=Date.now();setOperationType('collect');
    operation.current=true; operationEpoch.current++; setBusy(true); setProgress(null); setLease({locked:false,owner:null,stale:false}); setError("");
    try {
      await queue.current;
      // Persist source types before the backend starts; each verified file
      // receives its type as it commits, even after this view unmounts.
      const plan=await invoke<SourcePlan>('ingest_stage_sources',{projectRoot,revision:planRevision.current,sources:staged});
      planRevision.current=plan.revision;planSnapshot.current=JSON.stringify(staged);
      await invoke<Manifest>("ingest_collect", {projectRoot, sources:pendingIngestSources(staged,manifestRef.current.files).map(s => s.path)});
      await load();

    } catch (e) { setError(String(e)); await load().catch(() => undefined); } finally { operationEpoch.current++; operation.current=false; setLease({locked:false,owner:null,stale:false}); setBusy(false);setOperationType(null); }
  };
  const assignFiles = (ids:string[], paths:string[], share=false) => mutate(m=>({...m,files:m.files.map(file=>{
    if(!ids.includes(file.id)||file.status==='Filed')return file;
    const existing=file.client_paths?.length?file.client_paths:fileClients(file);
    const next=share?[...new Set([...existing,...paths])]:paths;
    const names=next.map(path=>clientOptions.find(client=>client.path===path)?.name||path);
    return {...file,client:names[0]||null,clients:names,client_paths:next};
  })}));
  const fileMedia = async () => {
    if(editingBusy || writerLocked || saveState!=="saved")return;
    if(copyActive){
      setError("");setSaveState("saving");setOrganising(true);
      try{await queue.current;await invoke<Manifest>('ingest_file',{projectRoot,eligibleClientPaths:clientOptions.map(client=>client.path)});await load();setFiledNotice(true);setConfirmationOpen(false);}
      catch(e){setError(String(e));}finally{setSaveState("saved");setOrganising(false);}
      return;
    }
    operationStarted.current=Date.now();setOperationType('file');
    operation.current=true; operationEpoch.current++;
    setBusy(true); setProgress(null); setLease({locked:false,owner:null,stale:false}); setFiledNotice(false); setError("");
    try {
      await queue.current;
      const next=await invoke<Manifest>("ingest_file", {projectRoot,eligibleClientPaths:clientOptions.map(client=>client.path)});
      updateManifest(next); setFiledNotice(true); setReview(null); setConfirmationOpen(false);
    } catch (e) {
      setError(String(e)); await load().catch(() => undefined);
    } finally {
      operationEpoch.current++; operation.current=false;
      setLease({locked:false,owner:null,stale:false}); setBusy(false);setOperationType(null);
    }
  };
  const deleteCollected = async (paths:string[]) => {
    if(readOnly||copyActive||saveState!=="saved")throw new Error("Wait for the current operation to finish before deleting media.");
    setOrganising(true);operationEpoch.current++;
    try {
      await queue.current;
      const files=manifestRef.current.files.filter(file=>paths.includes(file.inbox_path));
      const remainingSources=pendingIngestSources(stagedRef.current,files).filter(item=>!paths.includes(item.path));
      // Persist the source selection first so removed copies do not reappear as queued media.
      const plan=await invoke<SourcePlan>('ingest_stage_sources',{projectRoot,revision:planRevision.current,sources:remainingSources});
      planRevision.current=plan.revision;planSnapshot.current=JSON.stringify(plan.sources);setStaged(plan.sources);
      if(files.length)updateManifest(await invoke<Manifest>('ingest_delete_collected',{projectRoot,fileIds:files.map(file=>file.id)}));
      setReview(null);reviewCache.current=null;
    } catch(error) {await load().catch(()=>undefined);throw error;} finally {operationEpoch.current++;setOrganising(false);}
  };
  const sourceMachine=lease.owner?.match(/(?:^|\n)machine=([^\n]+)/)?.[1];
  const displaySources=visibleIngestSources(staged,copySession,progress,copyActive).map(file=>file.remote&&!file.source_machine?{...file,source_machine:sourceMachine}:file);
  const pendingDisplaySources=pendingIngestSources(displaySources,manifest.files);
  const pendingFiles=pendingCollectFiles(manifest.files);
  const summary = step===1 ? (pendingDisplaySources.length ? `${pendingDisplaySources.length} ${pendingDisplaySources.length===1?'file':'files'} ready to copy` : pendingFiles.length ? `${pendingFiles.length} ${pendingFiles.length===1?'file':'files'} copied - ${bytes(pendingFiles.reduce((n,f)=>n+f.size,0))}` : manifest.files.length ? "All media organised" : "Your original media stays untouched") : `${manifest.files.length-unassigned} ${manifest.files.length-unassigned===1?"file":"files"} assigned to clients${unassigned?` - ${unassigned} awaiting a client`:''}`;
  const overall=operationType==='collect'?collectProgress.current:null;
  const currentCopied=progress?.completed_sources.some(path=>path.replace(/\\/g,'/').toLowerCase()===progress.source.replace(/\\/g,'/').toLowerCase());
  const currentFraction=progress?.phase==='collecting'&&!currentCopied&&progress.file_size>0?Math.min(.9,progress.bytes_copied/progress.file_size*.9):0;
  const batchCopiedPercent=overallCopiedPercent(progress,copySession?.sources||[]);
  const progressValue=batchCopiedPercent!==null?batchCopiedPercent:!lease.collecting&&!operation.current?currentFilePercent(progress):progress&&progress.total>0?Math.min(100,Math.floor((progress.completed+currentFraction)/progress.total*100)):overall?.total?overall.percent:null;
  const progressPhase=progress?.phase==='complete'?'Finishing':operationType==='file'?'Organising':progress?.phase==='verifying'?'Checking':progress?.phase==='metadata'?'Reading metadata':progress?.phase==='collecting'?'Copying':'Preparing';
  const progressComputer=copyActive?computerDisplayName(computerNames,copySession?.machine||sourceMachine||currentMachine):undefined;
  const progressBar=<IngestProgressBar computerName={progressComputer} label={lease.collecting||operation.current?"Overall ingest progress":"Current file copy progress"} phase={progressPhase} name={progress?.source?basename(progress.source):undefined} percent={progressValue} completed={progress?.completed??overall?.count??0} total={progress?.total??overall?.total??0}/>;
  const collected=pendingFiles.filter(file=>mediaKind(file.name)).map(file=>({id:file.id,path:file.inbox_path,name:file.name,kind:mediaKind(file.name)!,role:file.role,size:file.size,created:file.source_created,modified:file.source_modified,status:file.status,destinations:file.destinations,original_path:mediaKind(file.source)?file.source:`${file.source}/${file.relative_path}`,source_name:file.source_name||basename(file.source)}));
  const sourceSelector = step !== 1 || staged.length > 0 || collected.length > 0 ? <button className="ig-button" disabled={readOnly||copyActive} onClick={()=>setSourceBrowser(true)}><Plus size={15}/> Add media</button> : null;

  return <main className="ig-workspace">
    <header className="ig-heading"><button className="ig-text-button" disabled={saveState !== "saved"} onClick={onBack}><ArrowLeft size={15}/> Production</button><span className="ig-heading-divider"/><span className="ig-project">{projectTitle}<small title="Import media"><FolderInput size={15} aria-label="Import media"/></small></span><span className={`ig-save ${saveState}`} role="status">{saveState === "saving" ? <><LoaderCircle size={12} className="ig-spin"/> Saving</> : saveState === "failed" ? <button className="ig-text-button" onClick={() => persist(manifestRef.current)}>Retry save</button> : <><Check size={12}/> Saved</>}</span></header>
    <nav className="ig-steps" aria-label="Import steps">{STEPS.map(({id:next,label, icon:Icon}) => { const unlocked = next <= step || STEPS.filter(item=>item.id<next).every(item=>canAdvance(item.id)); return <button key={label} aria-current={step === next ? "step" : undefined} disabled={!unlocked || !canLeave || !loaded} className={step === next ? "active" : next < step ? "complete" : ""} onClick={() => go(next)}><span className="ig-step-icon"><Icon size={15}/></span><span>{label}</span></button>; })}</nav>
    <div className="ig-body"><div className="ig-step-heading"><div><h1>{step===1?"Bring in your media":"Group media by client"}</h1></div>{sourceSelector}</div>
    <IngestEject computerNames={computerNames} projectRoot={projectRoot} files={manifest.files} active={copyActive} sources={displaySources} progress={progress} sessionLocal={copySession?.local??!lease.locked} onError={setError}/>
    {error && !confirmationOpen && <div className="ig-alert" role="alert"><CircleAlert size={16}/><span>{error}</span><button className="ig-icon-button" aria-label="Dismiss error" onClick={() => setError("")}><X size={14}/></button></div>}

    {lease.stale && !operation.current && <div className="ig-alert"><ShieldCheck size={16}/><span>Inactive import session<details><summary>Session details</summary><pre>{lease.owner}</pre><button className="ig-button" onClick={async()=>{try{await invoke("ingest_recover_stale_lease",{projectRoot});setLease({locked:false,owner:null,stale:false});await load();}catch(error){setError(String(error));}}}>Recover inactive session</button></details></span></div>}
    {!loaded ? <div className="ig-loading"><LoaderCircle className="ig-spin" size={20}/> Opening your media…</div> : <>
    <RetainedView active={step===1}>
      {resolvingSources && <p className="ig-quiet-note"><LoaderCircle className="ig-spin" size={15}/> Finding media files...</p>}
      <MediaSources staged={pendingDisplaySources} copied={collected} disabled={readOnly} copying={copyActive} progress={copyActive?progress:null} onBrowse={()=>setSourceBrowser(true)} onDelete={deleteCollected} onType={setSourceTypes}/>
      {videosNeedType > 0 && !copyActive && <p className="ig-quiet-note"><CircleAlert size={14}/> {videosNeedType} video{videosNeedType===1?' needs':'s need'} a type.</p>}
    </RetainedView>

    <RetainedView active={step===2}>{filedNotice&&<div className="ig-success ig-group-filed-notice"><CheckCheck size={17}/><span><strong>Media organised</strong><small>The selected media is in its client folders. Add late media whenever it arrives.</small></span></div>}<GroupWorkspace projectRoot={projectRoot} files={manifest.files} clients={clientOptions} disabled={readOnly} onAssign={assignFiles} onType={setFileTypes} onCreateClient={onCreateClient} clientTypes={clientTypes} defaultClientType={defaultClientType}/></RetainedView>
    </>}
    </div>
    {sourceBrowser && <MediaSourceBrowser projectRoot={projectRoot} onAdd={addSources} onClose={() => setSourceBrowser(false)}/>}
    {confirmationOpen&&<div className="ig-confirm-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget&&!editingBusy)setConfirmationOpen(false);}}><section className="ig-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="ig-confirm-title"><header className="ig-confirm-heading"><div><span>FINAL CHECK</span><h2 id="ig-confirm-title">Are these assignments correct?</h2><p>Review where the selected media will go before Pepper copies it into client folders.</p></div><button className="ig-icon-button" aria-label="Close confirmation" disabled={editingBusy} onClick={()=>setConfirmationOpen(false)}><X size={17}/></button></header>
      {error&&<div className="ig-alert ig-confirm-error" role="alert"><CircleAlert size={15}/><span>{error}</span><button className="ig-icon-button" aria-label="Dismiss error" onClick={()=>setError("")}><X size={13}/></button></div>}
      {review===null?<div className="ig-confirm-loading"><LoaderCircle className="ig-spin" size={17}/>{clientsChecked?"Checking your selections…":"Checking client folders…"}</div>:<div className="ig-confirm-content">
        {filingCount>0&&<div className="ig-confirm-summary">{filingCount} {filingCount===1?'file':'files'} across {new Set(review.map(row=>row.client)).size} {new Set(review.map(row=>row.client)).size===1?'client':'clients'}</div>}
        {[...new Set(review.map(row=>row.client))].map(client=>{const rows=review.filter(row=>row.client===client);const roles=[...new Set(rows.map(fileRole))];return <section className="ig-confirm-client" key={client}><header><Folder size={16}/><ClientLabel name={client}/><small>{rows.length} {rows.length===1?'file':'files'}</small></header><div>{roles.map(role=>{const typed=rows.filter(row=>fileRole(row)===role);const Icon=mediaRoleIcon(typed[0].name,typed[0].role);return <section className="ig-confirm-media-type" key={role}><header><span className="ig-media-role-chip"><Icon size={13} aria-hidden="true"/>{role}</span><small>{typed.length}</small></header><ul>{typed.map((row,index)=><li key={`${row.file_id}-${index}`} title={row.name}>{row.name}</li>)}</ul></section>;})}</div></section>;})}
        {!filingCount&&<div className="ig-confirm-empty"><Folder size={21}/><strong>Nothing ready to organise yet</strong><span>Assign media to an available client, then review it here.</span></div>}
        {unassigned>0&&<p className="ig-confirm-later">{unassigned} {unassigned===1?'file has':'files have'} no client yet and will stay in the project inbox for later.</p>}
        {(issues.length>0||conflicts.length>0)&&<div className="ig-confirm-issues"><h3><CircleAlert size={15}/> Check these files</h3>{review.filter(row=>row.issue||row.collision).map((row,index)=><p key={`${row.file_id}-${index}`}><strong>{row.name}</strong><span>{row.issue||'A file with this name already exists. Pepper will choose an available name.'}</span></p>)}{conflicts.length>0&&<label><input type="checkbox" checked={reviewedConflicts} onChange={event=>setReviewedConflicts(event.target.checked)}/> Use available names for matching files</label>}</div>}
        {filingCount>0&&<p className="ig-confirm-safe"><ShieldCheck size={14}/> Original source media stays untouched.</p>}
      </div>}
      <footer className="ig-confirm-actions">{editingBusy&&progressBar}<button className="ig-button ig-back" disabled={editingBusy} onClick={()=>setConfirmationOpen(false)}>Back to group</button><button className="ig-button ig-primary" disabled={editingBusy||saveState!=="saved"||!review||filingCount===0||issues.length>0||(conflicts.length>0&&!reviewedConflicts)} onClick={()=>void fileMedia()}>{editingBusy?<><LoaderCircle className="ig-spin" size={15}/> Organising…</>:<><FolderInput size={15}/> Confirm &amp; organise {filingCount} {filingCount===1?'file':'files'}</>}</button></footer>
    </section></div>}
    <footer className="ig-footer"><span className={`ig-footer-summary ${busy||copyActive?'working':''}`}>{busy||copyActive?progressBar:summary}</span><div>{step===1&&pendingIngestSources(staged,manifest.files).length>0&&manifest.files.length>0&&!copyActive&&<button className="ig-button" disabled={!canLeave} onClick={()=>go(2)}>Group copied media<ArrowRight size={14}/></button>}{step > 1 && <button className="ig-button ig-back" disabled={!canLeave} onClick={() => go(1)}><ArrowLeft size={14}/> Collect</button>}{copyActive&&(lease.collecting||operation.current)&&<button className="ig-button" disabled={stopping} onClick={()=>void invoke('ingest_stop',{projectRoot}).then(()=>setStopping(true)).catch(e=>setError(String(e)))}>{stopping?'Stopping after current file...':'Stop after current file'}</button>}{step === 1 && pendingIngestSources(staged,manifest.files).length > 0 && !copyActive ? <button className="ig-button ig-primary" disabled={readOnly || !planReady || saveState !== "saved" || videosNeedType > 0} onClick={() => void collect()}><Copy size={15}/>{busy ? "Copying…" : "Copy to project"}</button> : step === 1 ? <button className="ig-button ig-primary" disabled={readOnly || !canLeave || !canAdvance(step)} onClick={() => go(2)}>Group media<ArrowRight size={14}/></button> : manifest.files.some(file=>file.status!=="Filed") ? <button className="ig-button ig-primary" disabled={readOnly||!canLeave||!clientsChecked} onClick={()=>go(4)}><Check size={15}/> Review and organise</button> : <button className="ig-button ig-primary" disabled={!canLeave} onClick={onBack}>Return to production<ArrowRight size={14}/></button>}</div></footer>
  </main>;
}
