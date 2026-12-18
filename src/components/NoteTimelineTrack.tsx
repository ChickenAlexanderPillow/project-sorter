import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent} from 'react';
import {IssueIcon,issueName} from './NoteIssues';
import {Focus,Minus,Plus,ScanLine,Search} from 'lucide-react';
import {createPortal} from 'react-dom';
import type {NoteTimelineMarker} from './TimelineNotes';
import {formatNoteTime} from './noteTiming';
import {timelinePercent,rangeFromDrag,rulerTicks,markerLanes,markerViewport,moveRangeBoundary,timelineSecond,timelineZoomScroll} from './noteTimelineGeometry';
import {noteRangeContains} from './activeNoteRanges';

// Half the minimum icon width plus a trim handle on each outer edge.
const gutter=23;
type Props={controlsTarget?:HTMLElement|null;duration:number;time:number;markers:NoteTimelineMarker[];focusRequest?:number;onSeek:(second:number)=>void;onScrub:(second:number)=>void;onSelect:(marker:NoteTimelineMarker,second?:number)=>void;onAdd:(second:number,end?:number)=>void};
export function NoteTimelineTrack({duration,time,markers,focusRequest,onSeek,onScrub,onSelect,onAdd,controlsTarget}:Props){
  const viewport=useRef<HTMLDivElement>(null),track=useRef<HTMLDivElement>(null),lane=useRef<HTMLDivElement>(null);
  const [zoom,setZoom]=useState(1),[width,setWidth]=useState(0),[scroll,setScroll]=useState(0);
  const [drag,setDrag]=useState<{key:string;start:number;end:number;boundary:'in'|'out'}|null>(null);
  const pendingCenter=useRef<number|null>(null);
  const pendingAnchor=useRef<{scroll:number;width:number;pointer:number}|null>(null);
  const zoomValue=useRef(zoom);zoomValue.current=zoom;
  const suppressHandleClick=useRef(false);
  const slide=useRef<{id:number;origin:number;start:number;end:number;moved:boolean}|null>(null);
  const ignoreClick=useRef(false);
  const activeDrag=useRef<{id:number;origin:number;marker:NoteTimelineMarker;start:number;end:number;boundary:'in'|'out'}|null>(null);
  const selected=markers.find(marker=>marker.selected);
  const pixels=Math.max(1,width*zoom-2*gutter);
  const lanes=markerLanes(markers,duration,pixels);
  const rowHeight=28;
  const laneHeight=markers.length?lanes.count*rowHeight:0;
  const ticks=rulerTicks(duration,pixels,scroll,width);
  const pending=useRef<{id:number;x:number;from:number;range:boolean}|null>(null);
  const [selection,setSelection]=useState<{start:number;end:number}|null>(null);
  const preview=selection??drag;
  const [hoveredKey,setHoveredKey]=useState<string|null>(null);
  const [focusedKey,setFocusedKey]=useState<string|null>(null);
  const inspected=markers.find(marker=>marker.key===(hoveredKey??focusedKey));
  const activeRange=markers.find(marker=>marker.selected&&noteRangeContains(time,marker.seconds,marker.endSeconds))
    ?? markers.find(marker=>marker.activeNote&&noteRangeContains(time,marker.seconds,marker.endSeconds))
    ?? markers.find(marker=>noteRangeContains(time,marker.seconds,marker.endSeconds));
  const positionAt=(x:number)=>{
    const bounds=lane.current!.getBoundingClientRect();
    return Math.max(0,Math.min(duration,(x-bounds.left)/Math.max(1,bounds.width)*duration));
  };
  function cancelSelection(){
    pending.current=null;
    setSelection(null);
  }
  const compact=(seconds:number)=>formatNoteTime(Math.round(seconds)).replace(/^00:/,'');
  useEffect(()=>{
    if(!selection&&!drag)return;
    const cancel=(event:KeyboardEvent)=>{
      if(event.key!=='Escape')return;
      cancelSelection();
      activeDrag.current=null;
      slide.current=null;
      setDrag(null);
    };
    window.addEventListener('keydown',cancel);
    return()=>window.removeEventListener('keydown',cancel);
  },[!!selection,!!drag]);
  const maxZoom=Math.max(1,duration/10);
  const focusMarker=(marker:NoteTimelineMarker)=>{
    const view=markerViewport(duration,marker.seconds,marker.endSeconds);
    pendingAnchor.current=null;pendingCenter.current=view.center;setZoom(view.zoom);
    // Recenter even when the zoom factor has not changed.
    if(viewport.current){viewport.current.scrollLeft=(view.center/duration*view.zoom-.5)*viewport.current.clientWidth;}
  };
  useEffect(()=>{
    const element=viewport.current;
    if(!selected?.contextRequest||!element||!duration)return;
    // Preserve the editor's zoom. Only pan when the selection is off screen.
    const x=gutter+selected.seconds/duration*(element.scrollWidth-2*gutter);
    if(x<element.scrollLeft+10||x>element.scrollLeft+element.clientWidth-10)
      element.scrollLeft=x-element.clientWidth/2;
  },[selected?.key,focusRequest,duration]);
  useEffect(()=>{
    const element=viewport.current;if(!element)return;
    const observer=new ResizeObserver(()=>setWidth(element.clientWidth));observer.observe(element);setWidth(element.clientWidth);
    return()=>observer.disconnect();
  },[]);
  useLayoutEffect(()=>{
    const element=viewport.current;if(!element||!duration)return;
    if(pendingAnchor.current){
      const anchor=pendingAnchor.current;
      element.scrollLeft=timelineZoomScroll(anchor.scroll,anchor.width,element.scrollWidth,anchor.pointer,element.clientWidth,gutter);
      pendingAnchor.current=null;setScroll(element.scrollLeft);return;
    }
    if(pendingCenter.current===null)return;
    element.scrollLeft=pendingCenter.current/duration*element.scrollWidth-element.clientWidth/2;
    pendingCenter.current=null;setScroll(element.scrollLeft);
  },[zoom,width,duration]);
  useEffect(()=>{
    const element=viewport.current;if(!element)return;
    let pan:{id:number;x:number;scroll:number}|null=null;
    const wheel=(event:WheelEvent)=>{
      if(!duration)return;
      event.preventDefault();event.stopPropagation();
      if(activeDrag.current||slide.current||pending.current)return;
      if(event.deltaY===0){element.scrollLeft+=event.deltaX;return;}
      const pixels=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?element.clientWidth:1);
      const next=Math.max(1,Math.min(maxZoom,zoomValue.current*Math.exp(-Math.max(-500,Math.min(500,pixels))*.003)));
      if(Math.abs(next-zoomValue.current)<.0001)return;
      pendingCenter.current=null;
      pendingAnchor.current={scroll:element.scrollLeft,width:element.scrollWidth,pointer:event.clientX-element.getBoundingClientRect().left};
      zoomValue.current=next;setZoom(next);
    };
    const down=(event:globalThis.PointerEvent)=>{
      if(event.button!==1)return;
      event.preventDefault();event.stopPropagation();
      pan={id:event.pointerId,x:event.clientX,scroll:element.scrollLeft};
      element.setPointerCapture(event.pointerId);element.classList.add('is-panning');
    };
    const move=(event:globalThis.PointerEvent)=>{
      if(!pan||pan.id!==event.pointerId)return;
      element.scrollLeft=pan.scroll-(event.clientX-pan.x);event.preventDefault();event.stopPropagation();
    };
    const finish=(event:globalThis.PointerEvent)=>{
      if(!pan||pan.id!==event.pointerId)return;
      pan=null;element.classList.remove('is-panning');
      if(element.hasPointerCapture(event.pointerId))element.releasePointerCapture(event.pointerId);
      event.preventDefault();event.stopPropagation();
    };
    const preventAutoScroll=(event:MouseEvent)=>{if(event.button===1){event.preventDefault();event.stopPropagation();}};
    element.addEventListener('wheel',wheel,{passive:false});
    element.addEventListener('pointerdown',down,true);element.addEventListener('pointermove',move,true);element.addEventListener('pointerup',finish,true);element.addEventListener('pointercancel',finish,true);element.addEventListener('lostpointercapture',finish,true);
    element.addEventListener('mousedown',preventAutoScroll,true);element.addEventListener('auxclick',preventAutoScroll,true);
    return()=>{
      if(pan&&element.hasPointerCapture(pan.id))element.releasePointerCapture(pan.id);
      element.classList.remove('is-panning');
      element.removeEventListener('wheel',wheel);element.removeEventListener('pointerdown',down,true);element.removeEventListener('pointermove',move,true);element.removeEventListener('pointerup',finish,true);element.removeEventListener('pointercancel',finish,true);element.removeEventListener('lostpointercapture',finish,true);
      element.removeEventListener('mousedown',preventAutoScroll,true);element.removeEventListener('auxclick',preventAutoScroll,true);
    };
  },[duration,maxZoom]);
  const changeZoom=(next:number)=>{
    const element=viewport.current;
    pendingAnchor.current=null;
    pendingCenter.current=element?((element.scrollLeft+element.clientWidth/2)/Math.max(1,element.scrollWidth))*duration:time;
    setZoom(Math.max(1,Math.min(maxZoom,next)));
  };
  const select=(marker:NoteTimelineMarker,second=marker.seconds)=>onSelect(marker,second);
  const commitRange=(marker:NoteTimelineMarker,start:number,end:number,boundary:'in'|'out')=>{
    const timecode=formatNoteTime(start),endTimecode=formatNoteTime(end);
    marker.onEdit?.(timecode,endTimecode);
    onSelect({...marker,seconds:start,endSeconds:end,timecode,endTimecode},boundary==='in'?start:end);
  };
  const finishDrag=(event:PointerEvent<HTMLButtonElement>,cancel=false)=>{
    const current=activeDrag.current;if(!current||current.id!==event.pointerId)return;
    activeDrag.current=null;setDrag(null);
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
    suppressHandleClick.current=true;
    if(!cancel){
      if(current.start!==current.marker.seconds||current.end!==current.marker.endSeconds)
        commitRange(current.marker,current.start,current.end,current.boundary);
      else onSeek(current.boundary==='in'?current.start:current.end);
    }
    event.stopPropagation();
  };
  const handle=(marker:NoteTimelineMarker,boundary:'in'|'out',at:number)=><button type="button" className={`note-range-handle ${boundary}`} key={`${marker.key}-${boundary}`} style={{left:`${timelinePercent(at,duration)}%`,top:lanes.rows[marker.key]*rowHeight+2}} title={`Drag ${boundary==='in'?'In':'Out'} point. Hold Shift for fine adjustment`} aria-label={`${boundary==='in'?'In':'Out'} point ${formatNoteTime(at)}`} onPointerDown={event=>{
    if(event.button!==0)return;event.preventDefault();event.stopPropagation();
    suppressHandleClick.current=false;
    activeDrag.current={id:event.pointerId,origin:event.clientX,marker,start:marker.seconds,end:marker.endSeconds!,boundary};
    event.currentTarget.setPointerCapture(event.pointerId);
  }} onPointerMove={event=>{
    const current=activeDrag.current,element=lane.current;if(!current||current.id!==event.pointerId||!element)return;
    const scale=duration/element.getBoundingClientRect().width;
    const delta=Math.round((event.clientX-current.origin)*(event.shiftKey?Math.min(scale,.1):scale));
    const second=(boundary==='in'?current.marker.seconds:current.marker.endSeconds!)+delta;
    const next=moveRangeBoundary(current.start,current.end,second,current.boundary,duration);
    if(next.start===current.start&&next.end===current.end)return;
    current.start=next.start;current.end=next.end;setDrag({key:marker.key,...next,boundary});
    onSeek(boundary==='in'?next.start:next.end);event.stopPropagation();
  }} onPointerUp={event=>finishDrag(event)} onPointerCancel={event=>finishDrag(event,true)} onLostPointerCapture={event=>finishDrag(event,true)} onClick={event=>{event.stopPropagation();if(suppressHandleClick.current){suppressHandleClick.current=false;return;}onSeek(at);}} onKeyDown={event=>{
    if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;event.preventDefault();event.stopPropagation();
    const next=moveRangeBoundary(marker.seconds,marker.endSeconds!,at+(event.key==='ArrowLeft'?-1:1),boundary,duration);
    commitRange(marker,next.start,next.end,boundary);
  }}><span aria-hidden="true"/></button>;
  const controls=<details className="note-preview-menu note-zoom-menu"><summary aria-label="Timeline zoom" title="Timeline zoom"><Search size={14}/></summary><div className="note-preview-menu-content">
      <button type="button" title="Zoom out" aria-label="Zoom out timeline" disabled={zoom<=1} onClick={()=>changeZoom(zoom/2)}><Minus size={13}/><span>Zoom out</span></button>
      <button type="button" title="Zoom in" aria-label="Zoom in timeline" disabled={zoom>=maxZoom} onClick={()=>changeZoom(zoom*2)}><Plus size={13}/><span>Zoom in</span></button>
      <button type="button" title="Fit whole recording" aria-label="Fit whole recording" onClick={()=>{pendingCenter.current=duration/2;setZoom(1);if(viewport.current)viewport.current.scrollLeft=0;}}><ScanLine size={13}/><span>Fit recording</span></button>
      <button type="button" title="Zoom to selected marker" aria-label="Zoom to selected marker" disabled={!selected} onClick={()=>{if(selected)focusMarker(selected);}}><Focus size={13}/><span>Fit selection</span></button>
    </div></details>;
  return <div className="note-timeline" role="group" aria-label="Marker timeline">
    {controlsTarget?createPortal(controls,controlsTarget):controls}
    <div className="note-timeline-viewport" title="Scroll to zoom. Middle-drag to pan. Double-click a marker to fit it." ref={viewport} onScroll={event=>setScroll(event.currentTarget.scrollLeft)}>
      <div className="note-timeline-track" ref={track} style={{width:`${zoom*100}%`,paddingInline:gutter}}>
        <div className="note-ruler" aria-hidden="true">
          {ticks.map(tick=><span key={tick.seconds} className={tick.major?'major':''} style={{left:tick.x}}>
            {tick.major&&<span style={{transform:tick.x<24?'none':pixels-tick.x<24?'translateX(-100%)':'translateX(-50%)'}}>{compact(tick.seconds)}</span>}
          </span>)}
        </div>
        <div className="note-marker-lane" ref={lane} role="group" aria-label="Markers" style={{height:laneHeight+23}}
          title="Drag to scrub"
          onPointerDown={event=>{
            const range=!!(event.target as Element).closest('.note-range-strip');
            if(!duration||event.button!==0||!event.isPrimary||(!range&&event.target!==event.currentTarget))return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            const from=positionAt(event.clientX);
            pending.current={id:event.pointerId,x:event.clientX,from,range};
            if(range)onSeek(from);else onScrub(from);
          }}
          onPointerMove={event=>{
            const anchor=pending.current;
            if(!anchor||anchor.id!==event.pointerId)return;
            const to=positionAt(event.clientX);
            setSelection(anchor.range&&Math.abs(event.clientX-anchor.x)>=5?rangeFromDrag(anchor.from,to,duration):null);
            if(anchor.range)onSeek(to);else onScrub(to);
          }}
          onPointerUp={event=>{
            const anchor=pending.current;
            if(!anchor||anchor.id!==event.pointerId)return;
            const to=positionAt(event.clientX);
            const range=anchor.range&&Math.abs(event.clientX-anchor.x)>=5?rangeFromDrag(anchor.from,to,duration):null;
            cancelSelection();
            if(range)onAdd(range.start,range.end);
            else onScrub(to);
          }}
          onPointerCancel={cancelSelection} onLostPointerCapture={event=>{if(event.target===event.currentTarget)cancelSelection();}}
          onDoubleClick={event=>{if(event.target===event.currentTarget&&duration)onAdd(Math.floor(positionAt(event.clientX)));}}>
          <div className="note-range-strip" title="Drag here to create a range" style={{left:scroll,width:Math.max(1,width-2*gutter)}}>{preview?
            <strong>{compact(preview.start)} &ndash; {compact(preview.end)} &nbsp; {preview.end-preview.start}s</strong>:
            inspected?<strong className="note-marker-readout">
              <span>{issueName(inspected.issue||inspected.parent)}</span>
              {compact(inspected.seconds)}{inspected.endSeconds!==undefined&&<> &ndash; {compact(inspected.endSeconds)}</>}
            </strong>:activeRange&&activeRange.endSeconds!==undefined?
            <strong aria-label="Active timestamp">{compact(activeRange.seconds)} &ndash; {compact(activeRange.endSeconds)}</strong>:
            <span>Drag for range</span>}</div>
          {selection&&<div className="note-range-draft" style={{left:selection.start/duration*100+'%',width:(selection.end-selection.start)/duration*100+'%'}}/>}
          {markers.map(marker=>{
            const first=drag?.key===marker.key?drag.start:marker.seconds,last=drag?.key===marker.key?drag.end:marker.endSeconds;
            const isRange=last!==undefined&&last>first;
            const startPercent=timelinePercent(first,duration);
            const span=isRange?timelinePercent(last,duration)-startPercent:0;
            const rangeWidth=span*pixels/100;
            // Centre the glyph in the visible portion when zoomed into a long range.
            const startX=gutter+startPercent*pixels/100-scroll;
            const visibleMid=(Math.max(0,-startX)+Math.min(rangeWidth,width-startX))/2;
            const iconX=rangeWidth<18?rangeWidth/2:Math.max(9,Math.min(rangeWidth-9,visibleMid));
            const handles=duration>0&&marker.selected&&isRange;
            const active=noteRangeContains(time,first,last);
            return <div className={isRange&&rangeWidth<18?'note-lane-marker narrow':'note-lane-marker'}
              style={{'--grip-offset':Math.max(0,(18-rangeWidth)/2)+'px'} as React.CSSProperties} key={marker.key}>
              <button type="button" className={`note-marker-block ${marker.completed?'done':''} ${isRange?'range':'point'} ${active?'playback-active':''}`}
                aria-current={active?'time':undefined} aria-pressed={!!marker.selected}
                aria-label={`${isRange?'Select range':'Select marker'} ${marker.timecode}${marker.endTimecode?` to ${marker.endTimecode}`:''}: ${issueName(marker.issue||marker.parent)}, ${marker.text||'Untitled note'}`}
                onPointerEnter={()=>setHoveredKey(marker.key)} onPointerLeave={()=>setHoveredKey(null)}
                onFocus={event=>{if(event.currentTarget.matches(':focus-visible'))setFocusedKey(marker.key);}}
                onBlur={()=>setFocusedKey(null)}
                style={{top:lanes.rows[marker.key]*rowHeight+2,left:`${startPercent}%`,width:isRange?`${span}%`:undefined}} onPointerDown={event=>{
                ignoreClick.current=false;
                if(!marker.onEdit||!isRange||event.button!==0)return;
                slide.current={id:event.pointerId,origin:event.clientX,start:marker.seconds,end:marker.endSeconds!,moved:false};
                event.currentTarget.setPointerCapture(event.pointerId);
              }} onPointerMove={event=>{
                const source=slide.current;
                if(!source||event.pointerId!==source.id||!lane.current||Math.abs(event.clientX-source.origin)<4&&!source.moved)return;
                const delta=Math.round((event.clientX-source.origin)*duration/lane.current.getBoundingClientRect().width);
                const span=marker.endSeconds!-marker.seconds;
                source.start=Math.max(0,Math.min(Math.floor(duration)-span,marker.seconds+delta));
                source.end=source.start+span;source.moved=true;
                setDrag({key:marker.key,start:source.start,end:source.end,boundary:'in'});
                onSeek(source.start);
              }} onPointerUp={event=>{
                const source=slide.current;
                if(!source||event.pointerId!==source.id)return;
                slide.current=null;setDrag(null);
                if(source.moved){ignoreClick.current=true;commitRange(marker,source.start,source.end,'in');}
              }} onPointerCancel={()=>{slide.current=null;setDrag(null);}}
              onContextMenu={marker.onContextMenu} onClick={event=>{event.stopPropagation();if(ignoreClick.current){ignoreClick.current=false;return;}select(marker);}} onDoubleClick={event=>{event.stopPropagation();focusMarker(marker);}} onKeyDown={event=>{
                event.stopPropagation();if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();marker.onEdit?.('');}
              }}>{!isRange?<IssueIcon type={marker.issue||marker.parent} size={15}/>:<span style={{left:iconX}}><IssueIcon type={marker.issue||marker.parent} size={15}/></span>}</button>
              {handles&&marker.onEdit&&<>{handle(marker,'in',first)}{handle(marker,'out',last!)}</>}
            </div>;
          })}
        </div>
        <span className="note-timeline-playhead" aria-hidden="true" style={{height:laneHeight+15,top:14,left:`calc(${gutter}px + (100% - ${2*gutter}px) * ${timelinePercent(time,duration)/100})`}}/>
        <input className="note-timeline-seek" style={{left:gutter-6,width:`calc(100% - ${2*gutter-12}px)`}} title="Drag to scrub. Double-click to add a marker." type="range" min={0} max={duration||1} step="any" value={Math.min(time,duration||1)} aria-valuetext={formatNoteTime(time)} disabled={!duration} aria-label="Seek recording" onKeyDown={event=>{
          if(event.key==='ArrowRight'||event.key==='ArrowLeft'){
            event.preventDefault();onScrub(time+(event.key==='ArrowRight'?1:-1)*(event.shiftKey?5:1));
          }
        }} onChange={event=>onScrub(event.currentTarget.valueAsNumber)}
          onPointerUp={event=>{
            // Clicking the stationary thumb after deselection emits no change event.
            if(event.button===0&&event.isPrimary)onScrub(event.currentTarget.valueAsNumber);
          }} onDoubleClick={event=>{
          event.preventDefault();event.stopPropagation();const box=lane.current?.getBoundingClientRect();if(box)onAdd(timelineSecond(event.clientX,box.left,box.width,duration));
        }}/>
      </div>
    </div>
  </div>;
}
