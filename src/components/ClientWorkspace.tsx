import type { usePublishApproval } from './usePublishApproval';
import { ArrowUpRight, CheckCheck, CircleAlert, CircleCheck, Copy, FolderOpen, LoaderCircle, Scissors } from 'lucide-react';
import { ThumbnailEditor } from '../thumbnail/Editor';
import { HelpLink } from "./Help";
import type { ClientIdentity } from './clientIdentity';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Send, Video, HardDrive, Clapperboard } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { RetainedView } from './RetainedView';
import { ClientFiles, type FileContextMenu } from './ClientFiles';
import { SourceMediaPreview } from './SourceMediaPreview';
import { parseClientLabel } from './ClientLabel';
import './ClientWorkspace.css';
import { StudioPanel } from './StudioPanel';
import { TakeHomePackage } from './TakeHomePackage';
import { ClientClips } from './ClientClips';
import { useClientClips, type ClientClip } from './useClientClips';
import { isVideoCallHuddle } from './gangPreview';
import { approvalsEnabled, outputEnabled, studioSessionApplies, typeByIdOrSuffix } from './workspaceRecipes';
import type { WorkspaceConfig, WorkspaceProfile } from './workspaceTypes';
import { LOCAL_APPROVAL_MODE_DETAIL, LOCAL_APPROVAL_MODE_TITLE } from '../localApproval';

type Stage = 'studio' | 'files' | 'review' | 'thumbnail' | 'drive';
const studioRequestsHandled = new Map<string, number>();

