import {pendingIngestSources} from './pendingIngestSources.ts';
import {normalizeIngestPath,type Transfer} from './ingestProgress.ts';
import type {SourceMedia} from './MediaTypes.tsx';


export type CopySession={id:string;machine:string;local:boolean;sources:SourceMedia[]};
export type CopySnapshot={transfers?:Transfer[];phase:string;source:string;bytes_copied:number;file_size:number;completed_sources:string[]};
type Copied={source:string;relative_path:string;inbox_path:string;size:number;source_modified:string|null;status:string;sha256:string};
const key=(path:string)=>normalizeIngestPath(path).replace(/\/+$/,'');
export const sourceContains=(root:string,path:string)=>key(path)===key(root)||key(path).startsWith(key(root)+'/');
const basename=(path:string)=>path.split(/[\\/]/).filter(Boolean).pop()||path;
export function sourceRoot(file:SourceMedia):string{
  if(file.source_root)return file.source_root;
  const windows=file.path.match(/^[a-z]:[\\/]/i);if(windows)return windows[0];
  return file.path.replace(/[\\/][^\\/]+$/,'')||file.path;
}
/** The shared inventory is authoritative for an active copy, even when a
 * workstation has a different unsaved selection or cannot access the card. */
export function visibleIngestSources(draft:SourceMedia[],session:CopySession|null,progress:CopySnapshot|null,active:boolean):SourceMedia[]{
  const inventory=session?.sources.map(file=>({...file,remote:!session.local,source_machine:session.machine,in_session:true}))||[];
  const sources:SourceMedia[]=[];const seen=new Set<string>();
  const localDraft=draft.map(file=>({...file,in_session:false,source_machine:file.source_machine||(session?.local?session.machine:undefined)}));
  // A session persists after completion. Only the saved plan can be resumed.
  const planned=new Map(localDraft.map(file=>[key(file.path),file]));
  const retained=active?inventory:inventory.filter(file=>{
    const current=planned.get(key(file.path));
    return current&&current.size===file.size&&current.modified===file.modified;
  });
  const ordered=active||!session?.local?[...retained,...localDraft]:[...localDraft,...retained];
  for(const file of ordered){const identity=key(file.path);if(!seen.has(identity)){seen.add(identity);sources.push(file);}}
  // Older importers may not have published an inventory yet. Still display
  // the current transfer without pretending that its source is on this PC.
  if(active&&progress?.source&&/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(progress.source)&&!progress.completed_sources.some(path=>key(path)===key(progress.source))&&!seen.has(key(progress.source))){
    sources.push({path:progress.source,name:basename(progress.source),kind:'unknown',role:'Unclassified supporting file',size:progress.file_size,remote:true,unknown_queue:true});
  }
  return sources;
}

// Historical paths describe where media came from, never a connected device.
export function verifiedOrigins(files:Copied[]){
  const origins=new Map<string,{root:string;label:string;count:number}>();
  for(const file of files){
    if(file.status!=='Verified'||!file.sha256)continue;
    const end=file.source.length-basename(file.source).length;
    const root=file.source.slice(0,end===3&&file.source[1]===':'?end:Math.max(0,end-1))||file.source;
    const track=basename(file.source).match(/^\d+[_ -](.+)\.wav$/i)?.[1];
    const label=track||(/[\\/]M4ROOT[\\/]CLIP$/i.test(root)?'Camera':basename(root));
    const id=key(root)+'|'+(track||'').toLowerCase();
    const origin=origins.get(id)??{root,label,count:0};
    origin.count++;
    origins.set(id,origin);
  }
  return [...origins.values()];
}

export function sourceCardLabel(root:string,label:string,roots:string[]){
  if(roots.length<2)return label;
  const parts=root.split(/[\\/]/).filter(Boolean);
  const others=roots.filter(path=>key(path)!==key(root)).map(path=>key(path).split('/'));
  for(let depth=2;depth<=parts.length;depth++){
    const parent=parts[parts.length-depth];
    if(others.every(path=>path[path.length-depth]!==parent.toLowerCase())){
      const short=parent.replace(/-\d{8}T\d{6}Z-\d+-(\d+)$/,' $1');
      return short+' / '+label;
    }
  }
  return root;
}
export function ingestSourceGroups(sources:SourceMedia[],copied:Copied[],progress:CopySnapshot|null,active:boolean){
  const groups=new Map<string,{id:string;root:string;label:string;machine:string;remote:boolean;deviceRoot:string|null;removable:boolean;files:SourceMedia[]}>();
  for(const file of sources){
    const root=sourceRoot(file),machine=file.source_machine||'',id=machine+'|'+key(root);
    let group=groups.get(id);
    if(!group){group={id,root,label:file.source_label||root,machine,remote:Boolean(file.remote),deviceRoot:file.device_root??null,removable:Boolean(file.removable),files:[]};groups.set(id,group);}
    group.files.push(file);
  }
  const pending = new Set(pendingIngestSources(sources, copied));
  const transfers=progress?.transfers?.length?progress.transfers:progress?[progress]:[];
  const phases=new Map(transfers.map(t=>[key(t.source),t.phase]));
  return [...groups.values()].map(group=>{
    const done=group.files.filter(file=>!pending.has(file)).length;
    const current=active?group.files.find(file=>phases.has(key(file.path))&&pending.has(file)):undefined;
    const status=done===group.files.length?'copied':current?'copying':active&&group.files.some(file=>file.in_session!==false)?'queued':'ready';
    return {...group,done,total:group.files.length,current,status,phase:current?phases.get(key(current.path)):undefined} as const;
  });
}
