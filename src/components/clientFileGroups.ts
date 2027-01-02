import { recordingGroups, type Recording, type RecordingMetadata } from './recordingGroups.ts';
export type ClientAsset={name:string;path:string;relative_path:string;kind:string;variant:string;size:number;modified_ms:number|null;created_ms?:number|null};
export type ClientRecordingAsset=ClientAsset&Recording;
/** Category roots may contain forward slashes while WalkDir returns backslashes. */
export function clientRecordingMetadataLookup(metadata:Record<string,RecordingMetadata|null>) {
  const key=(path:string)=>{
    const normalized=path.replace(/\\/g,'/');
    return /^[a-z]:\//i.test(normalized)||normalized.startsWith('//')?normalized.toLowerCase():normalized;
  };
  const indexed=new Map(Object.entries(metadata).map(([path,value])=>[key(path),value]));
  return (path:string)=>indexed.get(key(path))??null;
}
export function clientRecordingFiles(files:ClientAsset[],metadata:Record<string,RecordingMetadata|null>):ClientRecordingAsset[]{
  const lookup=clientRecordingMetadataLookup(metadata);
  return files.map(file=>({...file,id:file.path,source_created:null,source_modified:null,timestamp_warning:null,group_name:null,
    recording_metadata:['audio','video'].includes(file.kind)?lookup(file.path):null}));
}
export function clientOverlapGroups(files:ClientRecordingAsset[]){
  return recordingGroups(files).map(group=>({variant:group.id==='unsorted'?'Other files':group.name,files:[...group.files].sort((a,b)=>['project','video','audio','image','other'].indexOf(a.kind)-['project','video','audio','image','other'].indexOf(b.kind)),timeline:group.automatic}));
}
export const clientAssetCategory=(file:ClientAsset)=>({project:'Projects',video:'Video',audio:'Audio',image:'Stills'}[file.kind]||'Other');
const syncedClean=(file:ClientAsset)=>file.variant==='Clean'&&/\.mov$/i.test(file.name);
const ALL_VARIANT_ORDER:Record<string,string[]>={Video:['Raw','Clean','Proxy'],Audio:['Synced','Clean','Raw','Music'],Stills:['Stills','Graphics']};
export type ClientMediaSubgroup={variant:string;files:ClientRecordingAsset[]};
export type ClientAllMediaGroup={variant:string;files:ClientRecordingAsset[];timeline:false;subgroups:ClientMediaSubgroup[]};
export function clientAllMediaGroups(files:ClientRecordingAsset[]):ClientAllMediaGroup[]{
  return ['Projects','Video','Audio','Stills','Other'].flatMap(category=>{
    const typed=files.filter(file=>clientAssetCategory(file)===category);
    if(!typed.length)return [];
    const order=ALL_VARIANT_ORDER[category];
    if(!order)return [{variant:category,files:typed,timeline:false as const,subgroups:[{variant:category,files:typed}]}];
    const subgroups=order.map(variant=>({variant,files:typed.filter(file=>(category==='Audio'&&syncedClean(file)?'Synced':file.variant)===variant)})).filter(group=>group.files.length);
    const grouped=new Set(subgroups.flatMap(group=>group.files.map(file=>file.path)));
    const leftover=typed.filter(file=>!grouped.has(file.path));
    if(leftover.length)subgroups.push({variant:category,files:leftover});
    return [{variant:category,files:typed,timeline:false as const,subgroups:subgroups.length?subgroups:[{variant:category,files:typed}]}];
  });
}
export function clientMediaStem(name:string){return name.replace(/\.[^.]+$/,'').replace(/^CLEAN_/i,'').toLowerCase();}
export function videoCounterpartPairs(files:ClientAsset[]){
  const pairs=new Map<string,string>();
  const videos=files.filter(file=>file.kind==='video'&&['Raw','Clean','Proxy'].includes(file.variant));
  const byStem=new Map<string,ClientAsset[]>();
  for(const file of videos){
    const key=clientMediaStem(file.name);
    byStem.set(key,[...(byStem.get(key)||[]),file]);
  }
  for(const group of byStem.values()){
    const raws=group.filter(file=>file.variant==='Raw');
    const counterparts=group.filter(file=>file.variant!=='Raw');
    if(raws.length===1&&counterparts.length===1){
      pairs.set(raws[0].path,counterparts[0].path);
      pairs.set(counterparts[0].path,raws[0].path);
    }
  }
  return pairs;
}

export function clientFileTooltip(file:ClientRecordingAsset){
  if(file.kind==='project')return `${file.relative_path}\nDouble-click to open`;
  const metadata=file.recording_metadata;
  const embedded=/^\d{1,19}$/.test(metadata?.start_ns||'')&&/^(format\.com\.apple\.quicktime\.creationdate|(format|stream\.\d+)\.creation_time)$/.test(metadata?.start_source||'');
  const raw=embedded?Number(BigInt(metadata!.start_ns!)/1_000_000n):file.created_ms;
  const date=raw!=null?new Date(raw):null;
  const created=date&&Number.isFinite(date.getTime())
    ?`${date.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'})}, ${date.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',second:'2-digit'})}`
    :'Unavailable';
  return `${file.name}\nCreated (${embedded?'embedded':'filesystem'}): ${created}`;
}
