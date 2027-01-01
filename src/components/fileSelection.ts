/** Selection follows the visible section order, including across dividers. */
export function selectFilePaths(current:string[], ordered:string[], path:string, anchor:string|null, extend=false, toggle=false):string[] {
  const allowed=new Set(ordered);
  const selected=current.filter(item=>allowed.has(item));
  if(extend&&anchor&&allowed.has(anchor)) {
    const a=ordered.indexOf(anchor),b=ordered.indexOf(path);
    const range=ordered.slice(Math.min(a,b),Math.max(a,b)+1);
    return toggle?[...new Set([...selected,...range])]:range;
  }
  return toggle?(selected.includes(path)?selected.filter(item=>item!==path):[...selected,path]):[path];
}
/** Keep a raw/clean or raw/proxy counterpart in the same selection. */
export function applyPairedSelection(previous:string[], next:string[], clicked:string, pairs:Map<string,string>, ordered:string[], toggle=false):string[] {
  const pair=pairs.get(clicked);
  if(!pair||!ordered.includes(pair))return next;
  if(toggle&&previous.includes(clicked))return next.filter(item=>item!==pair);
  if(next.includes(pair))return next;
  const selected=new Set([...next,pair]);
  return ordered.filter(item=>selected.has(item));
}
export function collapsePairedSelection<T extends {path:string;variant:string}>(files:T[], pairs:Map<string,string>, focus:string|null):T[] {
  const selected=new Set(files.map(file=>file.path));
  const kept:T[]=[];
  const seen=new Set<string>();
  for(const file of files){
    if(seen.has(file.path))continue;
    const pairPath=pairs.get(file.path);
    const pair=pairPath&&selected.has(pairPath)?files.find(item=>item.path===pairPath):undefined;
    if(!pair){seen.add(file.path);kept.push(file);continue;}
    seen.add(file.path);seen.add(pair.path);
    const focused=files.find(item=>item.path===focus&&(item.path===file.path||item.path===pair.path));
    kept.push(focused|| (file.variant==='Raw'?file:pair.variant==='Raw'?pair:file));
  }
  return kept;
}
