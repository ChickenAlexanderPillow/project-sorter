import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { MarkerTypes } from './NoteIssues';
import { FrameMarkup } from './FrameMarkup';
import type { Drawing, NoteReference, IssueType } from './clientNotesSync';
import { Repeat, PenLine, RotateCcw, Ellipsis, Maximize2, Minimize2, Pause, Play, BookmarkPlus, Volume2, VolumeX, X } from 'lucide-react';
import { NoteTimelineTrack } from './NoteTimelineTrack';
import { formatNoteTime, parseNoteTime, validNoteRange } from './noteTiming';
import { seekPreviewMedia } from './previewSeek';

export type NoteTimelineMarker={
  onContextMenu?:(event:React.MouseEvent)=>void;
  contextRequest?:number; issue?:IssueType; parent?:IssueType; completed?:boolean; activeNote?:boolean;
  readOnly?:boolean;replacement?:string;drawings?:NoteReference['drawings'];onPatch?:(patch:Partial<NoteReference>)=>void;
  seconds:number;endSeconds?:number;selected?:boolean;timecode:string;endTimecode?:string;text?:string;key:string;onSelect:(seconds?:number)=>void;onEdit?:(value:string,end?:string)=>void};
export type NoteTimelineProps={onScrub?:(time:number)=>void;expanded?:boolean;onToggleExpanded?:()=>void;markerFocusRequest?:number;timelineMarkers?:NoteTimelineMarker[];onAddTimestamp?:(seconds:number,endSeconds?:number,stroke?:Drawing,issue?:IssueType)=>string|void};

