import { HelpLink } from "./Help";
import {computerDisplayName,type ComputerNameMap} from "./computerNames";
import type { RecordingMetadata } from './recordingGroups';
import type { NotificationActivity } from "./notificationActivity";
import { useLayoutEffect, useMemo, useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { ArrowLeft, ArrowRight, Check, CheckCheck, CircleAlert,  Folder, FolderInput, LoaderCircle, Plus, ShieldCheck, X } from "lucide-react";
import type { CreateIngestClient } from "./NewIngestClient";
import type { WorkspaceClientType } from "./workspaceTypes";

import { GroupWorkspace } from "./GroupWorkspace";
import "./IngestWorkspace.css";
import { ClientLabel, parseClientLabel } from "./ClientLabel";
import { MediaSourceBrowser } from "./MediaSourceBrowser";
import { defaultRole, mediaKind, mediaRoleIcon, type SourceMedia } from "./MediaTypes";
import {IngestProgressBar} from "./IngestProgressBar";
import {type Transfer,advanceCollectProgress,emptyCollectProgress,normalizeIngestPath,copySessionActive,currentFilePercent,overallCopiedPercent} from "./ingestProgress";
import { pendingIngestSources } from "./pendingIngestSources";
import {visibleIngestSources, type CopySession} from "./ingestSources";
import { IngestEject } from "./IngestEject";

import "./ImportSelection.css";

type IngestFile = { id:string; batch_id:string; collected_at:string|null; newly_collected:boolean; name:string; source:string; source_name:string; relative_path:string; inbox_path:string; role:string; size:number; sha256:string; source_modified:string|null; source_created:string|null; recording_metadata?:RecordingMetadata|null; timestamp_warning:string|null; status:string; group_id?:string|null; group_name:string|null; client:string|null; clients:string[]; client_paths:string[]; destinations:string[]; duplicate_of:string|null; counterpart_id:string|null };
type Manifest = { schema_version:number; files:IngestFile[]; reviewed_groups:string[]; pending_organise?:string[] };
type Client = { name:string; path:string; status:string; client_type?:string|null; sponsored?:boolean };
type Lease = { locked:boolean; writing?:boolean; owner:string|null; stale:boolean; own?:boolean; collecting?:boolean; stopping?:boolean };
type SourcePlan = {revision:string;sources:SourceMedia[]};
type FailedEdit={ids:string[];role:string|null;paths:string[]|null;share:boolean;message:string};
type Progress = { transfers?:Transfer[]; updated_at:string; project_root:string; phase:string; source:string; completed:number; total:number; bytes_copied:number; file_size:number; completed_sources:string[] };
type ReviewDestination = { file_id:string; name:string; role:string; client:string; destination:string; collision:boolean; issue:string|null };
type StagedSource = SourceMedia;
const versionKey=(path:string,size:number,modified?:string|null)=>JSON.stringify([normalizeIngestPath(path),size,modified]);
function unfinishedReview(manifest:Manifest){
  const pending=new Set(manifest.pending_organise);
  return manifest.files.filter(file=>file.status==='Verified'&&pending.has(file.id)).map(file=>file.id);
}
const blank:Manifest = { schema_version:1, files:[], reviewed_groups:[] };
const basename = (path:string) => path.split(/[\\/]/).filter(Boolean).pop() || path;
const fileClients = (file:IngestFile) => file.clients?.length ? file.clients : file.client ? [file.client] : [];
const fileRole = (row:ReviewDestination) => ({"Raw audio":"Raw Audio","Clean audio":"Clean Audio","Music":"Music","Proxy video":"Proxy Video","Full-resolution video":"Full-Res Video",Stills:"Stills",Graphics:"Graphics",Stock:"Stock",Miscellaneous:"Misc"} as Record<string,string>)[row.role] || "Media";
export function IngestWorkspace({visible=true,onOrganised,onBackgroundError,computerNames,currentMachine,projectRoot, projectTitle, clients, onBack, onCreateClient, clientTypes, defaultClientType, onActivityChange}:{computerNames:ComputerNameMap;currentMachine:string;projectRoot:string; projectTitle:string; clients:Client[]; onBack:()=>void; onCreateClient:CreateIngestClient; clientTypes:WorkspaceClientType[]; defaultClientType:string; visible?:boolean;onOrganised?:()=>void;onBackgroundError?:(error:string)=>void;onActivityChange?:(root:string,activity:NotificationActivity|null)=>void}) {
  const [manifest, setManifest] = useState<Manifest>(blank);
  const manifestRef = useRef(manifest);
  const [focus,setFocus]=useState<{ids:string[];client:string}|null>(null);
  const [move,setMove]=useState<{file:IngestFile;role:string}|null>(null);
  const [remove,setRemove]=useState<string[]>([]);
  const [staged, setStaged] = useState<StagedSource[]>([]);
  const [resolvingSources,setResolvingSources] = useState(false);
  const [busy, setBusy] = useState(false), [loaded, setLoaded] = useState(false), [error, setError] = useState("");
  const [failedEdits,setFailedEdits]=useState<FailedEdit[]>([]);
  const [offline,setOffline]=useState(false);
  const [refreshFailure,setRefreshFailure]=useState("");
  const [editProgress,setEditProgress]=useState<{version:number;phase:string;name?:string;completed:number;total:number}|null>(null);
  const [editResult,setEditResult]=useState<string|null>(null);
  useEffect(()=>{
    if(!editResult)return;
    const timer=window.setTimeout(()=>setEditResult(null),3000);
    return ()=>window.clearTimeout(timer);
  },[editResult]);
  const [saveState, setSaveState] = useState<"saved"|"saving">("saved");
  const [lease, setLease] = useState<Lease>({locked:false, owner:null, stale:false});
  const operation=useRef(false);
  const operationEpoch=useRef(0);
  const operationStarted=useRef(0);
  const nextBatch=useRef<SourceMedia[]>([]);
  const stopRequested=useRef(false);
  const collectPlan=useRef<SourceMedia[]>([]);
  const collectProgress=useRef(emptyCollectProgress());
  const [filing,setFiling]=useState<{phase:string;name:string;completed:number;total:number;percent:number|null}|null>(null);
  const [progress, setProgress] = useState<Progress|null>(null);
  const [copySession,setCopySession]=useState<CopySession|null>(null);
  const [stopping,setStopping]=useState(false);
  const [planWriting,setPlanWriting]=useState(false);
  const [organising,setOrganising]=useState(false);
  const [planReady,setPlanReady]=useState(false);
  const planRevision=useRef("");
  const stagedRef=useRef(staged);stagedRef.current=staged;
  const planSaving=useRef(false);
  const copyActive=busy||copySessionActive(lease,progress);
  const [recovering,setRecovering]=useState(false);
  const [resumeIds,setResumeIds]=useState<Set<string>|null>(null);
  const unfinished=useMemo(()=>unfinishedReview(manifest),[manifest]);
  const editingBusy=organising||recovering;
  const writerLocked=lease.locked&&!lease.collecting;
  const [review, setReview] = useState<ReviewDestination[]|null>(null), [reviewedConflicts, setReviewedConflicts] = useState(false);
  const [confirmationOpen,setConfirmationOpen]=useState(false);
  const active=busy||editingBusy||Boolean(lease.own&&lease.collecting)||saveState==="saving"||resolvingSources||planWriting;
  const backgroundError=useRef("");
  useEffect(()=>{
    if(!visible&&error&&backgroundError.current!==error)onBackgroundError?.(error);
    backgroundError.current=error;
  },[visible,error,onBackgroundError]);

  const [validClientPaths,setValidClientPaths]=useState<string[]>([]);
  const [clientsChecked,setClientsChecked]=useState(false);
  const [sourceBrowser, setSourceBrowser] = useState(false), [filedNotice, setFiledNotice] = useState(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve()), saveVersion = useRef(0), live = useRef(true);
  const manifestSignature = useRef("");
  const updateManifest = (next:Manifest) => {
    const signature = JSON.stringify(next);
    if (signature === manifestSignature.current) return;
    manifestSignature.current = signature;
    manifestRef.current = next;
    setManifest(next);
  };
  const load = async () => { const next = await invoke<Manifest>("ingest_load", {projectRoot}); if (live.current) updateManifest(next); return next; };
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, [projectRoot]);
  useEffect(() => {
    let active = true;
    const poll = async () => {
      const ownOperation=operation.current, epoch=operationEpoch.current,pollSaveVersion=saveVersion.current;
      try {
        const [leaseResult,progressResult,manifestResult,planResult,sessionResult]=await Promise.allSettled([invoke<Lease>('ingest_lease_status',{projectRoot}),invoke<Progress|null>('ingest_progress',{projectRoot}),invoke<Manifest>('ingest_load',{projectRoot}),invoke<SourcePlan>('ingest_source_plan',{projectRoot}),invoke<CopySession|null>('ingest_copy_session',{projectRoot})]);
        if(!active||epoch!==operationEpoch.current)return;
        if(manifestResult.status==='rejected'||planResult.status==='rejected'||leaseResult.status==='rejected'){
          const reason=manifestResult.status==='rejected'?String(manifestResult.reason):'';
          setRefreshFailure(reason.includes('Waiting for current shared ingest state')?'':reason);
          setOffline(true);
          return;
        }
        setRefreshFailure("");setOffline(false);
        setLoaded(true);
        const session=sessionResult.status==='fulfilled'?sessionResult.value:null;
        setCopySession(previous=>JSON.stringify(previous)===JSON.stringify(session)?previous:session);
        if(manifestResult.status==='fulfilled'&&saveVersion.current===pollSaveVersion&&saveStatus.current==='saved'&&!filingActive.current)updateManifest(manifestResult.value);
        const nextLease=leaseResult.value,nextProgress=progressResult.status==='fulfilled'?progressResult.value:null;
        setLease(previous=>JSON.stringify(previous)===JSON.stringify(nextLease)?previous:nextLease);
        setStopping(Boolean((ownOperation&&stopRequested.current)||(nextLease.collecting&&nextLease.stopping)));
        if(planResult.status==='fulfilled'&&!filingActive.current&&!planSaving.current&&saveVersion.current===pollSaveVersion&&saveStatus.current==='saved'){
          const plan=planResult.value;
          if(plan.revision!==planRevision.current)acceptPlan(plan);
          setPlanReady(true);
        }
        if(ownOperation&&(!nextProgress||!Number.isFinite(Date.parse(nextProgress.updated_at))||Date.parse(nextProgress.updated_at)<operationStarted.current))return;
        if(ownOperation&&nextProgress){
          const aggregate=advanceCollectProgress(collectProgress.current,collectPlan.current,nextProgress);
          collectProgress.current=aggregate;
          setProgress({...nextProgress,completed_sources:aggregate.completed});
        }else setProgress(previous=>JSON.stringify(previous)===JSON.stringify(nextProgress)?previous:nextProgress);
      }catch{if(active&&epoch===operationEpoch.current)setOffline(true);}
    };
    let polling=false;const refresh=async()=>{if(polling)return;polling=true;try{await poll();}finally{polling=false;}};
    void refresh();const timer=window.setInterval(()=>void refresh(),750);
    return()=>{active=false;window.clearInterval(timer);};
  },[projectRoot,busy]);

  const saveStatus=useRef(saveState);saveStatus.current=saveState;
  const filingActive=useRef(editingBusy);filingActive.current=editingBusy;
  const readOnly = offline || editingBusy || writerLocked || !loaded || !planReady || resolvingSources || planWriting;
  const acceptPlan=(plan:SourcePlan)=>{
    planRevision.current=plan.revision;
    stagedRef.current=plan.sources;
    setStaged(plan.sources);
  };
  const relativePath = (path:string) => { const prefix = projectRoot.replace(/[\\/]+$/, ""); return path.toLowerCase().startsWith(prefix.toLowerCase() + "\\") || path.toLowerCase().startsWith(prefix.toLowerCase() + "/") ? path.slice(prefix.length + 1).replace(/\\/g, "/") : path; };
  const clientSignature=JSON.stringify(clients.filter(client=>client.status!=="Not a client"&&(client.client_type||parseClientLabel(client.name).type)).map(client=>client.path));
  useEffect(()=>{
    if(!visible)return;
    let active=true;setClientsChecked(false);
    const paths=JSON.parse(clientSignature) as string[];
    void invoke<string[]>('media_valid_client_paths',{paths}).then(valid=>{if(active){setValidClientPaths(valid);setClientsChecked(true);}}).catch(error=>{if(active)setError(`Could not check client media folders: ${String(error)}`);});
    return()=>{active=false;};
  },[clientSignature,projectRoot,visible]);
  const clientOptions=useMemo(()=>clients.filter(client=>validClientPaths.includes(client.path)&&(client.client_type||parseClientLabel(client.name).type)).map(client=>({...client,path:relativePath(client.path)})),[clients,validClientPaths,projectRoot]);
  // Unassigned arrivals during a copy cannot change the open filing preview.
  const reviewKey=useMemo(()=>confirmationOpen&&JSON.stringify([
    manifest.files.filter(file=>file.status==="Verified"&&fileClients(file).length)
      .map(file=>[file.id,file.role,file.name,file.sha256,file.inbox_path,file.size,file.client,file.clients,file.client_paths,file.destinations]),
    clientOptions.map(client=>client.path)
  ]),[confirmationOpen,manifest.files,clientOptions]);
  useEffect(() => {
    if (!confirmationOpen || editingBusy || !loaded || !clientsChecked || saveState !== "saved") return;

    let active = true; setReview(null);setReviewedConflicts(false);
    void queue.current.then(() => invoke<ReviewDestination[]>("ingest_preview_filing", {projectRoot,eligibleClientPaths:clientOptions.map(client=>client.path)})).then(rows => { if (active) {setReview(resumeIds?rows.filter(row=>resumeIds.has(row.file_id)):rows);} }).catch(e => { if (active) {setError(String(e));setReview([]);} });
    return () => { active = false; };
  }, [confirmationOpen, editingBusy, loaded, projectRoot, reviewKey, saveState, clientsChecked, validClientPaths, resumeIds]);

  const assignedPaths=(file:IngestFile)=>file.client_paths?.length?file.client_paths:fileClients(file);
  const availablePaths=new Set(clientOptions.map(client=>client.path));
  const unassigned = manifest.files.filter(file=>file.status!=='Filed'&&!assignedPaths(file).some(path=>availablePaths.has(path))).length;
  const issues = review?.filter(r => r.issue) || [];
  const conflicts = review?.filter(r => r.collision) || [];
  const filingCount = new Set((review || []).map(r => r.file_id)).size;
  const editsSettled = saveState === "saved" && !editingBusy;
  const collect = async (sources:SourceMedia[],batch:SourceMedia[]) => {
    if(operation.current || !planReady || !batch.length)return;
    nextBatch.current=[];
    stopRequested.current=false;
    collectPlan.current=batch;
    collectProgress.current={...emptyCollectProgress(),total:batch.length};
    operationStarted.current=Date.now();
    operation.current=true; operationEpoch.current++; setBusy(true);setFiledNotice(false);
    setProgress(null);setCopySession(null);setError("");
    planSaving.current=true;setPlanWriting(true);
    try {
      await queue.current;
      const plan=await invoke<SourcePlan>('ingest_stage_sources',{projectRoot,revision:planRevision.current,sources});
      operationEpoch.current++;
      acceptPlan(plan);
      planSaving.current=false;setPlanWriting(false);
      while(batch.length&&!stopRequested.current){
        const stopped=await invoke<boolean>("ingest_collect",{projectRoot,sources:batch.map(s=>s.path)});
        // An addition can still be saving when the previous copy finishes.
        let tail;
        do {tail=queue.current;await tail;} while(tail!==queue.current);
        if(stopped||stopRequested.current||!nextBatch.current.length)break;
        batch=nextBatch.current;
        nextBatch.current=[];
        collectPlan.current=batch;
        collectProgress.current={...emptyCollectProgress(),total:batch.length};
        operationStarted.current=Date.now();
        operationEpoch.current++;
        setProgress(null);setCopySession(null);
      }
    } catch(e){
      setError(/os error (53|54|59|64|121|1231|1232)\b/.test(String(e))
        ?"Connection lost. Verified files are saved. Reconnect and resume the import. "+String(e)
        :String(e));
    }
    finally {
      planSaving.current=false;setPlanWriting(false);
      operationEpoch.current++;operation.current=false;setLease({locked:false,owner:null,stale:false});
      setBusy(false);setStopping(false);
      const version=saveVersion.current;
      try{
        const next=await invoke<Manifest>("ingest_load",{projectRoot});
        if(live.current&&saveStatus.current==="saved"&&version===saveVersion.current)updateManifest(next);
      }catch(e){setError(String(e));}
    }
  };
  const canAdd=!readOnly&&editsSettled&&!stopping&&(!copyActive||operation.current);
  const addSources=(files:SourceMedia[])=>{
    if(!planReady||planSaving.current||(!operation.current&&copyActive&&lease.collecting&&!lease.own)){
      setError("The import changed. Try adding media again.");return;
    }
    const importing=operation.current;
    const seen=new Set(importing?stagedRef.current.map(s=>normalizeIngestPath(s.path)):[]);
    const batch=pendingIngestSources(files,manifestRef.current.files).filter(file=>{
      const key=normalizeIngestPath(file.path);
      if(seen.has(key))return false;
      seen.add(key);return true;
    });
    if(!batch.length){setError("These files are already queued or imported.");return;}
    if(importing){
      planSaving.current=true;setPlanWriting(true);setError("");
      queue.current=queue.current.then(async()=>{
        try{
          const plan=await invoke<SourcePlan>("ingest_stage_sources",{
            projectRoot,revision:planRevision.current,sources:[...stagedRef.current,...batch]
          });
          operationEpoch.current++;
          acceptPlan(plan);
          const accepted=await invoke<boolean>("ingest_collect",{projectRoot,sources:batch.map(s=>s.path),append:true});
          if(accepted){
            collectPlan.current=[...collectPlan.current,...batch];
            collectProgress.current={...collectProgress.current,total:collectPlan.current.length,percent:0};
          }else nextBatch.current.push(...batch);
        }catch(e){setError("Could not queue media. "+String(e));}
        finally{planSaving.current=false;setPlanWriting(false);}
      });
    }else{
      const sources=[...stagedRef.current.filter(s=>!seen.has(normalizeIngestPath(s.path))),...batch];
      void collect(sources,batch);
    }
    const client=batch[0].assignment?.names[0];
    if(client)setFocus({client,ids:[]});
  };
  useEffect(()=>{
    if(!visible)return;
    const drop=async(e:Event)=>{
      const paths=(e as CustomEvent<string[]>).detail;
      if(move||remove.length||!Array.isArray(paths)||!canAdd||confirmationOpen||sourceBrowser)return;
      setResolvingSources(true);
      try{
        const files=await invoke<Omit<SourceMedia,'role'>[]>('media_resolve_files',{paths});
        if(!files.length)setError("No supported media found.");
        else addSources(files.map(file=>({...file,role:defaultRole(file.path)})));
      }catch(e){setError(String(e));}finally{setResolvingSources(false);}
    };
    window.addEventListener("pepper-ingest-drop",drop);
    return()=>window.removeEventListener("pepper-ingest-drop",drop);
  });
  const openReview=(ids?:string[])=>{
    setResumeIds(ids?new Set(ids):null);
    setReview(null);setReviewedConflicts(false);setError("");setConfirmationOpen(true);
  };
  const recoverSession=async()=>{
    if(recovering||offline||!lease.stale||!editsSettled)return;
    setRecovering(true);setError("");operationEpoch.current++;
    try{
      await invoke("ingest_recover_stale_lease",{projectRoot});
      const next=await load();
      const current=await invoke<Lease>("ingest_lease_status",{projectRoot});
      setLease(current);
      const ids=unfinishedReview(next);
      if(ids.length&&!current.locked&&!failedEdits.length)openReview(ids);
    }catch(e){setError(String(e));}
    finally{operationEpoch.current++;setRecovering(false);}
  };
  const fileMedia = async () => {
    if(readOnly || failedEdits.length || saveState!=="saved" || !review)return;
    const total=review.length;
    const onProgress=new Channel<[string,string,number,number]>();
    onProgress.onmessage=([phase,name,completed,fraction])=>{
      // A destination counts as complete only after the verified copy is recorded.
      const percent=Math.floor(100*(completed+Math.min(.99,Math.max(0,fraction)))/Math.max(1,total));
      setFiling(current=>current&&{phase,name,completed,total,percent});
    };
    setFiling({phase:'Preparing',name:'',completed:0,total,percent:null});
    setOrganising(true);setFiledNotice(false);setError("");
    try {
      await queue.current;
      const next=await invoke<Manifest>("ingest_file_review", {projectRoot,review,eligibleClientPaths:clientOptions.map(client=>client.path),onProgress});
      updateManifest(next);onOrganised?.();setFiledNotice(true);setReview(null);setConfirmationOpen(false);
    } catch(e) {
      setError(String(e));await load().catch(()=>undefined);
    } finally {
      operationEpoch.current++;setOrganising(false);setFiling(null);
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
      acceptPlan(plan);
      if(files.length)updateManifest(await invoke<Manifest>('ingest_delete_collected',{projectRoot,fileIds:files.map(file=>file.id)}));
      setReview(null);
    } catch(error) {await load().catch(()=>undefined);throw error;} finally {operationEpoch.current++;setOrganising(false);}
  };
  const sourceMachine=lease.owner?.match(/(?:^|\n)machine=([^\n]+)/)?.[1];
  const displaySources=useMemo(()=>visibleIngestSources(staged,copySession,progress,copyActive).map(file=>file.remote&&!file.source_machine?{...file,source_machine:sourceMachine}:file),[staged,copySession,progress,copyActive,sourceMachine]);
  const transfers=copyActive&&progress?(progress.transfers?.length?progress.transfers:[progress]):[];
  const copyingPath=transfers[0]?.source?normalizeIngestPath(transfers[0].source):null;
  const secondPath=transfers[1]?.source?normalizeIngestPath(transfers[1].source):null;
  const remote=copySession?.local===false;
  const pending=useMemo(()=>pendingIngestSources(staged,manifest.files),[staged,manifest.files]);
  const verified=useMemo(()=>{
    return manifest.files.map(file=>({...file,manifestId:file.id,
      id:file.source_modified&&mediaKind(file.source)?versionKey(file.source,file.size,file.source_modified):file.id}));
  },[manifest.files]);
  const {queued,files}=useMemo(()=>{
    const queued=pending.map(item=>({
      id:versionKey(item.path,item.size,item.modified),manifestId:null,source:item.path,size:item.size,
      name:item.name,inbox_path:item.path,remote,
      source_modified:item.modified??null,source_created:item.created??null,timestamp_warning:null,group_name:null,
      status:[copyingPath,secondPath].includes(normalizeIngestPath(item.path))?'Copying':copyActive?'Queued':'Paused',
      role:item.role,clients:item.assignment?.names||[],client:item.assignment?.names[0]||null,
      client_paths:item.assignment?.paths||[],destinations:[] as string[]
    }));
    return {queued,files:[...verified,...queued]};
  },[pending,verified,copyActive,copyingPath,secondPath,remote]);
  const ready=verified.some(file=>file.status==='Verified'&&assignedPaths(file).some(path=>availablePaths.has(path)));
  const awaiting=unassigned+queued.filter(file=>!file.client_paths.some(path=>availablePaths.has(path))).length;
  const remoteWriter=writerLocked&&!lease.stale&&!lease.own;
  const summary=offline?'Refreshing shared media':remoteWriter?`Updating on ${computerDisplayName(computerNames,sourceMachine)||'another PC'}`:!files.length?'Your original media stays untouched':awaiting?awaiting+' awaiting a client':ready?'Ready to organise':pending.length?'Import paused':'All media organised';
  const edit=(ids:string[],role:string|null,paths:string[]|null,share=false)=>{
    if(readOnly)return;
    const selectedIds=new Set(ids);
    const targets=files.filter(file=>selectedIds.has(file.id)).map(file=>({id:file.manifestId,path:file.source,size:file.size,modified:file.source_modified}));
    if(!targets.length)return;
    const assignment=paths?{paths,names:paths.map(path=>clientOptions.find(c=>c.path===path)?.name||path)}:null;
    const version=++saveVersion.current;
    // A newer explicit decision supersedes a failed save for the same field.
    setFailedEdits(previous=>previous.map(item=>Boolean(item.role)===Boolean(role)
      ?{...item,ids:item.ids.filter(id=>!selectedIds.has(id))}:item).filter(item=>item.ids.length));
    setEditResult(null);
    setSaveState("saving");saveStatus.current="saving";setError("");setFiledNotice(false);
    queue.current=queue.current.then(async()=>{
      try{
        const total=targets.length;
        const name=assignment?.names[0];
        const phase=!assignment?'Updating type':!name?'Unassigning':share?'Sharing with':'Assigning to';
        const onProgress=new Channel<number>();
        setEditProgress({version,phase,name,completed:0,total});
        onProgress.onmessage=completed=>setEditProgress(current=>current?.version===version?{...current,completed}:current);
        const [next,plan]=await invoke<[Manifest,SourcePlan]>("ingest_edit_media",{projectRoot,targets,role,assignment,share,onProgress});
        if(assignment&&version===saveVersion.current){
          const action=!name?'unassigned':(share?'shared with ':'assigned to ')+name;
          setEditResult(total+(total===1?' file ':' files ')+action);
        }
        updateManifest(next);acceptPlan(plan);
      }catch(e){
        const message=String(e);
        if(/os error (53|54|59|64|121|1231|1232)\b|Cannot acquire ingest session/i.test(message)){
          setFailedEdits(previous=>[...previous,{ids,role,paths,share,message}]);
        }else setError("Changes could not be saved. "+message);
      }
      finally{setEditProgress(null);if(version===saveVersion.current){saveVersion.current++;saveStatus.current="saved";setSaveState("saved");}}
    });
  };
  const retryEdits=()=>{
    const available=new Set(files.filter(f=>f.status!=="Filed"&&!f.destinations.length).map(f=>f.id));
    if(failedEdits.some(item=>item.ids.some(id=>!available.has(id))||item.paths?.some(path=>!availablePaths.has(path)))){
      setError("The media or client list changed. Check the assignments before trying again.");
      return;
    }
    const retry=failedEdits;
    setFailedEdits([]);
    for(const item of retry)edit(item.ids,item.role,item.paths,item.share);
  };
  const reclassify=async()=>{
    if(!move||readOnly)return;
    setOrganising(true);operationEpoch.current++;setError("");
    try{
      const next=await invoke<Manifest>("ingest_reclassify",{projectRoot,fileId:move.file.id,previousRole:move.file.role,role:move.role});
      updateManifest(next);
    }catch(e){setError(String(e));}finally{operationEpoch.current++;setMove(null);setOrganising(false);}
  };
  const overall=busy?collectProgress.current:null;
  const currentCopied=progress?.completed_sources.some(path=>path.replace(/\\/g,'/').toLowerCase()===progress.source.replace(/\\/g,'/').toLowerCase());
  const currentFraction=progress?.phase==='collecting'&&!currentCopied&&progress.file_size>0?Math.min(.9,progress.bytes_copied/progress.file_size*.9):0;
  const batchCopiedPercent=overallCopiedPercent(progress,copySession?.sources||[]);
  const progressValue=batchCopiedPercent!==null?batchCopiedPercent:!lease.collecting&&!operation.current?currentFilePercent(progress):progress&&progress.total>0?Math.min(100,Math.floor((progress.completed+currentFraction)/progress.total*100)):overall?.total?overall.percent:null;
  const progressPhase=progress?.phase==='complete'?'Finishing':progress?.phase==='verifying'?'Checking':progress?.phase==='metadata'?'Reading metadata':progress?.phase==='collecting'?'Copying':'Preparing';
  const progressComputer=copyActive?computerDisplayName(computerNames,copySession?.machine||sourceMachine||currentMachine):undefined;
  const progressBar=<IngestProgressBar computerName={progressComputer} label={lease.collecting||operation.current?"Overall ingest progress":"Current file copy progress"} phase={transfers.length>1?'Importing':progressPhase} name={transfers.length>1?'2 files in parallel':progress?.source?basename(progress.source):undefined} percent={progressValue} completed={progress?.completed??overall?.count??0} total={progress?.total??overall?.total??0}/>;
  const savingEdit=editProgress&&editProgress.completed===editProgress.total;
  const editPercent=editProgress&&!savingEdit?Math.floor(100*editProgress.completed/editProgress.total):null;
  const title=recovering?"Recovering media":editProgress?(savingEdit?'Saving':editProgress.phase):editingBusy?'Organising media':resolvingSources?'Finding media':'Importing media';
  const detail=filing?filing.name:editProgress?editProgress.name||'':progress?.source?basename(progress.source):'';
  const percent=filing?filing.percent:editProgress?editPercent:copyActive?progressValue:null;
  useLayoutEffect(()=>{
    onActivityChange?.(projectRoot,active?{
      id:'import:'+projectRoot,kind:'import',title,context:projectTitle,detail,percent
    }:null);
  },[onActivityChange,projectRoot,projectTitle,active,title,detail,percent]);
  if(!visible)return null;
  return <main className="ig-workspace">
    <header className="ig-heading"><button className="ig-text-button" onClick={onBack}><ArrowLeft size={15}/> Production</button><span className="ig-heading-divider"/><span className="ig-project">{projectTitle}<small title="Import media"><FolderInput size={15} aria-label="Import media"/></small></span>
      {editProgress?<IngestProgressBar label="Media edit progress" {...editProgress}
        phase={title}
        percent={editPercent}/>
         :<span className={"ig-save "+saveState} role="status">{saveState === "saving" ? <><LoaderCircle size={12} className="ig-spin"/> Saving</> : (offline||failedEdits.length>0||error)?<span className="ig-save failed">Check import</span>:<><Check size={12}/><span title={editResult||undefined}>{editResult||'Saved'}</span></>}</span>}
    </header>
    <div className="ig-body"><div className="ig-step-heading"><h1>Import media</h1><HelpLink topic="import" />
      <button className="ig-button" disabled={!canAdd} onClick={()=>setSourceBrowser(true)}><Plus size={15}/> Add media</button></div>
    {!offline&&<IngestEject computerNames={computerNames} projectRoot={projectRoot} files={manifest.files} active={copyActive} sources={displaySources} progress={progress} sessionLocal={copySession?.local??!lease.locked} onError={setError}/>}
    {offline&&<div className="ig-alert" role="alert"><CircleAlert size={16}/><span>{refreshFailure||"Waiting for the latest shared media. Retrying..."}</span></div>}
    {failedEdits.length>0&&<div className="ig-alert" role="alert"><CircleAlert size={16}/>
      <span title={failedEdits[0].message}>Could not confirm {failedEdits.length===1?'the last edit':failedEdits.length+' edits'}. Check the current assignments before retrying.</span>
      <button className="ig-button" disabled={readOnly||!editsSettled} onClick={retryEdits}>Retry save</button>
      <button className="ig-icon-button" aria-label="Dismiss failed edits" onClick={()=>setFailedEdits([])}><X size={14}/></button>
    </div>}
    {error && !confirmationOpen && <div className="ig-alert" role="alert"><CircleAlert size={16}/><span>{error}</span><button className="ig-icon-button" aria-label="Dismiss error" onClick={() => setError("")}><X size={14}/></button></div>}

    {!offline && lease.stale && !operation.current && <div className="ig-alert">
      <ShieldCheck size={16}/><span>{lease.collecting?"Inactive import session":unfinished.length?"Organise interrupted":"Inactive session"}
        <details><summary>Session details</summary><pre>{lease.owner}</pre></details>
      </span>
      <button className="ig-button" disabled={!editsSettled||planWriting||resolvingSources} onClick={()=>void recoverSession()}>
        {recovering?"Recovering?":unfinished.length&&!lease.collecting?"Recover and review":"Recover session"}
      </button>
    </div>}
    {!offline&&!lease.stale&&!lease.writing&&!writerLocked&&!editingBusy&&unfinished.length>0&&<div className="ig-alert">
      <ShieldCheck size={16}/><span>Organise interrupted ? {unfinished.length} {unfinished.length===1?"file":"files"} remaining</span>
      <button className="ig-button" disabled={readOnly||!editsSettled||failedEdits.length>0||!clientsChecked} onClick={()=>openReview(unfinished)}>Resume Organise</button>
    </div>}
    {offline ? null : !loaded ? <div className="ig-loading"><LoaderCircle className="ig-spin" size={20}/> Opening your media…</div> : <>
    {resolvingSources&&<p className="ig-quiet-note">Finding media…</p>}
    {filedNotice&&<div className="ig-success ig-group-filed-notice"><CheckCheck size={17}/> Media organised</div>}
    <GroupWorkspace projectRoot={projectRoot} files={files} clients={clientOptions} disabled={readOnly}
      focus={focus} onAssign={(ids,paths,share)=>edit(ids,null,paths,share)}
      onType={(ids,role)=>edit(ids,role,null)}
      onMove={(id,role)=>{const file=verified.find(f=>f.id===id);if(file)setMove({file:{...file,id:file.manifestId},role});}}
      onRemove={copyActive||!editsSettled?undefined:setRemove}
      onCreateClient={onCreateClient} clientTypes={clientTypes} defaultClientType={defaultClientType}/>
    </>}
    </div>
    {sourceBrowser && <MediaSourceBrowser clients={clientOptions} projectRoot={projectRoot} onAdd={addSources} onClose={() => setSourceBrowser(false)}/>}
    {(move||remove.length>0)&&<div className="ig-confirm-backdrop"><section className="ig-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="change-title">
      <header className="ig-confirm-heading"><div><h2 id="change-title">{move?'Change organised media type?':'Remove from import?'}</h2>
      <p>{move?move.file.name+' will move from '+move.file.role+' to '+move.role+' in all assigned client folders. Premiere links may break and need relinking.':'Remove '+remove.length+' selected '+(remove.length===1?'item and its project inbox copy.':'items and their project inbox copies.')+' Original files stay untouched.'}</p></div></header>
      <footer className="ig-confirm-actions"><button className="ig-button" disabled={editingBusy} onClick={()=>{setMove(null);setRemove([]);}}>Cancel</button>
      <button className="ig-button ig-primary" disabled={readOnly||!editsSettled} onClick={()=>move?void reclassify():void deleteCollected(remove).catch(e=>setError(String(e))).finally(()=>setRemove([]))}>{move?'Move media':'Remove'}</button></footer>
    </section></div>}
    {confirmationOpen&&<div className="ig-confirm-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget&&!editingBusy)setConfirmationOpen(false);}}><section className="ig-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="ig-confirm-title"><header className="ig-confirm-heading"><div><span>FINAL CHECK</span><h2 id="ig-confirm-title">{resumeIds?"Resume Organise":"Are these assignments correct?"}</h2><p>{resumeIds?"Review the remaining files. Completed files stay in their client folders.":"Review where the selected media will go before Pepper organises it into client folders."}</p></div><HelpLink topic="organise" /><button className="ig-icon-button" aria-label="Close confirmation" disabled={editingBusy} onClick={()=>setConfirmationOpen(false)}><X size={17}/></button></header>
      {error&&<div className="ig-alert ig-confirm-error" role="alert"><CircleAlert size={15}/><span>{error}</span><button className="ig-icon-button" aria-label="Dismiss error" onClick={()=>setError("")}><X size={13}/></button></div>}
      {review===null?<div className="ig-confirm-loading"><LoaderCircle className="ig-spin" size={17}/>{clientsChecked?"Checking your selections…":"Checking client folders…"}</div>:<div className="ig-confirm-content">
        {filingCount>0&&<div className="ig-confirm-summary">{filingCount} {filingCount===1?'file':'files'} across {new Set(review.map(row=>row.client)).size} {new Set(review.map(row=>row.client)).size===1?'client':'clients'}</div>}
        {[...new Set(review.map(row=>row.client))].map(client=>{const rows=review.filter(row=>row.client===client);const roles=[...new Set(rows.map(fileRole))];const matches=clientOptions.filter(option=>option.name===client);const target=matches.length===1?matches[0]:undefined;return <section className="ig-confirm-client" key={client}><header><Folder size={16}/><ClientLabel name={client} type={target?.client_type} sponsored={target?.sponsored}/><small>{rows.length} {rows.length===1?'file':'files'}</small></header><div>{roles.map(role=>{const typed=rows.filter(row=>fileRole(row)===role);const Icon=mediaRoleIcon(typed[0].name,typed[0].role);return <section className="ig-confirm-media-type" key={role}><header><button className="ig-media-role-chip ig-review-edit" title="Edit media type" disabled={editingBusy} onClick={()=>{
          setFocus({client,ids:verified.filter(f=>typed.some(r=>r.file_id===f.manifestId)).map(f=>f.id)});
          setConfirmationOpen(false);
        }}><Icon size={13} aria-hidden="true"/>{role}</button><small>{typed.length}</small></header><ul>{typed.map((row,index)=><li key={`${row.file_id}-${index}`} title={row.name}>{row.name}</li>)}</ul></section>;})}</div></section>;})}
        {!filingCount&&<div className="ig-confirm-empty"><Folder size={21}/><strong>Nothing ready to organise yet</strong><span>Assign media to an available client, then review it here.</span></div>}
        {queued.length>0&&<p className="ig-confirm-later">{queued.length} still awaiting verification. Only verified files are included.</p>}
        {unassigned>0&&<p className="ig-confirm-later">{unassigned} {unassigned===1?'file has':'files have'} no client yet and will stay in the project inbox for later.</p>}
        {(issues.length>0||conflicts.length>0)&&<div className="ig-confirm-issues"><h3><CircleAlert size={15}/> Check these files</h3>{review.filter(row=>row.issue||row.collision).map((row,index)=><p key={`${row.file_id}-${index}`}><strong>{row.name}</strong><span>{row.issue||'A file with this name already exists. Pepper will choose an available name.'}</span></p>)}{conflicts.length>0&&<label><input type="checkbox" checked={reviewedConflicts} onChange={event=>setReviewedConflicts(event.target.checked)}/> Use available names for matching files</label>}</div>}
        {filingCount>0&&<p className="ig-confirm-safe"><ShieldCheck size={14}/> Original source media stays untouched.</p>}
      </div>}
      <footer className="ig-confirm-actions">{filing&&<IngestProgressBar label="Organising progress" {...filing}/>}{editingBusy?<button className="ig-button ig-back" onClick={onBack}>Production</button>:<button className="ig-button ig-back" onClick={()=>setConfirmationOpen(false)}>Back to import</button>}<button className="ig-button ig-primary" disabled={readOnly||failedEdits.length>0||saveState!=="saved"||!review||filingCount===0||issues.length>0||(conflicts.length>0&&!reviewedConflicts)} onClick={()=>void fileMedia()}>{editingBusy?<><LoaderCircle className="ig-spin" size={15}/> Organising…</>:<><FolderInput size={15}/> Confirm &amp; organise {filingCount} {filingCount===1?'file':'files'}</>}</button></footer>
    </section></div>}
    <footer className="ig-footer"><span className={`ig-footer-summary ${busy||copyActive?'working':''}`}>{busy||copyActive?progressBar:summary}</span><div>{copyActive&&(lease.collecting||operation.current)&&<button className="ig-button" disabled={stopping||offline&&!operation.current} onClick={()=>{stopRequested.current=true;setStopping(true);void invoke('ingest_stop',{projectRoot}).catch(e=>{stopRequested.current=false;setStopping(false);setError(String(e));});}}>{stopping?'Stopping after active files...':transfers.length>1?'Stop after active files':'Stop after current file'}</button>}{pending.length>0&&!offline&&!writerLocked&&!copyActive&&<button className="ig-button" disabled={readOnly||!editsSettled} onClick={()=>void collect(staged,pending)}>Resume import</button>}
      {files.some(file=>file.status!=="Filed")?<><HelpLink topic="organise" /><button className="ig-button ig-primary" disabled={readOnly||!editsSettled||failedEdits.length>0||!clientsChecked||!ready} onClick={()=>openReview()}><Check size={15}/> Review and organise</button></>:<button className="ig-button ig-primary" disabled={!editsSettled||copyActive} onClick={onBack}>Return to production<ArrowRight size={14}/></button>}</div></footer>
  </main>;
}
