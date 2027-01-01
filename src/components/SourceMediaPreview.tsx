import type { NoteTimelineMarker, NoteTimelineProps } from './TimelineNotes';
import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Headphones, FileVideo, Image as ImageIcon } from "lucide-react";
import { InlineVideoPlayer } from "./InlineVideoPlayer";
import { InlineAudioPlayer } from "./InlineAudioPlayer";
import { mediaKind } from "./MediaTypes";
import { MediaTransition } from "./MediaTransition";
import { previewPreparation } from "./previewPreparation";
import { videoPosters } from "./videoPosters";

type TimelineMarker=NoteTimelineMarker;
type Props={path:string|null;preloadPath?:string|null;preloadPaths?:readonly string[];name?:string;showHeading?:boolean;quietLoading?:boolean;seekTo?:number;onPlaybackTimeChange?:(currentTime:number,duration:number)=>void;onAddTimestamp?:NoteTimelineProps['onAddTimestamp'];expanded?:boolean;onToggleExpanded?:()=>void;onScrub?:NoteTimelineProps['onScrub'];markerFocusRequest?:number;timelineMarkers?:TimelineMarker[]};
export function SourceMediaPreview({path,preloadPath,preloadPaths,name,showHeading=true,seekTo,onPlaybackTimeChange,onAddTimestamp,timelineMarkers,expanded,onToggleExpanded,onScrub,markerFocusRequest}:Props) {
  const owner=useRef(Symbol('visible previews'));
  const macPreview=navigator.userAgent.includes("Mac");
  // Windows canvas posters skip the selected file so the visible decoder is
  // not competing with a second hidden video. Mac posters come from FFmpeg,
  // so the selected recording can be extracted immediately.
  const candidatesKey=JSON.stringify((macPreview?[path,preloadPath,...(preloadPaths??[])]:[preloadPath,...(preloadPaths??[])]).filter(candidate=>candidate&&(macPreview||candidate!==path)));
  useEffect(()=>{
    videoPosters.setCandidates(owner.current,JSON.parse(candidatesKey) as string[]);
  },[candidatesKey]);
  useEffect(()=>{const key=owner.current;return()=>videoPosters.release(key);},[]);
  if(!path)return <div className="ig-inspector-empty"><FileVideo size={25}/>{showHeading&&<strong>Preview</strong>}</div>;
  const kind=mediaKind(path),Icon=kind==='audio'?Headphones:kind==='image'?ImageIcon:FileVideo;
  // Audio artwork is revealed on mount. Video used to stay invisible until
  // loadeddata, so a Mac decode stall left only the filename heading.
  return <>
    {showHeading&&<header className="ig-inspector-heading"><span><Icon size={15}/><strong title={name}>{name||path.split(/[\\/]/).pop()}</strong></span></header>}
    <div className="ig-preview-media"><MediaTransition source={path} initialReady={macPreview || (kind==='video' && previewPreparation.isPrepared(path) && !!videoPosters.get(path))} render={(source,onReady,onError)=><PreparedMedia path={source} onReady={onReady} onError={onError} seekTo={seekTo} onPlaybackTimeChange={onPlaybackTimeChange} timelineMarkers={timelineMarkers} onScrub={onScrub} markerFocusRequest={markerFocusRequest} onAddTimestamp={onAddTimestamp} expanded={expanded} onToggleExpanded={onToggleExpanded}/>} /></div>
  </>;
}
function PreparedMedia({path,onReady,onError,seekTo,onPlaybackTimeChange,onAddTimestamp,timelineMarkers,expanded,onToggleExpanded,onScrub,markerFocusRequest}:{path:string;onReady:()=>void;onError:()=>void;seekTo?:number;onPlaybackTimeChange?:(currentTime:number,duration:number)=>void;onAddTimestamp?:NoteTimelineProps['onAddTimestamp'];expanded?:boolean;onToggleExpanded?:()=>void;onScrub?:NoteTimelineProps['onScrub'];markerFocusRequest?:number;timelineMarkers?:TimelineMarker[]}) {
  // Each transition layer owns one path. Windows never overlays a freshly
  // captured poster on the same decoder frame that produced it. Mac WKWebView
  // often paints no first frame until play, so keep the poster in sync.
  const macPreview=navigator.userAgent.includes("Mac");
  const [poster,setPoster]=useState(()=>videoPosters.get(path));
  const [prepared,setPrepared]=useState(()=>previewPreparation.isPrepared(path));
  useEffect(()=>{
    if(!macPreview)return;
    const sync=()=>setPoster(videoPosters.get(path));
    sync();
    return videoPosters.subscribe(sync);
  },[path,macPreview]);
  useEffect(()=>{
    let active=true;
    // Client Files keeps the preview layer invisible until ready. On Mac, show
    // the player as soon as this layer mounts so a stalled load cannot leave
    // only the filename heading on screen.
    if(navigator.userAgent.includes("Mac"))onReady();
    void previewPreparation.prepare(path).then(()=>{if(active)setPrepared(true);}).catch(()=>{if(active)onError();});
    return()=>{active=false;};
  },[path]);
  if(!prepared)return <div className="ig-preview-placeholder"/>;
  const kind=mediaKind(path),src=kind==='image'?convertFileSrc(path):previewPreparation.playbackSrc(path);
  return kind==='video'?<InlineVideoPlayer compact poster={poster} posterPath={path} src={src} onReady={onReady} onError={onError} seekTo={seekTo} onPlaybackTimeChange={onPlaybackTimeChange} timelineMarkers={timelineMarkers} onScrub={onScrub} markerFocusRequest={markerFocusRequest} onAddTimestamp={onAddTimestamp} expanded={expanded} onToggleExpanded={onToggleExpanded}/>:kind==='audio'?<InlineAudioPlayer expanded={expanded} onToggleExpanded={onToggleExpanded} src={src} onReady={onReady} onError={onError} seekTo={seekTo} onPlaybackTimeChange={onPlaybackTimeChange} timelineMarkers={timelineMarkers} onScrub={onScrub} markerFocusRequest={markerFocusRequest} onAddTimestamp={onAddTimestamp}/>:<img className="pepper-media-visual" alt={path.split(/[\\/]/).pop()||'Selected image'} src={src} onLoad={onReady} onError={onError}/>;
}
