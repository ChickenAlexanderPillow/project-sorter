import {useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowUpRight,Circle,Square,Undo2,Pencil} from 'lucide-react';
import {visibleNoteDrawings} from './activeNoteRanges';
import type {Drawing} from './clientNotesSync';
import type {NoteTimelineMarker} from './TimelineNotes';

function Shape({value:d}:{value:Drawing}) {
  const dx=d.end_x-d.x, dy=d.end_y-d.y;
  const attrs={fill:'none',stroke:'white',strokeWidth:3,vectorEffect:'non-scaling-stroke',strokeLinecap:'round' as const};
  if(d.shape==='freehand')return <polyline {...attrs} strokeLinejoin="round" points={d.points?.map(pair=>pair.join(',')).join(' ')}/>;
  if(d.shape==='circle')return <ellipse {...attrs} cx={d.x+dx/2} cy={d.y+dy/2} rx={Math.abs(dx/2)} ry={Math.abs(dy/2)}/>;
  if(d.shape==='box')return <rect {...attrs} x={Math.min(d.x,d.end_x)} y={Math.min(d.y,d.end_y)} width={Math.abs(dx)} height={Math.abs(dy)}/>;
  const angle=Math.atan2(dy,dx);
  const head=(offset:number)=>[d.end_x-32*Math.cos(angle+offset),d.end_y-32*Math.sin(angle+offset)].join(' ');
  return <path {...attrs} d={['M',d.x,d.y,'L',d.end_x,d.end_y,'M',head(-.52),'L',d.end_x,d.end_y,head(.52)].join(' ')}/>;
}

export function FrameMarkup({video,marker,markers,time,active,close,onFirstStroke}:{onFirstStroke:(stroke:Drawing)=>void;video:HTMLVideoElement;marker?:NoteTimelineMarker;markers:NoteTimelineMarker[];time:number;active:boolean;close:()=>void}) {
  const [shape,setShape]=useState<Drawing['shape']>('freehand');
  const [draft,setDraft]=useState<Drawing|null>(null);
  const [box,setBox]=useState<React.CSSProperties>({});
  const pointer=useRef<number|null>(null);
  const stroke=useRef<Drawing|null>(null);
  function reset(){
    pointer.current=null;
    stroke.current=null;
    setDraft(null);
  }
  const host=video.closest<HTMLElement>('.pepper-preview-player');
  useLayoutEffect(()=>{
    if(!host)return;
    const position=()=>{
      const parent=host.getBoundingClientRect(),rect=video.getBoundingClientRect();
      const scale=Math.min(rect.width/video.videoWidth,rect.height/video.videoHeight);
      const width=video.videoWidth*scale,height=video.videoHeight*scale;
      if(width&&height)setBox({width,height,left:rect.left-parent.left+(rect.width-width)/2,top:rect.top-parent.top+(rect.height-height)/2});
    };
    const observer=new ResizeObserver(position);observer.observe(video);observer.observe(host);
    video.addEventListener('loadedmetadata',position);position();
    return()=>{observer.disconnect();video.removeEventListener('loadedmetadata',position);};
  },[host,video]);
  const drawings=marker?.drawings||[];
  const visible=active?drawings:visibleNoteDrawings(markers,time);
  if(!host||(!active&&!visible.length))return null;
  function point(e:React.PointerEvent<SVGSVGElement>) {
    const rect=e.currentTarget.getBoundingClientRect();
    const limit=(n:number)=>Math.round(Math.max(0,Math.min(1000,n)));
    return {x:limit((e.clientX-rect.left)*1000/rect.width),y:limit((e.clientY-rect.top)*1000/rect.height)};
  }
  function extend(e:React.PointerEvent<SVGSVGElement>){
    const current=stroke.current;
    if(!current||e.pointerId!==pointer.current)return;
    const {x,y}=point(e);
    if(Math.hypot(current.end_x-x,current.end_y-y)>=2){
      if(current.shape==='freehand')current.points?.push([x,y]);
      current.end_x=x;current.end_y=y;
    }
    return current;
  }
  return <>{createPortal(<div className={'frame-markup'+(active?' drawing':'')} style={box}>
    <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="Frame annotations"
      onPointerDown={e=>{
        if(!active||e.button!==0||!e.isPrimary)return;
        e.preventDefault();video.pause();pointer.current=e.pointerId;e.currentTarget.setPointerCapture(e.pointerId);
        const {x,y}=point(e);
        stroke.current={id:crypto.randomUUID(),shape,at:video.currentTime,x,y,end_x:x,end_y:y,
          points:shape==='freehand'?[[x,y]]:[]};
        setDraft({...stroke.current});
      }} onPointerMove={e=>{
        const current=extend(e);
        if(current)setDraft({...current});
      }} onPointerCancel={reset} onLostPointerCapture={reset} onPointerUp={e=>{
        const current=extend(e);
        if(!current)return;
        const valid=current.shape==='freehand'?(current.points?.length??0)>1:
          Math.hypot(current.x-current.end_x,current.y-current.end_y)>5;
        if(valid){
          if(marker)marker.onPatch?.({drawings:[...drawings,current]});
          else onFirstStroke(current);
        }
        reset();
      }}>
      {visible.map(d=><Shape key={d.id} value={d}/>)}{draft&&<Shape value={draft}/>}
    </svg>
  </div>,host)}
    {active&&<div className="frame-tools" role="toolbar" aria-label="Drawing tools">

      {([['freehand',Pencil],['circle',Circle],['box',Square],['arrow',ArrowUpRight]] as const).map(([type,Icon])=><button key={type} type="button" title={'Draw '+type} aria-label={'Draw '+type} aria-pressed={shape===type} onClick={()=>setShape(type)}><Icon size={14}/></button>)}
      <button type="button" aria-label="Undo drawing" title="Undo drawing" disabled={!drawings.length} onClick={()=>marker?.onPatch?.({drawings:drawings.slice(0,-1)})}><Undo2 size={14}/></button>
      <button type="button" aria-label="Finish drawing" title="Strokes are saved automatically" className="frame-finish" onClick={close}>Done</button>
    </div>}
  </>;
}