export function ClientWorkspace({approval,expansion,latestSelected,driveRequest=0,projectTemplates,sponsored,clean,thumbnailRequest,onDelivered,onRetryingChange,onIdentitySaved,identity, projectRoot,clientPath,exporting,reviewDefault,hasApprovals,finalPath,mainPublished=false,publishDisabled=false,clipPublishStates,onPublishClip,clientType,huddleTemplate,studioRequest=0,advancedMode=false,workspaceConfig=null,projectProfile=null,approvalEligible,children,onContextMenu,frameIoConfigured=true,latestApprovalPath=null,onCopyApprovalPath,onOpenApprovalFolder}:{approval:ReturnType<typeof usePublishApproval>;expansion:number;latestSelected:boolean;driveRequest?:number;projectTemplates?:Record<string,string>;sponsored?:boolean;clean?:{version:number;filename:string;relative_path:string;size?:number|null;added_at:string};thumbnailRequest?:number;onDelivered?:()=>void;onRetryingChange?:(retrying:boolean)=>void;projectRoot:string;clientPath:string;identity?:ClientIdentity|null; onIdentitySaved:(path:string,identity:ClientIdentity)=>void;exporting:boolean;reviewDefault:boolean;hasApprovals:boolean;finalPath?:string|null;mainPublished?:boolean;publishDisabled?:boolean;clipPublishStates:Record<string,"Queued"|"Publishing">;onPublishClip:(clip:ClientClip)=>Promise<void>;clientType?:string|null;huddleTemplate?:string|null;studioRequest?:number;advancedMode?:boolean;workspaceConfig?:WorkspaceConfig|null;projectProfile?:WorkspaceProfile|null;approvalEligible?:boolean;children:(approvalAction:ReactNode)=>ReactNode;onContextMenu:FileContextMenu;frameIoConfigured?:boolean;latestApprovalPath?:string|null;onCopyApprovalPath?:()=>void;onOpenApprovalFolder?:()=>void}){
  const recipe=typeByIdOrSuffix(workspaceConfig, clientType, clientPath.split(/[\\/]/).pop());
  const showStudio=isVideoCallHuddle(clientType,huddleTemplate, studioSessionApplies(recipe, huddleTemplate));
  const type=(clientType||parseClientLabel(clientPath.split(/[\\/]/).pop()||'').type||'').toUpperCase();
  const approvalsOn = approvalEligible ?? approvalsEnabled(workspaceConfig, projectProfile, clientType, clientPath.split(/[\\/]/).pop());
  const eligible=!!identity&&(workspaceConfig ? outputEnabled(recipe, "thumbnail") : ['HUDDLE','EXHIBITOR','PRODUCT'].includes(type));
  const {native, approved, ready, canApprove, approving, approve, versionKey} = approval;
  const deliveryApproved = approvalsOn ? approved : true;
  const showThumbnail=eligible&&(import.meta.env.DEV||native===true);
  const unlocked=showThumbnail && deliveryApproved;
  const defaultTab = approvalsOn && (reviewDefault || exporting) ? 'review' : 'files';
  const deliveryPending = eligible && ready && !approved && !canApprove && !approval.error
    && (import.meta.env.DEV || native !== false);
  const deliveryAvailable = unlocked || deliveryPending;
  const openStudio = showStudio && studioRequest > (studioRequestsHandled.get(clientPath) ?? 0);
  const workflowTab: Stage | undefined = approvalsOn && exporting ? 'review'
    : unlocked ? 'thumbnail'
    : deliveryPending || (defaultTab === 'files' && showStudio) ? undefined
    : defaultTab;
  function openingTab(): Stage | undefined {
    if (advancedMode && driveRequest) return 'drive';
    if (thumbnailRequest) return deliveryAvailable ? 'thumbnail' : approvalsOn ? 'review' : 'files';
    if (openStudio) return 'studio';
    return workflowTab;
  }
  const [selectedTab, setTab] = useState(openingTab);
  const tab = (selectedTab === 'drive' && !advancedMode) || (selectedTab === 'studio' && !showStudio)
    || (selectedTab === 'thumbnail' && !deliveryAvailable) || (selectedTab === 'review' && !approvalsOn) ? defaultTab : selectedTab;
  const [driveVisited, setDriveVisited] = useState(selectedTab === 'drive');
  const lastDriveRequest = useRef(driveRequest);
  const lastThumbnailRequest = useRef(thumbnailRequest);
  const [error,setError]=useState('');const id=useId();
  const [clientFilesRevision,setClientFilesRevision]=useState(0);
  const [reviewTab,setReviewTab]=useState<'main'|'clips'>('main');
  const [localApprovalOpen,setLocalApprovalOpen]=useState(false);
  const [previousExpansion, setPreviousExpansion] = useState(expansion);
  if (previousExpansion !== expansion) {
    const next = openingTab();
    setPreviousExpansion(expansion);
    setTab(next);
    setDriveVisited(next === 'drive');
    setReviewTab('main');
  }
  const clips=useClientClips(clientPath,tab==='review');
  useEffect(()=>{if(!clips.length)setReviewTab('main');},[clips.length]);
  useLayoutEffect(() => {
    if (openStudio) {
      studioRequestsHandled.set(clientPath, studioRequest);
      setTab('studio');
    }
    if (thumbnailRequest && thumbnailRequest !== lastThumbnailRequest.current) {
      setTab(deliveryAvailable ? 'thumbnail' : approvalsOn ? 'review' : 'files');
      setReviewTab('main');
    }
    if (advancedMode && driveRequest && driveRequest !== lastDriveRequest.current) {
      setDriveVisited(true);
      setTab('drive');
    }
    lastThumbnailRequest.current = thumbnailRequest;
    lastDriveRequest.current = driveRequest;
  }, [openStudio, clientPath, studioRequest, thumbnailRequest, deliveryAvailable, advancedMode, driveRequest]);
  useLayoutEffect(() => {
    if (tab && tab !== selectedTab) setTab(current => current === selectedTab ? tab : current);
  }, [selectedTab, tab]);
  useEffect(() => {
    if (selectedTab) return;
    if (workflowTab) {
      setTab(current => current ?? workflowTab);
      return;
    }
    if (deliveryPending) return;
    let active = true;
    // Resolve the starting stage before showing either panel.
    void Promise.all([
      invoke<unknown[]>('restream_client_sessions', { clientPath }),
      invoke<unknown[]>('client_files_recordings', { projectRoot, clientPath, rawVideoOnly: true }),
    ]).then(([sessions, recordings]) => {
      if (active) setTab(current => current ?? (sessions.length && !recordings.length ? 'studio' : 'files'));
    }).catch(() => { if (active) setTab(current => current ?? 'files'); });
    return () => { active = false; };
  }, [selectedTab, workflowTab, deliveryPending, clientPath, projectRoot, expansion]);
  const stage=approvalsOn && exporting?'review':unlocked?'thumbnail':approvalsOn && reviewDefault?'review':tab==='studio'?'studio':'files';
  const [confirmKey, setConfirmKey] = useState<string>();
  const confirming = !!confirmKey && confirmKey === versionKey && !approving;
  useEffect(() => {
    setConfirmKey(undefined);
  }, [clientPath, versionKey, latestSelected, tab, reviewTab, canApprove, approved]);
  const approvalLabel = approved ? `V${clean?.version} approved` : `${approving ? 'Approving' : confirming ? 'Confirm approval of' : 'Approve'} V${clean?.version}`;
  const approvalAction = approvalsOn && ready && reviewTab==='main' && latestSelected && (
    approved ? <span className="cw-approved" role="img" title={approvalLabel} aria-label={approvalLabel}>
      <CircleCheck size={16} aria-hidden="true"/>
    </span> :
    <button type="button" className="cw-approve" title={approvalLabel} aria-label={approvalLabel}
      data-confirming={confirming} disabled={approving || !canApprove}
      onBlur={() => setConfirmKey(undefined)}
      onKeyDown={event => {
        if (event.key === 'Escape') setConfirmKey(undefined);
        if (event.repeat && event.key === 'Enter') event.preventDefault();
      }}
      onClick={() => {
        if (!confirming) return setConfirmKey(versionKey);
        setConfirmKey(undefined);
        void approve().then(success => {
          if (success && showThumbnail) setTab(current => current === 'review' ? 'thumbnail' : current);
        });
      }}>
      {approving ? <LoaderCircle className="approval-progress-spinner" size={16} aria-hidden="true"/> : confirming ? <CheckCheck size={18} aria-hidden="true"/> : <CircleCheck size={16} aria-hidden="true"/>}
    </button>
  );
  return <section className="client-workspace" data-stage={stage} data-help-topic={tab}>
    <div className="cw-help-row">
    <nav className="cw-tabs cw-stage-tabs" role="tablist" aria-label="Client workspace">
      {showStudio&&<button type="button" id={`${id}-studio`} aria-current={stage==='studio'?'step':undefined} role="tab" aria-selected={tab==='studio'} aria-controls={`${id}-studio-panel`} onClick={()=>setTab('studio')}><Video size={15}/>Studio</button>}
      <button type="button" id={`${id}-files`} aria-current={stage==='files'?'step':undefined} role="tab" aria-selected={tab==='files'} aria-controls={`${id}-files-panel`} onClick={()=>setTab('files')}><Scissors size={15}/>Editing</button>
      {approvalsOn&&<button type="button" id={`${id}-review`} aria-current={stage==='review'?'step':undefined} role="tab" aria-selected={tab==='review'} aria-controls={`${id}-review-panel`} onClick={()=>setTab('review')}><Send size={15}/>Approval</button>}
      {(showThumbnail || tab==='thumbnail')&&<button type="button" id={`${id}-thumbnail`} aria-current={stage==='thumbnail'?'step':undefined} role="tab" disabled={!unlocked} title={unlocked||!approvalsOn?undefined:'Approve the latest version to unlock Delivery'} aria-controls={`${id}-thumbnail-panel`} aria-selected={tab==='thumbnail'} onClick={()=>setTab('thumbnail')}><ArrowUpRight size={15}/>Delivery</button>}
      {advancedMode&&driveVisited&&<button type="button" id={`${id}-drive`} role="tab" aria-selected={tab==='drive'} aria-controls={`${id}-drive-panel`} onClick={()=>setTab('drive')}><HardDrive size={15}/>Drive</button>}
    </nav>
    {tab==='review'&&!frameIoConfigured&&<div className="cw-frameio-status">
      <button type="button" className="cw-frameio-status-toggle" aria-expanded={localApprovalOpen} aria-controls={`${id}-frameio-status`} onClick={()=>setLocalApprovalOpen(open=>!open)}>
        <CircleAlert size={13} aria-hidden="true"/>
        Frame.io off
      </button>
      {localApprovalOpen&&<div className="cw-frameio-status-detail" id={`${id}-frameio-status`} role="status">
        <strong>{LOCAL_APPROVAL_MODE_TITLE}</strong>
        <p>{LOCAL_APPROVAL_MODE_DETAIL}</p>
        <div className="cw-local-approval-actions">
          <button type="button" className="ghost" disabled={!latestApprovalPath} onClick={()=>onCopyApprovalPath?.()}><Copy size={13}/> Copy file path</button>
          <button type="button" className="ghost" onClick={()=>onOpenApprovalFolder?.()}><FolderOpen size={13}/> Open approval folder</button>
        </div>
      </div>}
    </div>}
    <HelpLink topic={tab ?? defaultTab} />
    </div>
    <div className="cw-panels">
      {!tab&&<div className="cw-stage-loading" role="status">Opening workspace…</div>}
      {tab==='thumbnail'&&!unlocked&&<div className="cw-stage-loading" role="status">Opening Delivery…</div>}
      {unlocked&&<RetainedView active={tab==='thumbnail'} id={`${id}-thumbnail-panel`} labelledBy={`${id}-thumbnail`}>
        {native===null ? <small>Opening Delivery...</small> : native ?
          <ThumbnailEditor onRetryingChange={onRetryingChange} clientPath={clientPath} active={tab==='thumbnail'} advanced={advancedMode} onDelivered={onDelivered} previewRequest={thumbnailRequest}/> :
          <ThumbnailEditor onRetryingChange={onRetryingChange} key={JSON.stringify([clientPath,clean?.relative_path,clean?.size,clean?.added_at])} clientPath={clientPath} active={tab==='thumbnail'} advanced={advancedMode} localClient={{projectRoot,type,identity:identity!,sponsored,clean}}/>}
      </RetainedView>}
      <RetainedView active={tab==='files'} id={`${id}-files-panel`} labelledBy={`${id}-files`}><ClientFiles active={tab==='files'} projectTemplates={projectTemplates} onIdentitySaved={onIdentitySaved} identity={identity} key={`${clientPath}/${clientFilesRevision}`} projectRoot={projectRoot} clientPath={clientPath} gangPreviewEnabled={showStudio} onContextMenu={onContextMenu}/></RetainedView>
      {approvalsOn&&<RetainedView active={tab==='review'} id={`${id}-review-panel`} labelledBy={`${id}-review`}>
        <div className="cw-help-row">
        <nav className="cw-tabs cw-child-tabs" role="tablist" aria-label="Approval views">
          <button type="button" id={`${id}-review-main`} role="tab" aria-selected={reviewTab==='main'} aria-controls={`${id}-review-main-panel`} onClick={()=>setReviewTab('main')}><Video size={14}/>Main video</button>
          {clips.length>0&&<button type="button" id={`${id}-review-clips`} role="tab" aria-selected={reviewTab==='clips'} aria-controls={`${id}-review-clips-panel`} onClick={()=>setReviewTab('clips')}><Clapperboard size={14}/>Clips</button>}
        </nav>
        </div>
        {(approval.error || error)&&hasApprovals&&<div className="cf-error" role="alert">{approval.error || error}</div>}
        <RetainedView active={reviewTab==='main'||!clips.length} id={`${id}-review-main-panel`} labelledBy={`${id}-review-main`}>
          {!hasApprovals&&finalPath?<div className="cw-final-preview" onContextMenu={event=>onContextMenu(event,'Published final',[{label:'Open file location',action:()=>{void invoke('open_file_location',{path:finalPath}).catch(error=>setError(String(error)));}}])}><header><span>Published final</span></header><SourceMediaPreview path={finalPath} name={finalPath.split(/[\\/]/).pop()}/>{error&&<div className="cf-error" role="alert">{error}</div>}</div>:children(approvalAction)}
        </RetainedView>
        {clips.length>0&&<RetainedView active={reviewTab==='clips'} id={`${id}-review-clips-panel`} labelledBy={`${id}-review-clips`}>
          <ClientClips clientPath={clientPath} approved={deliveryApproved} clips={clips} mainPublished={mainPublished} disabled={publishDisabled} publishStates={clipPublishStates} onPublish={onPublishClip}/>
        </RetainedView>}
      </RetainedView>}
      {showStudio&&<RetainedView active={tab==='studio'} id={`${id}-studio-panel`} labelledBy={`${id}-studio`}><StudioPanel refreshKey={studioRequest} clientPath={clientPath} clientName={parseClientLabel(clientPath.split(/[\\/]/).pop()||'Studio session').name} onSettings={()=>window.dispatchEvent(new CustomEvent('pepper-open-restream-settings'))}/></RetainedView>}
      {advancedMode&&<RetainedView active={tab==='drive'} id={`${id}-drive-panel`} labelledBy={`${id}-drive`}><TakeHomePackage active={tab==='drive'} projectRoot={projectRoot} clientPath={clientPath} clientName={clientPath.split(/[\\/]+/).pop()||clientPath} onFilesChanged={()=>setClientFilesRevision(value=>value+1)}/></RetainedView>}
    </div>
  </section>;
}
