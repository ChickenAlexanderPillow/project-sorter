import {parseNoteTime} from './noteTiming.ts';

/** Out is exclusive: adjacent ranges do not both light up at their shared boundary. */
export function noteRangeContains(time:number,start:number,end?:number){
  return Number.isFinite(time)&&end!==undefined&&end>start&&time>=start&&time<end;
}

/** Points occupy their displayed second. Keep the current hit through overlaps,
 * otherwise prefer a point, then the shortest range under the playhead. */
export function scrubMarker<T extends {seconds:number;endSeconds?:number;selected?:boolean}>(
  markers:readonly T[],time:number,
):T|undefined {
  let hit:T|undefined;
  let best=Infinity;
  for(const marker of markers){
    const {seconds,endSeconds}=marker;
    if(!noteRangeContains(time,seconds,endSeconds??seconds+1))continue;
    if(marker.selected)return marker;
    const span=endSeconds===undefined?0:endSeconds-seconds;
    if(span<best){hit=marker;best=span;}
  }
  return hit;
}
export function activeNoteRangeIds(markers:{taskId:string;referenceId:string;timecode:string;end_timecode?:string}[],time:number){
  return markers.filter(marker=>{
    const first=parseNoteTime(marker.timecode),last=marker.end_timecode?parseNoteTime(marker.end_timecode):null;
    return first!==null&&last!==null&&noteRangeContains(time,first,last);
  }).map(marker=>`${marker.taskId}:${marker.referenceId}`);
}

// Keep point annotations visible briefly. Timed ranges follow their trimmed bounds.
export function visibleNoteDrawings<T>(markers: readonly {
  activeNote?: boolean; seconds: number; endSeconds?: number; drawings?: T[];
}[], time: number): T[] {
  return markers.flatMap(marker => {
    if (!marker.activeNote || !marker.drawings?.length) return [];
    const {seconds, endSeconds} = marker;
    const visible = endSeconds === undefined
      ? time >= seconds - 1 && time <= seconds + 3
      : noteRangeContains(time, seconds, endSeconds);
    return visible ? marker.drawings : [];
  });
}
