import { HelpLink } from "./Help";
import type { ClientIdentity } from './clientIdentity';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { MessageSquareCheck, Files, Video, HardDrive, Clapperboard } from 'lucide-react';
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

export function ClientWorkspace({onIdentitySaved,identity, projectRoot,clientPath,exporting,reviewDefault,hasApprovals,finalPath,mainPublished=false,publishDisabled=false,clipPublishStates,onPublishClip,clientType,huddleTemplate,studioRequest=0,advancedMode=false,children,onContextMenu}:{projectRoot:string;clientPath:string;identity?:ClientIdentity|null; onIdentitySaved:(path:string,identity:ClientIdentity)=>void;exporting:boolean;reviewDefault:boolean;hasApprovals:boolean;finalPath?:string|null;mainPublished?:boolean;publishDisabled?:boolean;clipPublishStates:Record<string,"Queued"|"Publishing">;onPublishClip:(clip:ClientClip)=>Promise<void>;clientType?:string|null;huddleTemplate?:string|null;studioRequest?:number;advancedMode?:boolean;children:ReactNode;onContextMenu:FileContextMenu}){
  const showStudio=isVideoCallHuddle(clientType,huddleTemplate);
  const [tab,setTab]=useState<'review'|'files'|'studio'|'drive'>(()=>showStudio&&studioRequest?'studio':exporting||reviewDefault?'review':'files');
  const previousDefault=useRef(reviewDefault||exporting);
  const wasExporting=useRef(exporting);
  const [error,setError]=useState('');const id=useId();
  const [clientFilesRevision,setClientFilesRevision]=useState(0);
  const [reviewTab,setReviewTab]=useState<'main'|'clips'>('main');
  const clips=useClientClips(clientPath,tab==='review');
  useEffect(()=>{if(!clips.length)setReviewTab('main');},[clips.length]);
  useEffect(()=>{
    if(exporting && !wasExporting.current) {
      setTab('review');
      setReviewTab('main');
    } else if(reviewDefault && !previousDefault.current) setTab('review');
    wasExporting.current=exporting;
    previousDefault.current=reviewDefault||exporting;
  },[reviewDefault,exporting]);
  useEffect(()=>{if(showStudio&&studioRequest)setTab('studio');},[studioRequest,showStudio]);
  useEffect(()=>{if(!advancedMode&&tab==='drive')setTab('files');},[advancedMode,tab]);
  return <section className="client-workspace" data-help-topic={tab}>
    <div className="cw-help-row">
    <nav className="cw-tabs" role="tablist" aria-label="Client workspace">
      <button type="button" id={`${id}-files`} role="tab" aria-selected={tab==='files'} aria-controls={`${id}-files-panel`} onClick={()=>setTab('files')}><Files size={15}/>Files</button>
      <button type="button" id={`${id}-review`} role="tab" aria-selected={tab==='review'} aria-controls={`${id}-review-panel`} onClick={()=>setTab('review')}><MessageSquareCheck size={15}/>Review</button>
      {showStudio&&<button type="button" id={`${id}-studio`} role="tab" aria-selected={tab==='studio'} aria-controls={`${id}-studio-panel`} onClick={()=>setTab('studio')}><Video size={15}/>Studio</button>}
      {advancedMode&&<button type="button" id={`${id}-drive`} role="tab" aria-selected={tab==='drive'} aria-controls={`${id}-drive-panel`} onClick={()=>setTab('drive')}><HardDrive size={15}/>Drive</button>}
    </nav>
    <HelpLink topic={tab} />
    </div>
    <div className="cw-panels">
      <RetainedView active={tab==='files'} id={`${id}-files-panel`} labelledBy={`${id}-files`}><ClientFiles onIdentitySaved={onIdentitySaved} identity={identity} key={`${clientPath}/${clientFilesRevision}`} projectRoot={projectRoot} clientPath={clientPath} gangPreviewEnabled={showStudio} onContextMenu={onContextMenu}/></RetainedView>
      <RetainedView active={tab==='review'} id={`${id}-review-panel`} labelledBy={`${id}-review`}>
        <div className="cw-help-row">
        <nav className="cw-tabs cw-review-tabs" role="tablist" aria-label="Review views">
          <button type="button" id={`${id}-review-main`} role="tab" aria-selected={reviewTab==='main'} aria-controls={`${id}-review-main-panel`} onClick={()=>setReviewTab('main')}><Video size={14}/>Main video</button>
          {clips.length>0&&<button type="button" id={`${id}-review-clips`} role="tab" aria-selected={reviewTab==='clips'} aria-controls={`${id}-review-clips-panel`} onClick={()=>setReviewTab('clips')}><Clapperboard size={14}/>Clips</button>}
        </nav>
        {hasApprovals&&reviewTab==="main"&&<HelpLink topic="frameio" caption="Frame.io help" />}
        </div>
        <RetainedView active={reviewTab==='main'||!clips.length} id={`${id}-review-main-panel`} labelledBy={`${id}-review-main`}>
          {!hasApprovals&&finalPath?<div className="cw-final-preview" onContextMenu={event=>onContextMenu(event,'Published final',[{label:'Open file location',action:()=>{void invoke('open_file_location',{path:finalPath}).catch(error=>setError(String(error)));}}])}><header><span>Published final</span></header><SourceMediaPreview path={finalPath} name={finalPath.split(/[\\/]/).pop()}/>{error&&<div className="cf-error" role="alert">{error}</div>}</div>:children}
        </RetainedView>
        {clips.length>0&&<RetainedView active={reviewTab==='clips'} id={`${id}-review-clips-panel`} labelledBy={`${id}-review-clips`}>
          <ClientClips clips={clips} mainPublished={mainPublished} disabled={publishDisabled} publishStates={clipPublishStates} onPublish={onPublishClip}/>
        </RetainedView>}
      </RetainedView>
      {showStudio&&<RetainedView active={tab==='studio'} id={`${id}-studio-panel`} labelledBy={`${id}-studio`}><StudioPanel refreshKey={studioRequest} clientPath={clientPath} clientName={parseClientLabel(clientPath.split(/[\\/]/).pop()||'Studio session').name} onSettings={()=>window.dispatchEvent(new CustomEvent('pepper-open-restream-settings'))}/></RetainedView>}
      {advancedMode&&<RetainedView active={tab==='drive'} id={`${id}-drive-panel`} labelledBy={`${id}-drive`}><TakeHomePackage active={tab==='drive'} projectRoot={projectRoot} clientPath={clientPath} clientName={clientPath.split(/[\\/]+/).pop()||clientPath} onFilesChanged={()=>setClientFilesRevision(value=>value+1)}/></RetainedView>}
    </div>
  </section>;
}