export function TimelineNotes({root,onScrub,timelineMarkers=[],onAddTimestamp,markerFocusRequest,expanded=false,onToggleExpanded}:{root:RefObject<HTMLElement|null>} & NoteTimelineProps){
  const [media,setMedia]=useState<HTMLMediaElement|null>(null);
  const [clock,setClock]=useState({time:0,duration:0});
  const [seekText,setSeekText]=useState<string|null>(null);
  const [timelineControls,setTimelineControls]=useState<HTMLDivElement|null>(null);
  const [transport,setTransport]=useState({paused:true,muted:false,volume:1,rate:1});
  const [tray,setTray]=useState(false);
  const trayTimer=useRef<number|undefined>(undefined);
  const closeTray=()=>{
    window.clearTimeout(trayTimer.current);
    setTray(false);
  };
  useEffect(()=>()=>window.clearTimeout(trayTimer.current),[]);
  const [error,setError]=useState('');
  const addTimestamp=useRef(onAddTimestamp);addTimestamp.current=onAddTimestamp;
  const scrubCallback=useRef(onScrub);
  scrubCallback.current=onScrub;
  const selected=timelineMarkers.find(marker=>marker.selected);
  const [drawing,setDrawing]=useState(false);
  const [loop,setLoop]=useState(false);
  const [pendingIn,setPendingIn]=useState<number|null>(null);
  const [review,setReview]=useState<{start:number;end:number}|null>(null);
  const drawnKey=useRef<string|null>(null);
  const reviewIssue=(marker:NoteTimelineMarker)=>{
    if(!media||!Number.isFinite(media.duration))return;
    const start=marker.seconds;
    const end=Math.min(media.duration,marker.endSeconds??marker.seconds+3);
    setDrawing(false);setReview({start,end});seekPreviewMedia(media,start);
    void media.play().catch(()=>setError('Press Play to review this issue.'));
  };
  useEffect(()=>{
    if(!selected || drawnKey.current!==selected.key)setDrawing(false);
    drawnKey.current=null;setReview(null);
    if(!media||!selected?.contextRequest||!clock.duration)return;
    const frame=requestAnimationFrame(()=>{
      media.pause();
      seekPreviewMedia(media,selected.seconds);
      setSeekText(null);
      root.current?.focus({preventScroll:true});
    });
    return()=>cancelAnimationFrame(frame);
  },[selected?.key,selected?.contextRequest,media,clock.duration]);
  // Crossing a different marker while setting In/Out must keep the pending In.
  useEffect(()=>{setPendingIn(null);},[media,markerFocusRequest]);
  useEffect(()=>{
    if(!media||!review)return;
    // Schedule only the review boundary. Normal playback needs no extra timer.
    let timeout:number|undefined;
    const check=()=>{
      window.clearTimeout(timeout);
      const remaining=review.end-media.currentTime;
      if(remaining>.015){
        if(!media.paused&&!media.seeking&&media.playbackRate>0)
          timeout=window.setTimeout(check,Math.max(20,remaining*1000/media.playbackRate));
        return;
      }
      if(loop){media.currentTime=review.start;void media.play().catch(()=>setReview(null));}
      else{media.pause();setReview(null);}
    };
    const events=['playing','pause','seeked','ended','ratechange'];
    events.forEach(event=>media.addEventListener(event,check));
    check();
    return()=>{window.clearTimeout(timeout);events.forEach(event=>media.removeEventListener(event,check));};
  },[review,media,loop]);
  useEffect(()=>{
    const node=root.current;if(!node)return;
    const closeOutside=(event:Event)=>node.querySelectorAll<HTMLDetailsElement>('.note-preview-menu[open]').forEach(menu=>{
      if(!menu.contains(event.target as Node))menu.open=false;
    });
    const closeOnEscape=(event:KeyboardEvent)=>{if(event.key==='Escape')node.querySelectorAll<HTMLDetailsElement>('.note-preview-menu[open]').forEach(menu=>{menu.open=false;});};
    document.addEventListener('click',closeOutside,true);node.addEventListener('keydown',closeOnEscape);
    return()=>{document.removeEventListener('click',closeOutside,true);node.removeEventListener('keydown',closeOnEscape);};
  },[root]);
  useEffect(()=>{
    const node=root.current;if(!node)return;
    const find=()=>setMedia(node.querySelector<HTMLMediaElement>('video,audio'));
    find();const observer=new MutationObserver(find);observer.observe(node,{childList:true,subtree:true});
    return()=>observer.disconnect();
  },[root]);
  useEffect(()=>{
    if(!media)return;
    setDrawing(false);setError('');setSeekText(null);
    const update=()=>setClock({time:media.currentTime,duration:Number.isFinite(media.duration)?media.duration:0});
    const updateTransport=()=>{if(!media.paused)setDrawing(false);setTransport({paused:media.paused,muted:media.muted,volume:media.volume,rate:media.playbackRate});};
    const scrub=()=>{setSeekText(null);setReview(null);update();scrubCallback.current?.(media.currentTime);};
    updateTransport();
    const transportEvents=['play','pause','ended','volumechange','ratechange'];
    transportEvents.forEach(event=>media.addEventListener(event,updateTransport));
    root.current?.addEventListener('pepper-time-scrub',scrub);
    update();const events=['timeupdate','seeking','seeked','loadedmetadata','durationchange'];
    events.forEach(event=>media.addEventListener(event,update));
    const node=root.current;
    return()=>{events.forEach(event=>media.removeEventListener(event,update));transportEvents.forEach(event=>media.removeEventListener(event,updateTransport));node?.removeEventListener('pepper-time-scrub',scrub);};
  },[media]);
  useEffect(()=>{
    const node=root.current,card=node?.closest<HTMLElement>('.cf-note-preview');
    if(!node||!card||!onAddTimestamp)return;
    let frame=0;
    const update=()=>{
      const controls=node.querySelector<HTMLElement>('.note-preview-console');
      if(!controls)return;
      const heading=card.querySelector<HTMLElement>('.cf-preview-heading')?.offsetHeight??33;
      const room=window.innerHeight-Math.max(0,card.getBoundingClientRect().top)-controls.offsetHeight-heading-18;
      const height=`${Math.max(180,Math.min(300,room))}px`;
      if(card.style.getPropertyValue('--note-stage-height')!==height)card.style.setProperty('--note-stage-height',height);
    };
    const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(update);};
    const observer=new ResizeObserver(schedule);
    const controls=node.querySelector('.note-preview-console');if(controls)observer.observe(controls);
    window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,true);schedule();
    return()=>{cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule,true);card.style.removeProperty('--note-stage-height');};
  },[root,media,!!onAddTimestamp]);
  const seek=(seconds:number)=>{
    if(!media||!clock.duration)return;
    setDrawing(false);setReview(null);media.pause();seekPreviewMedia(media,Math.max(0,Math.min(clock.duration,seconds)));
    setClock(current=>({...current,time:media.currentTime}));setSeekText(null);setError('');
  };
  const scrubTo=(seconds:number)=>{
    if(!media||!clock.duration)return;
    seek(seconds);
    onScrub?.(media.currentTime);
  };
  const nudge=(direction:number,step=1)=>{if(media)scrubTo(Math.floor(media.currentTime)+direction*step);};
  const togglePlayback=()=>{if(!media)return;if(media.paused)void media.play().catch(()=>setError('Playback could not start.'));else media.pause();};
  const locked = timelineMarkers.some(marker => marker.activeNote && marker.readOnly);
  useEffect(() => {
    if (locked) { setDrawing(false); setPendingIn(null); setTray(false); }
  }, [locked]);
  const createMarker=(seconds:number,until?:number,issue?:IssueType)=>{
    closeTray();
    if(!media||locked)return;
    setReview(null);setDrawing(false);
    media.pause();
    setPendingIn(null);
    const at=Math.max(0,Math.min(Math.floor(clock.duration),Math.floor(seconds)));

    setError('');
    seekPreviewMedia(media,at);
    addTimestamp.current?.(at,until,undefined,issue);
  };
  const annotate=()=>{
    if(!media||locked)return;
    if(drawing){setDrawing(false);return;}
    media.pause();
    setReview(null);
    setPendingIn(null);
    setDrawing(true);
  };
  const atPlayhead=selected && media && media.currentTime>=selected.seconds &&
    media.currentTime<(selected.endSeconds??selected.seconds+1) ? selected : undefined;
  const markIn=()=>{
    if(!media||locked)return;
    setDrawing(false);setReview(null);setPendingIn(Math.floor(media.currentTime));setError('');
  };
  const markOut=()=>{
    if(!media||locked)return;
    if(pendingIn===null){
      if(!selected){setError('Press I to mark the start first.');return;}
      const out=Math.floor(media.currentTime);
      if(!validNoteRange(selected.seconds,out,clock.duration)){setError('Move the playhead beyond In.');return;}
      selected.onEdit?.(selected.timecode,formatNoteTime(out));
      setError('');
      return;
    }
    const out=Math.floor(media.currentTime);
    if(out<=pendingIn){setError('Move the playhead beyond In.');return;}
    createMarker(pendingIn,out);
  };
  // Shortcuts apply only inside this player and never while typing.
  const actions=useRef({nudge,markIn,markOut,createMarker});actions.current={nudge,markIn,markOut,createMarker};
  useEffect(()=>{
    const node=root.current;if(!node||!onAddTimestamp)return;
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){closeTray();setDrawing(false);setPendingIn(null);setError('');return;}
      if(event.metaKey||event.altKey||(event.target as Element).closest('input,textarea,select,[contenteditable=true],.note-range-handle'))return;
      const key=event.key.toLowerCase();
      if(!['arrowleft','arrowright','m','i','o'].includes(key)||(event.ctrlKey&&key!=='arrowleft'&&key!=='arrowright'))return;
      event.preventDefault();event.stopPropagation();
      if(key==='arrowleft'||key==='arrowright')actions.current.nudge(key==='arrowleft'?-1:1,event.ctrlKey?10:event.shiftKey?5:1);
      else if(key==='m'&&media&&Number.isFinite(media.duration)&&media.duration>0){
        const now=Math.floor(media.currentTime);
        if(event.shiftKey&&now>0)actions.current.createMarker(Math.max(0,now-5),now);
        else actions.current.createMarker(now);
      }
      else if(key==='i')actions.current.markIn();else if(key==='o')actions.current.markOut();
    };
    node.addEventListener('keydown',onKey,true);return()=>node.removeEventListener('keydown',onKey,true);
  },[root,media,onAddTimestamp]);
  if(!media)return null;
  return onAddTimestamp&&root.current?createPortal(<section className="note-preview-console" aria-label="Preview controls" onPointerDown={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()}>

    <div className={'note-playback-bar'+(drawing?' is-drawing':'')} role="group" aria-label="Playback">
      <button type="button" className="note-play-toggle" aria-label={transport.paused?'Play preview':'Pause preview'} title={transport.paused?'Play':'Pause'} disabled={!clock.duration} onClick={togglePlayback}>{transport.paused?<Play size={17}/>:<Pause size={17}/>}</button>
      <div className="note-playback-clock">
        <input className="note-playhead" data-time-scrub aria-label="Playhead timestamp" title="Drag to scrub, or type a time. Arrow keys step by seconds; Shift 5s, Ctrl 10s." value={seekText??formatNoteTime(clock.time)} onChange={event=>setSeekText(event.target.value)} onKeyDown={event=>{
          if(event.key==='Enter'){event.preventDefault();const value=parseNoteTime(seekText??formatNoteTime(clock.time));if(value===null||value>clock.duration)setError('Enter a time within this media.');else scrubTo(value);}
          else if(event.key==='Escape')setSeekText(null);
          else if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();nudge(event.key==='ArrowUp'?1:-1,event.ctrlKey?10:event.shiftKey?5:1);}
        }} onBlur={()=>{if(seekText===null)return;const value=parseNoteTime(seekText);if(value===null||value>clock.duration)setError('Enter a time within this media.');else scrubTo(value);}}/>
        <span className="note-playback-duration">/ {formatNoteTime(clock.duration)}</span>
      </div>
      {media instanceof HTMLVideoElement&&<FrameMarkup video={media} markers={timelineMarkers} marker={drawing?atPlayhead:selected}
        onFirstStroke={stroke=>{
          const key=onAddTimestamp(Math.floor(stroke.at),undefined,stroke);
          if(key)drawnKey.current=key;
        }} time={clock.time} active={drawing} close={()=>setDrawing(false)}/>}
      <div className="note-playback-actions" hidden={drawing}>
        <div className="marker-add" onPointerEnter={event=>{
          if(!locked&&event.pointerType==='mouse'&&clock.duration){
            window.clearTimeout(trayTimer.current);
            trayTimer.current=window.setTimeout(()=>setTray(true),160);
          }
        }} onPointerLeave={closeTray}
          onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))closeTray();}}
          onKeyDown={event=>{
            if(event.key==='ArrowDown'){
              event.preventDefault();
              const group=event.currentTarget;
              setTray(true);
              requestAnimationFrame(()=>group.querySelector<HTMLButtonElement>('.marker-types button')?.focus());
            }
          }}>
          <button type="button" className="note-add-marker" aria-label="Add marker" aria-expanded={tray}
            title="Add marker (M)" disabled={locked||!clock.duration}
            onClick={()=>{if(media)createMarker(media.currentTime);}}><BookmarkPlus size={16}/></button>
          {tray&&<div className="marker-tray"><MarkerTypes choose={issue=>{if(media)createMarker(media.currentTime,undefined,issue);}}/></div>}
        </div>
        {media instanceof HTMLVideoElement&&<button type="button" title="Annotate this frame for the current note" aria-label="Annotate frame" disabled={locked||!clock.duration} aria-pressed={drawing} onClick={annotate}><PenLine size={14}/></button>}

        <button type="button" className="note-loop" disabled={!selected} aria-pressed={loop} title="Loop from the start of this timestamp" aria-label="Loop issue" onClick={()=>{
          setLoop(!loop);if(!loop&&selected)reviewIssue(selected);
        }}><Repeat size={13}/></button>
        <div className="note-zoom-slot" ref={setTimelineControls}/>
        <button type="button" aria-label={transport.muted?'Unmute preview':'Mute preview'} title={transport.muted?'Unmute':'Mute'} onClick={()=>{if(media)media.muted=!media.muted;}}>{transport.muted||transport.volume===0?<VolumeX size={14}/>:<Volume2 size={14}/>}</button>
        {onToggleExpanded&&<button type="button" title={expanded?'Restore preview':'Expand preview'} aria-label={expanded?'Restore preview':'Expand preview'} aria-pressed={expanded} onClick={onToggleExpanded}>{expanded?<Minimize2 size={15}/>:<Maximize2 size={15}/>}</button>}
        <details className="note-preview-menu"><summary aria-label="More playback controls" title="More playback controls"><Ellipsis size={15}/></summary><div className="note-preview-menu-content">
          <button type="button" title="Shift + M" disabled={locked||!clock.duration} onClick={e=>{
            e.currentTarget.closest('details')?.removeAttribute('open');
            if(media){const now=Math.floor(media.currentTime);createMarker(Math.max(0,now-5),now||undefined);}
          }}><RotateCcw size={13}/>Last 5 seconds</button>
          <button type="button" aria-label={`Playback speed ${transport.rate}x`} onClick={()=>{if(media){const rates=[1,2,4];media.playbackRate=rates[(rates.indexOf(transport.rate)+1)%rates.length];}}}><span>Speed</span><strong>{transport.rate}x</strong></button>
          <label className="note-menu-volume"><span>Volume</span><input type="range" aria-label="Preview volume" min={0} max={1} step={.05} value={transport.muted?0:transport.volume} onChange={event=>{if(media){media.muted=false;media.volume=Number(event.target.value);}}}/></label>
        </div></details>
      </div>
    </div>
    {pendingIn!==null&&<div className="issue-in">In {formatNoteTime(pendingIn)} <button type="button" onClick={markOut}>Set out (O)</button><button type="button" aria-label="Cancel range" onClick={()=>setPendingIn(null)}><X size={12}/></button></div>}
    <NoteTimelineTrack controlsTarget={timelineControls} duration={clock.duration} time={clock.time} markers={timelineMarkers} focusRequest={markerFocusRequest} onSeek={seek} onScrub={scrubTo} onAdd={(seconds,end)=>{seek(seconds);createMarker(seconds,end);}} onSelect={(marker,seconds)=>{marker.onSelect(seconds);seek(seconds??marker.seconds);}}/>
    {error&&<div className="note-time-error" role="alert">{error}</div>}
  </section>,root.current):null;
}
