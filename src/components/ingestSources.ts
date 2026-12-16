import {normalizeIngestPath} from './ingestProgress.ts';
import type {SourceMedia} from './MediaTypes.tsx';


export type CopySession={id:string;machine:string;local:boolean;sources:SourceMedia[]};
export type CopySnapshot={phase:string;source:string;bytes_copied:number;file_size:number;completed_sources:string[]};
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
  const ordered=active||!session?.local?[...inventory,...localDraft]:[...localDraft,...inventory];
  for(const file of ordered){const identity=key(file.path);if(!seen.has(identity)){seen.add(identity);sources.push(file);}}
  // Older importers may not have published an inventory yet. Still display
  // the current transfer without pretending that its source is on this PC.
  if(active&&progress?.source&&/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(progress.source)&&!progress.completed_sources.some(path=>key(path)===key(progress.source))&&!seen.has(key(progress.source))){
    sources.push({path:progress.source,name:basename(progress.source),kind:'unknown',role:'Unclassified supporting file',size:progress.file_size,remote:true,unknown_queue:true});
  }
  return sources;
}
export function sourceCopied(source:SourceMedia,copied:Copied[]):boolean{
  return copied.some(file=>['Verified','Filed'].includes(file.status)&&Boolean(file.sha256)
    && [file.source,`${file.source}/${file.relative_path}`,file.inbox_path].some(path=>key(path)===key(source.path))
    && file.size===source.size&&Boolean(source.modified)&&file.source_modified===source.modified);
}
export function ingestSourceGroups(sources:SourceMedia[],copied:Copied[],progress:CopySnapshot|null,active:boolean){
  const groups=new Map<string,{id:string;root:string;label:string;machine:string;remote:boolean;deviceRoot:string|null;removable:boolean;files:SourceMedia[]}>();
  for(const file of sources){
    const root=sourceRoot(file),machine=file.source_machine||'',id=machine+'|'+key(root);
    let group=groups.get(id);
    if(!group){group={id,root,label:file.source_label||root,machine,remote:Boolean(file.remote),deviceRoot:file.device_root??null,removable:Boolean(file.removable),files:[]};groups.set(id,group);}
    group.files.push(file);
  }
  return [...groups.values()].map(group=>{
    const done=group.files.filter(file=>sourceCopied(file,copied)).length;
    const current=active?group.files.find(file=>key(file.path)===key(progress?.source||'')&&!sourceCopied(file,copied)):undefined;
    const status=done===group.files.length?'copied':current?'copying':active&&group.files.some(file=>file.in_session!==false)?'queued':'ready';
    return {...group,done,total:group.files.length,current,status} as const;
  });
}
