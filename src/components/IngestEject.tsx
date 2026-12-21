import {computerDisplayName,type ComputerNameMap} from "./computerNames";
import {useEffect,useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {Eject,HardDrive,LoaderCircle,Usb} from "lucide-react";
import type {SourceMedia} from "./MediaTypes";
import {ingestSourceGroups,sourceContains,sourceCardLabel,verifiedOrigins,type CopySnapshot} from "./ingestSources";

type Location={path:string;name:string;kind:string;available:boolean};
type Copied={source:string;relative_path:string;inbox_path:string;size:number;source_modified:string|null;status:string;sha256:string};
export function IngestEject({computerNames,projectRoot,files,active,sources,progress,sessionLocal,onError}:{computerNames:ComputerNameMap;projectRoot:string;files:Copied[];active:boolean;sources:SourceMedia[];progress:CopySnapshot|null;sessionLocal:boolean;onError:(error:string)=>void}){
  const [locations,setLocations]=useState<Location[]>([]),[ejecting,setEjecting]=useState<string|null>(null),[ejected,setEjected]=useState<string[]>([]);
  const signature=JSON.stringify(sources.map(file=>[file.path,file.source_machine]));
  useEffect(()=>{
    let live=true;
    void invoke<Location[]>('media_source_locations',{projectRoot}).then(rows=>{if(live)setLocations(rows);}).catch(()=>undefined);
    return()=>{live=false;};
  },[projectRoot,active,signature]);
  const enriched=sources.map(file=>{
    if(file.remote||file.device_root)return file;
    const device=locations.find(location=>location.kind==='removable'&&sourceContains(location.path,file.path));
    return device?{...file,source_root:device.path,source_label:device.name,device_root:device.path,removable:true}:file;
  });
  const groups=ingestSourceGroups(enriched,files,progress,active);
  const visible=groups.filter(group=>active||group.status!=='copied'||(group.removable&&!group.remote&&group.deviceRoot&&locations.some(location=>location.available&&location.kind==='removable'&&sourceContains(location.path,group.deviceRoot!))));
  const origins=verifiedOrigins(files);
  const machine=computerDisplayName(computerNames,visible.find(group=>group.files.some(file=>file.in_session))?.machine);
  return <>
  {origins.length>0&&<details className="ig-origins">
    <summary>Verified media · {origins.reduce((sum,item)=>sum+item.count,0)} files</summary>
    {origins.map(origin=><div key={JSON.stringify([origin.root,origin.label])}>
      <strong>{origin.label} · {origin.count}</strong><span title={origin.root}>{origin.root}</span>
    </div>)}
  </details>}
  {visible.length>0&&<>
  {active&&<div className="ig-transfer-title">Current import{machine&&' · '+machine}</div>}
  <div className="ig-source-status-list" aria-label="Import sources">{visible.map(group=>{
    const label=sourceCardLabel(group.root,group.label,visible.filter(other=>other.label===group.label).map(other=>other.root));
    const Icon=group.removable?Usb:HardDrive;
    const device=group.deviceRoot&&locations.find(location=>sourceContains(location.path,group.deviceRoot!)&&location.kind==='removable'&&location.available);
    // Multiple selected folders can belong to one volume. Every file on that
    // volume must finish before its eject action becomes available.
    const volumeReady=group.deviceRoot&&groups.filter(other=>other.deviceRoot&&sourceContains(group.deviceRoot!,other.deviceRoot)).every(other=>other.done===other.total);
    const safe=Boolean(sessionLocal&&!group.remote&&device&&volumeReady&&!sourceContains(group.deviceRoot!,projectRoot));
    const removed=ejected.includes(group.id);
    const detail=removed?'Ejected':group.current?`${group.phase==='collecting'?'Copying':group.phase==='verifying'?'Checking':'Reading'} ${group.current.name}`:group.status==='copied'?'Copied':group.status==='queued'?'Queued':'Ready to copy';
    return <div key={group.id} className={`ig-source-status ${group.current?'active':''}`}>
      <Icon size={16}/><div className="ig-source-status-name"><strong title={group.root}>{label}</strong><small>{detail}</small></div>{!group.files.every(file=>file.unknown_queue)&&<span className="ig-source-status-count">{group.done}/{group.total}</span>}
      {group.current&&<LoaderCircle size={13} className="ig-spin" aria-label="Source importing"/>}
      {group.removable&&<button className="ig-icon-button" aria-label={`Eject ${group.label}`} title={group.remote?`Eject on ${computerDisplayName(computerNames,group.machine)}'s computer`:removed?'Ejected':safe?'Eject source':'Available after this source finishes copying'} disabled={!safe||removed||ejecting!==null} onClick={()=>{
        setEjecting(group.id);
        void invoke('ingest_eject_source',{projectRoot,path:group.deviceRoot}).then(()=>setEjected(current=>[...current,group.id])).catch(error=>onError(String(error))).finally(()=>setEjecting(null));
      }}>{ejecting===group.id?<LoaderCircle size={15} className="ig-spin"/>:<Eject size={15}/>}</button>}
    </div>;
  })}</div></>}
  </>;
}
