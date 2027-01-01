import { PreviewSidebar } from "./PreviewSidebar";
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, CopyPlus, Folder, GripVertical, Trash2, Check, Search, UsersRound } from 'lucide-react';
import { NewIngestClient, type CreateIngestClient } from './NewIngestClient';
import { companyLabel } from "./clientIdentity";
import { ClientLabel, parseClientLabel, videoLabel } from './ClientLabel';
import { SourceMediaPreview } from './SourceMediaPreview';
import { mediaKind, mediaRoleIcon, MediaTypeRail } from './MediaTypes';
import { recordingGroups, type Recording } from './recordingGroups';
import './GroupWorkspace.css';
import { RecordingTimeline, RecordingPill } from './RecordingTimeline';

type File = Recording & {remote?:boolean;inbox_path:string;role:string;status:string;client:string|null;clients:string[];client_paths:string[];destinations?:string[]};
type Client = {sponsored?:boolean;identity?:import("./clientIdentity").ClientIdentity|null;displayNumber?:number;name:string;path:string;client_type?:string|null};
export function GroupWorkspace({focus,onMove,onRemove,projectRoot,files,clients,disabled,onAssign,onType,onCreateClient,clientTypes,folderTemplates,defaultClientType}:{focus:{ids:string[];client:string}|null;onMove:(id:string,role:string)=>void;onRemove?:(paths:string[])=>void;projectRoot:string;files:File[];clients:Client[];disabled:boolean;onAssign:(ids:string[],paths:string[],share?:boolean)=>void;onType?:(ids:string[],role:string)=>void;onCreateClient:CreateIngestClient;clientTypes:import('./workspaceTypes').WorkspaceClientType[];folderTemplates?:import('./workspaceTypes').WorkspaceFolderTemplate[];defaultClientType:string}) {
  const typeNames=Object.fromEntries(clientTypes.map(type=>[type.id.toLowerCase(),type.name]));
  const [selected,setSelected]=useState<string[]>([]),[previewId,setPreviewId]=useState<string|null>(null);
  const preview=files.find(file=>file.id===previewId)||null;
  const [dragged,setDragged]=useState<string[]>([]),[over,setOver]=useState<string|null>(null),[query,setQuery]=useState('');
  const [share,setShare]=useState(false),[expanded,setExpanded]=useState<string[]>([]);
  const [collapsedGroups,setCollapsedGroups]=useState<string[]>([]);
  const [searchOpen,setSearchOpen]=useState(false);
  const anchor=useRef<string|null>(null);
  const pointer=useRef<{ids:string[];x:number;y:number;started:boolean}|null>(null);
  const suppressClick=useRef(false);
  const ghost=useRef<HTMLDivElement>(null);
  const storedPaths=(file:File)=>file.client_paths?.length?file.client_paths:file.clients?.length?file.clients:file.client?[file.client]:[];
  const {byClient,paths,pending,groups}=useMemo(()=>{
    const byClient=new Map(clients.map(client=>[client.path,[] as File[]]));
    const paths=(file:File)=>storedPaths(file).filter(path=>byClient.has(path));
    for(const file of files){
      for(const path of new Set(paths(file)))byClient.get(path)?.push(file);
    }
    const pending=files.filter(file=>file.status!=='Filed'&&!paths(file).length);
    const groups=recordingGroups(pending);
    return {byClient,paths,pending,groups};
  },[files,clients]);
  const editable=(file:File)=>file.status!=='Filed'&&!file.destinations?.length;
  const selectedIds=new Set(selected);
  const chosen=files.filter(file=>selectedIds.has(file.id)&&editable(file));
  useEffect(()=>{
    if(!focus)return;
    const client=clients.find(c=>c.name===focus.client);
    setQuery('');setShare(false);
    setSelected(focus.ids);setPreviewId(focus.ids[0]||null);
    if(client)setExpanded(current=>[...new Set([...current,client.path])]);
    const frame=requestAnimationFrame(()=>document.querySelector('.ig-client-drop .ig-group-file.selected')?.scrollIntoView({block:'nearest'}));
    return()=>cancelAnimationFrame(frame);
  },[focus]);
  const choose=(file:File,scope:File[],shift=false,toggle=false)=>{
    if(suppressClick.current){suppressClick.current=false;return;}
    setShare(false);
    if(!editable(file)||disabled){setPreviewId(file.id);setSelected([]);return;}
    const available=scope.filter(editable);
    const first=available.findIndex(item=>item.id===anchor.current),last=available.findIndex(item=>item.id===file.id);
    const next=shift&&first>=0?available.slice(Math.min(first,last),Math.max(first,last)+1).map(item=>item.id)
      :selectedIds.has(file.id)&&(toggle||selected.length===1)?selected.filter(id=>id!==file.id)
      :toggle?[...selected,file.id]:[file.id];
    setSelected(next);setPreviewId(next.includes(file.id)?file.id:next[next.length-1]||null);
    if(!shift||first<0)anchor.current=file.id;
  };
  const assign=(ids:string[],path:string|null)=>{
    if(disabled||!ids.length)return;
    onAssign(ids,path?[path]:[],path?share:false);setSelected(ids);setPreviewId(ids.includes(previewId||'')?previewId:ids[0]);setShare(false);
    if(path)setExpanded(current=>current.includes(path)?current:[...current,path]);
  };
  const beginDrag=(event:React.PointerEvent<HTMLButtonElement>,ids:string[])=>{
    if(disabled||event.button!==0)return;
    if(event.pointerType==='mouse')event.currentTarget.blur();
    if(!ids.every(id=>selectedIds.has(id)))setShare(false);
    suppressClick.current=false;
    pointer.current={ids,x:event.clientX,y:event.clientY,started:false};
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  // Pointer dragging avoids WebView2's native file-drop interception on Windows.
  useEffect(()=>{
    const hit=(event:PointerEvent)=>document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('[data-media-destination]')||null;
    const destination=(event:PointerEvent)=>{
      const path=hit(event)?.dataset.mediaDestination;
      const ids=pointer.current?.ids||[];
      if(path==='unassigned'&&ids.every(id=>pending.some(file=>file.id===id)))return null;
      if(path&&path!=='unassigned'&&!share&&ids.every(id=>{const file=files.find(item=>item.id===id);return file&&paths(file).length===1&&paths(file)[0]===path;}))return null;
      return path||null;
    };
    const move=(event:PointerEvent)=>{
      const current=pointer.current;if(!current||disabled)return;
      if(!current.started&&Math.hypot(event.clientX-current.x,event.clientY-current.y)<6)return;
      if(!current.started){current.started=true;setDragged(current.ids);}
      setOver(destination(event));
      if(ghost.current)ghost.current.style.transform=`translate(${Math.min(event.clientX+14,window.innerWidth-230)}px,${Math.min(event.clientY+14,window.innerHeight-60)}px)`;
      const pane=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('.ig-client-destinations,.ig-unassigned');
      if(pane){const bounds=pane.getBoundingClientRect();if(event.clientY>bounds.bottom-35)pane.scrollTop+=14;else if(event.clientY<bounds.top+35)pane.scrollTop-=14;}
    };
    const finish=(event:PointerEvent)=>{
      const current=pointer.current;const path=destination(event);pointer.current=null;
      if(current?.started){suppressClick.current=true;if(path&&!disabled)assign(current.ids,path==='unassigned'?null:path);}
      setDragged([]);setOver(null);
    };
    const cancel=()=>{pointer.current=null;setDragged([]);setOver(null);};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')cancel();};
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',cancel);
    window.addEventListener('blur',cancel);window.addEventListener('keydown',escape);
    return()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',cancel);window.removeEventListener('blur',cancel);window.removeEventListener('keydown',escape);};
  });
  const selectBatch=(items:File[],label:string)=>{
    const ids=items.filter(editable).map(file=>file.id);
    if(!ids.length)return null;
    const count=ids.filter(id=>selectedIds.has(id)).length;
    return <input type="checkbox" aria-label={label} title={label} checked={count===ids.length} disabled={disabled}
      ref={node=>{if(node)node.indeterminate=count>0&&count<ids.length;}}
      onChange={event=>{
        const next=event.target.checked?ids:selected.filter(id=>!ids.includes(id));
        setSelected(next);setPreviewId(event.target.checked?ids[0]:next[0]||null);setShare(false);
      }}/>;
  };
  const row=(file:File,scope:File[], pill?:{left:number;width:number})=>{
    const Icon=mediaRoleIcon(file.name,file.role);
    return <button key={file.id} className={`ig-group-file ${selectedIds.has(file.id)?'selected':''} ${dragged.includes(file.id)?'drag-source':''} ${pill?'ig-interval-row':''}`} title={pill?`${file.name}\n${file.recording_metadata?.start_source?.startsWith('filesystem_')?'Filesystem fallback': 'Embedded recording time'} | ${Number(BigInt(file.recording_metadata!.duration_ns!))/1e9}s`:undefined} aria-pressed={selectedIds.has(file.id)} onClick={event=>choose(file,scope,event.shiftKey,event.ctrlKey||event.metaKey)} onPointerDown={event=>{if(editable(file))beginDrag(event,selectedIds.has(file.id)?chosen.map(item=>item.id):[file.id]);}}><GripVertical size={12}/><Icon size={15} aria-label={file.role}/><span title={file.name+" · "+file.role}>{file.name}</span>{pill&&<RecordingPill {...pill}/>}{!pill&&<small className="ig-row-type">{file.role.replace('Full-resolution video','Full res').replace('Proxy video','Proxy')}</small>}{!pill&&(file.status==='Verified'?<Check size={13} aria-label="Copied"/>:<small>{file.status==='Filed'?'Organised':file.status}</small>)}</button>;
  };
  const mediaRows=(items:File[])=>([{kind:'video',label:'Video'},{kind:'audio',label:'Audio'},{kind:'image',label:'Stills'},{kind:null,label:'Other'}] as const).map(({kind,label})=>{
    const typed=items.filter(file=>mediaKind(file.name)===kind);
    return typed.length>0?<div className="ig-group-media-section" role="group" aria-label={label} key={label}>{typed.map(file=>row(file,typed))}</div>:null;
  });
  const timelineRows=(items:File[])=><RecordingTimeline files={items} className="ig-recording-timeline">{(file,placement)=>row(file,items,placement)}</RecordingTimeline>;
  return <div className={`ig-group-layout ${dragged.length?'dragging':''}`} onClick={event=>{const target=event.target as HTMLElement;if(target.closest('.ig-preview-rail,.ig-group-file,.ig-auto-group-heading,button,input,textarea,select,a,[role="button"],video,audio'))return;setSelected([]);setPreviewId(null);setShare(false);}}><div className="ig-group-main">
    <div ref={ghost} className={`ig-media-drag-ghost ${dragged.length?'visible':''}`} aria-hidden="true"><GripVertical size={14}/><span>{dragged.length===1?files.find(file=>file.id===dragged[0])?.name:`${dragged.length} files`}</span></div>
    <section className={`ig-unassigned ${over==='unassigned'?'drop-over':''}`} data-media-destination="unassigned">
      <header className="ig-group-section-title">{selectBatch(pending,'Select all unassigned media')}<h2>Unassigned</h2><span>{pending.length} {pending.length===1?'file':'files'}</span>{chosen.some(file=>storedPaths(file).length>0)&&<button className="ig-text-button" disabled={disabled} onClick={()=>assign(chosen.map(file=>file.id),null)}>Unassign</button>}</header>
      {groups.map(group=><section className={`ig-auto-group ${group.files.every(file=>selectedIds.has(file.id))?'selected':''}`} key={group.id}>
        <button type="button" className="ig-client-drop-heading ig-client-disclosure" aria-label={`${collapsedGroups.includes(group.id)?'Expand':'Collapse'} ${group.id==='unsorted'?'Media':group.name}`} aria-expanded={!collapsedGroups.includes(group.id)} title={group.automatic?'Suggested from overlapping recording intervals.':undefined} onPointerDown={event=>beginDrag(event,group.files.map(file=>file.id))} onClick={()=>{if(suppressClick.current){suppressClick.current=false;return;}setCollapsedGroups(current=>current.includes(group.id)?current.filter(id=>id!==group.id):[...current,group.id]);}}><span className="ig-client-assign"><Folder size={16}/><span className="ig-disclosure-label">{group.id==='unsorted'?'Media':group.name}</span><small>{group.files.length} {group.files.length===1?'file':'files'}</small></span><ChevronRight className="ig-disclosure-chevron" size={14}/></button>
        {!collapsedGroups.includes(group.id)&&(group.automatic?timelineRows(group.files):mediaRows(group.files))}
      </section>)}
      {!pending.length&&<div className="ig-assignment-empty">{files.length?'All media has a client.':'Add media or drop files here to import.'}</div>}
    </section>
    <section className="ig-client-destinations">
      <header className="ig-group-section-title ig-clients-heading"><h2>Clients</h2>{chosen.some(file=>paths(file).length>0)&&<button className={`ig-icon-button ig-client-share ${share?'active':''}`} title="Share with another client" aria-label="Share with another client" aria-pressed={share} onClick={()=>setShare(!share)}><CopyPlus size={14}/></button>}<div className={`ig-client-search ${searchOpen?'open':''}`}>
        {searchOpen&&<input autoFocus aria-label="Find a client" placeholder="Find a client" value={query} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Escape'){setQuery('');setSearchOpen(false);}}}/>}
        <button type="button" className="ig-icon-button" aria-label={searchOpen?'Close client search':'Search clients'} title={searchOpen?'Close search':'Search clients'} aria-expanded={searchOpen} onClick={()=>{if(searchOpen)setQuery('');setSearchOpen(!searchOpen);}}><Search size={15}/></button>
      </div></header>
      <div className="ig-client-drop-grid"><NewIngestClient projectRoot={projectRoot} disabled={disabled||clientTypes.length===0} onCreate={onCreateClient} clientTypes={clientTypes} folderTemplates={folderTemplates} defaultClientType={defaultClientType}/>{[...clients].sort((a,b)=>parseClientLabel(a.name).name.localeCompare(parseClientLabel(b.name).name,undefined,{sensitivity:'base'})).filter(client=>`${companyLabel(client.identity)} ${videoLabel(client.identity,client.displayNumber)} ${parseClientLabel(client.name).name} ${client.name}`.toLowerCase().includes(query.toLowerCase())).map(client=>{
        const assigned=byClient.get(client.path)??[];const open=expanded.includes(client.path);
        const ids=assigned.filter(editable).map(file=>file.id);
        const all=ids.every(id=>selectedIds.has(id));
        return <section key={client.path} className={`ig-client-drop ${over===client.path?'drop-over':''} ${chosen.length||dragged.length?'can-assign':''}`} data-media-destination={client.path}>
          <div className="ig-client-batch">
          <button type="button" className="ig-client-drop-heading ig-client-disclosure" disabled={!assigned.length} aria-label={`${open?'Collapse':'Expand'} ${client.name} media`} aria-expanded={open} onClick={()=>setExpanded(current=>current.includes(client.path)?current.filter(path=>path!==client.path):[...current,client.path])}><span className="ig-client-assign"><UsersRound size={16}/><ClientLabel identity={client.identity} videoNumber={client.displayNumber} name={client.name} type={client.client_type} typeNames={typeNames} sponsored={client.sponsored}/><small>{assigned.length} {assigned.length===1?'file':'files'}</small></span>{assigned.length>0&&<ChevronRight className="ig-disclosure-chevron" size={14}/>}</button>
          {open&&ids.length>1&&<div className="ig-client-selection">
            <button className="ig-text-button" disabled={disabled} onClick={()=>{
              const next=all?selected.filter(id=>!ids.includes(id)):ids;
              setSelected(next);setPreviewId(next[0]||null);setShare(false);
            }}>{all?'Deselect all':'Select all'}</button>
          </div>}
          </div>
          {open&&mediaRows(assigned)}
        </section>;
      })}</div>
      {!clients.length&&<div className="ig-assignment-empty">No clients with a mode and all four media folders.</div>}
    </section>
  </div>
    <PreviewSidebar autoCollapsed={!preview} path={preview?.inbox_path} name={preview?.name} className={'ig-group-preview '+(preview?'has-selection':'no-selection')}>
      {preview&&preview.remote?<p className="ig-quiet-note">Preview available after copying.</p>:<SourceMediaPreview path={preview?.remote?null:preview?.inbox_path||null} name={preview?.name} showHeading={false}/>}
      {preview&&<>
        <div className="ig-source-preview-meta"><span>{chosen.length>1?chosen.length+' selected':preview.role}</span>
          {preview.timestamp_warning&&<span>Date needs checking</span>}
          {onRemove&&chosen.length>0&&<button className="ig-icon-button" disabled={disabled} title="Remove from import" aria-label="Remove from import" onClick={()=>onRemove(chosen.map(f=>f.inbox_path))}><Trash2 size={14}/></button>}
        </div>
        {(['video','audio','image'] as const).map(kind=>{
          const items=(chosen.length?chosen:[preview]).filter(file=>mediaKind(file.name)===kind);
          if(!items.length)return null;
          return <div key={kind} className="ig-preview-classification"><h3>{kind==='image'?'Still':kind==='video'?'Video':'Audio'} type {items.length>1?'· '+items.length:''}</h3>
            <MediaTypeRail items={items.map(f=>({path:f.name,role:f.role}))} disabled={disabled||(!editable(preview)&&preview.status!=='Filed')} onChange={role=>{
              if(preview.status==='Filed'){if(role!==preview.role)onMove(preview.id,role);}
              else onType?.(items.map(f=>f.id),role);
            }}/>
          </div>;
        })}
        {!!chosen.length&&<label className="ig-assign-select ig-sidebar-client">{share?'Share with':'Assigned to'}
          <select disabled={disabled} value={share?'':chosen.every(file=>paths(file).join()===paths(chosen[0]).join())&&paths(chosen[0]).length<2?paths(chosen[0])[0]||'':'mixed'}
            onChange={e=>assign(chosen.map(f=>f.id),e.target.value||null)}>
            <option value="">{share?'Choose client':'Unassigned'}</option>
            <option disabled hidden value="mixed">Multiple clients</option>
            {clients.map(client=><option key={client.path} value={client.path}>{client.name}</option>)}
          </select>
        </label>}
      </>}
    </PreviewSidebar>
  </div>;
}
