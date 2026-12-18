export type Transfer = {source:string;phase:string;bytes_copied:number;file_size:number};
export type IngestProgressSnapshot = {
  transfers?:Transfer[];
  phase:string;source:string;completed:number;total:number;bytes_copied:number;file_size:number;completed_sources:string[];
};
export type CollectProgressState = {completed:string[];copying:string[];percent:number;count:number;total:number};
export const normalizeIngestPath=(path:string)=>path.replace(/\\/g,'/').replace(/^\/\/\?\/UNC\//i,'//').replace(/^\/\/\?\//,'').toLowerCase();
export const emptyCollectProgress=():CollectProgressState=>({completed:[],copying:[],percent:0,count:0,total:0});

/** Backend counters restart for each source; keep one verified, size-weighted batch. */
export function advanceCollectProgress(previous:CollectProgressState,sources:{path:string;size:number}[],progress:IngestProgressSnapshot):CollectProgressState{
  const keys=sources.map(file=>normalizeIngestPath(file.path));
  const known=new Set(keys);
  const current=keys.indexOf(normalizeIngestPath(progress.source));
  const completed=new Set(previous.completed);
  for(const path of progress.completed_sources||[]){const key=normalizeIngestPath(path);if(known.has(key))completed.add(key);}
  const copying=new Set(previous.copying);
  if(current>=0&&progress.phase==='collecting')copying.add(keys[current]);
  let fraction=0;
  if(current>=0&&!completed.has(keys[current])){
    if(progress.phase==='collecting'&&progress.file_size>0)fraction=Math.min(.9,Math.max(0,progress.bytes_copied/progress.file_size)*.9);
    else if(progress.phase==='verifying'&&copying.has(keys[current]))fraction=.95;
  }
  const totalBytes=sources.reduce((sum,file)=>sum+Math.max(1,file.size),0);
  const finishedBytes=sources.reduce((sum,file,index)=>sum+Math.max(1,file.size)*(completed.has(keys[index])?1:index===current?fraction:0),0);
  const count=keys.filter(key=>completed.has(key)).length;
  const percent=keys.length&&count===keys.length?100:Math.min(99,Math.max(previous.percent,Math.floor(finishedBytes/Math.max(1,totalBytes)*100)));
  return {completed:[...completed],copying:[...copying],percent,count,total:sources.length};
}

export function pendingCollectFiles<T extends {status:string}>(files:T[]):T[]{return files.filter(file=>file.status!=='Filed');}
export function recategorizePendingFiles<T extends {id:string;status:string;role:string;destinations?:string[]}>(files:T[],ids:string[],role:string):T[]{
  const selected=new Set(ids);
  return files.map(file=>selected.has(file.id)&&file.status!=='Filed'&&!file.destinations?.length?{...file,role}:file);
}

export function copySessionActive(lease:{locked:boolean;stale:boolean;collecting?:boolean},progress:{phase:string}|null):boolean{
  return lease.locked&&!lease.stale&&(Boolean(lease.collecting)||['collecting','inventorying','metadata','verifying'].includes(progress?.phase||''));
}
export function currentFilePercent(progress:{phase:string;bytes_copied:number;file_size:number}|null):number|null{
  return progress?.phase==='collecting'&&progress.file_size>0?Math.min(100,Math.max(0,Math.floor(progress.bytes_copied/progress.file_size*100))):null;
}
export function ingestActivityLabel(progress:{phase:string;source:string;bytes_copied:number;file_size:number}|null):string{
  const phase=progress?.phase==='collecting'?'Copying':progress?.phase==='verifying'?'Checking':progress?.phase==='metadata'?'Reading metadata':progress?.phase==='filing'?'Organising':'Finding media';
  const name=progress?.source.split(/[\\/]/).filter(Boolean).pop();const percent=currentFilePercent(progress);
  return `${phase}${name?` ${name}`:''}${percent!==null?` - ${percent}%`:''}`;
}

/** Size-weighted progress for the complete published batch. Legacy per-file
 * counters cannot supply an overall percentage without this inventory. */
export function overallCopiedPercent(progress:IngestProgressSnapshot|null,sources:{path:string;size:number}[]):number|null{
  if(!progress||!sources.length||progress.total!==sources.length||sources.some(file=>!Number.isFinite(file.size)||file.size<=0))return null;
  const key=(path:string)=>normalizeIngestPath(path);
  const completed=new Set((progress.completed_sources||[]).map(key));
  const transfers=progress.transfers?.length?progress.transfers:[progress];
  const partial=new Map<string,number>();
  const inventory=new Set(sources.map(file=>key(file.path)));
  for(const transfer of transfers){
    if(!transfer.source)continue;
    const path=key(transfer.source);
    if(!inventory.has(path))return null;
    if(['collecting','verifying'].includes(transfer.phase))partial.set(path,Math.max(0,transfer.bytes_copied));
  }
  const total=sources.reduce((sum,file)=>sum+file.size,0);
  const copied=sources.reduce((sum,file)=>{
    const path=key(file.path);
    return sum+(completed.has(path)?file.size:Math.min(file.size,partial.get(path)??0));
  },0);
  const allVerified=sources.every(file=>completed.has(key(file.path)));
  return Math.min(allVerified?100:99,Math.floor(copied/total*100));
}
