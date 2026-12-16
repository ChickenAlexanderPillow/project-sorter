export function markerViewport(duration:number,start:number,end=start){
  const span=Math.min(duration,Math.max(10,Math.max(0,end-start)*1.6));
  return {zoom:duration>0&&span>0?Math.max(1,duration/span):1,center:Math.max(span/2,Math.min(duration-span/2,(start+end)/2))};
}
export function timelineSecond(clientX:number,left:number,width:number,duration:number){
  return Math.max(0,Math.min(Math.floor(duration),Math.floor((clientX-left)/Math.max(1,width)*duration)));
}
export function timelineZoomScroll(scroll:number,oldContentWidth:number,newContentWidth:number,pointer:number,viewportWidth:number,padding=12){
  const ratio=Math.max(0,Math.min(1,(scroll+pointer-padding)/Math.max(1,oldContentWidth-padding*2)));
  return Math.max(0,Math.min(Math.max(0,newContentWidth-viewportWidth),padding+ratio*Math.max(1,newContentWidth-padding*2)-pointer));
}
export function moveRangeBoundary(start:number,end:number,target:number,boundary:'in'|'out',duration:number){
  const second=Math.max(0,Math.min(Math.floor(duration),Math.floor(target)));
  return boundary==='in'?{start:Math.min(end-1,second),end}:{start,end:Math.max(start+1,second)};
}
/** The painted edges and trim handles share the playhead's time scale.
 * Hit area padding belongs to the interaction layer only. */
export function timelinePercent(seconds:number,duration:number) {
  return duration>0?Math.max(0,Math.min(1,seconds/duration))*100:0;
}

/** Keep overlapping blocks and their click targets on distinct rows. */
export function markerLanes(markers:{key:string;seconds:number;endSeconds?:number;selected?:boolean}[],duration:number,width:number){
  const ends:number[]=[],rows:Record<string,number>={};
  for(const marker of [...markers].sort((a,b)=>a.seconds-b.seconds||a.key.localeCompare(b.key))){
    const x=marker.seconds/Math.max(1,duration)*width;
    const isRange=marker.endSeconds!==undefined&&marker.endSeconds>marker.seconds;
    const span=isRange?(marker.endSeconds!-marker.seconds)/Math.max(1,duration)*width:16;
    // Reserve the grips even before selection so neighbouring blocks stay put.
    const margin=isRange?14+Math.max(0,(18-span)/2):0;
    const left=x-(isRange?margin:8),right=x+(isRange?span+margin:8);
    let row=ends.findIndex(end=>end+6<=left);
    if(row<0)row=ends.length;
    ends[row]=right;rows[marker.key]=row;
  }
  return {rows,count:Math.max(1,ends.length)};
}

export function rangeFromDrag(origin:number, current:number, duration:number) {
  const clamp=(n:number)=>Math.max(0,Math.min(Math.floor(duration),Math.round(n)));
  const start=clamp(Math.min(origin,current)),end=clamp(Math.max(origin,current));
  return end>start?{start,end}:null;
}

/** Only generate the visible portion, even when zoomed into long recordings. */
export function rulerTicks(duration:number, pixels:number, offset:number, viewport:number) {
  if(!(duration>0&&pixels>0&&viewport>0))return [];
  const pxPerSec=pixels/duration;
  const step=[1,2,5,10,15,30,60,120,300,600,900,1800,3600,7200,14400,28800,86400]
    .find(n=>n*pxPerSec>=72)??Math.ceil(72/pxPerSec);
  const ticks:{seconds:number;major:boolean;x:number}[]=[];
  const minor=step/5;
  const first=Math.max(0,Math.floor((offset-60)/(pxPerSec*minor)));
  const last=Math.min(Math.floor(duration/minor),Math.ceil((offset+viewport+60)/(pxPerSec*minor)));
  for(let i=first;i<=last;i++){
    const seconds=i*minor;
    ticks.push({seconds,major:i%5===0,x:seconds*pxPerSec});
  }
  return ticks;
}
/** Give a point an editable duration without moving its start. */
export function defaultRangeEnd(start:number,duration:number) {
  const end=Math.min(start+5,Math.floor(duration));
  return end>start?end:null;
}
