import { usePlayerSpace } from "./usePlayerSpace";
import { NeutralVideoSkin, Video, VideoPlayer, usePlayer } from "@videojs/react/video";
import "@videojs/react/video/neutral-skin.css";
import { useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import { TimelineNotes, type NoteTimelineProps } from './TimelineNotes';
import { useTimeReadoutScrub } from './useTimeReadoutScrub';
import { useMacTimelineScrub } from './useMacTimelineScrub';
import { bindPreviewSeekRetry, isMacPreview, seekPreviewMedia } from './previewSeek';

import { MediaTransition } from './MediaTransition';
import { captureVideoPoster,videoPosters } from './videoPosters';

type InlineVideoPlayerProps = NoteTimelineProps & {
  src: string;
  poster?:string;
  posterPath?:string;
  className?: string;
  onContextMenu?: (event: MouseEvent<HTMLDivElement>) => void;
  onError?: () => void;
  compact?: boolean;
  onReady?:()=>void;
  seekTo?:number;
  onPlaybackTimeChange?:(currentTime:number,duration:number)=>void;
  expanded?:boolean;
  onToggleExpanded?:()=>void;

};

const PLAYBACK_RATES = [1, 2, 4];

function PlaybackSpeedButton() {
  const player = usePlayer();
  const rate = usePlayer((state) => state.playbackRate);

  return (
    <button
      type="button"
      className="media-button pepper-speed-button"
      aria-label={`Playback speed ${rate}x. Click to change.`}
      title="Change playback speed"
      onClick={(event) => {
        event.stopPropagation();
        const currentIndex = PLAYBACK_RATES.indexOf(rate);
        player.setPlaybackRate(PLAYBACK_RATES[(currentIndex + 1) % PLAYBACK_RATES.length]);
      }}
    >
      {rate}x
    </button>
  );
}

export function InlineVideoPlayer(props: InlineVideoPlayerProps) {
  // SourceMediaPreview owns the cross-media transition; standalone Review and
  // promotion players use this same transition around their video surface.
  if(props.onReady)return <VideoSurface {...props}/>;
  return <MediaTransition source={props.src} onError={props.onError} render={(src,onReady,onError)=><VideoSurface {...props} src={src} onReady={onReady} onError={onError}/>}/>;
}

function VideoSurface({ src, poster, posterPath, className, onContextMenu, onError, onReady, compact = false, seekTo, onPlaybackTimeChange, timelineMarkers=[], onAddTimestamp, expanded=false, onToggleExpanded, onScrub, markerFocusRequest }: InlineVideoPlayerProps) {
  const owner=useRef(Symbol('selected video'));
  const media=useRef<HTMLVideoElement>(null);
  const skin=useRef<HTMLDivElement>(null);
  usePlayerSpace(skin);
  useTimeReadoutScrub(skin);
  useMacTimelineScrub(skin);
  const playbackCallback=useRef(onPlaybackTimeChange);
  playbackCallback.current=onPlaybackTimeChange;
  useEffect(()=>{
    const video=media.current;
    if(!video)return;
    const report=()=>playbackCallback.current?.(video.currentTime,Number.isFinite(video.duration)?video.duration:0);
    video.addEventListener('seeking',report);video.addEventListener('timeupdate',report);video.addEventListener('loadedmetadata',report);video.addEventListener('durationchange',report);
    const stopRetry=bindPreviewSeekRetry(video);
    return()=>{stopRetry();video.removeEventListener('seeking',report);video.removeEventListener('timeupdate',report);video.removeEventListener('loadedmetadata',report);video.removeEventListener('durationchange',report);};
  },[src]);
  useEffect(()=>{
    // Review players use the same invisible-until-ready transition. Reveal the
    // Mac controls immediately so a blocked media URL cannot hide the player.
    if(navigator.userAgent.includes("Mac"))onReady?.();
  },[src]);
  useEffect(()=>{
    const video=media.current;
    if(video&&seekTo!==undefined&&Number.isFinite(seekTo)&&Math.abs(video.currentTime-seekTo)>.05)seekPreviewMedia(video,seekTo);
  },[seekTo,src,markerFocusRequest]);
  useEffect(()=>{
    skin.current?.querySelector('.pepper-video-skin')?.classList.remove('pepper-preview-positioned');
  },[src]);
  useLayoutEffect(()=>{
    if(!posterPath)return;
    const key=owner.current;
    // Mac posters are extracted with FFmpeg. Holding foreground would stall
    // that queue, and canvas capture cannot read a peppermedia frame.
    if(!navigator.userAgent.includes("Mac"))videoPosters.setForeground(key,true);
    const video=media.current;
    const capture=()=>{
      if(!videoPosters.get(posterPath) && video){
        const image=captureVideoPoster(video);
        if(image)videoPosters.put(posterPath,image);
      }
    };
    // Safari 15.4+ / WKWebView expose requestVideoFrameCallback. Older Mac
    // WebViews would throw here and unmount the whole video player.
    // loadeddata still runs when a frame callback never fires before play.
    video?.addEventListener('loadeddata',capture);
    if(video && typeof video.requestVideoFrameCallback==='function'){
      const frame=video.requestVideoFrameCallback(()=>capture());
      return()=>{video.cancelVideoFrameCallback(frame);video.removeEventListener('loadeddata',capture);videoPosters.release(key);};
    }
    return()=>{video?.removeEventListener('loadeddata',capture);videoPosters.release(key);};
  },[src,posterPath]);
  const macPreview=isMacPreview();
  return (
    <VideoPlayer poster={poster}>
      <div ref={skin} className={`${compact ? 'pepper-preview-player' : 'pepper-player-surface'} ${onToggleExpanded?'has-preview-expand':''} ${onAddTimestamp?'has-note-timing':''}`} onContextMenu={onContextMenu}>
        <NeutralVideoSkin renderPoster={(props,{src})=>src?<img {...props} src={src} className={`${props.className??''} pepper-media-visual`} onLoad={event=>{props.onLoad?.(event);onReady?.();}}/>:null} className={`pepper-video-skin ${compact ? 'pepper-video-compact' : ''} ${className ?? ''}`} style={{ width: '100%', aspectRatio: '16 / 9' }}>
          <Video ref={media} className="pepper-media-visual" key={src} src={src} crossOrigin={posterPath && !macPreview?'anonymous':undefined} playsInline preload={macPreview?'auto':'metadata'}
            onError={()=>{videoPosters.setForeground(owner.current,false);onError?.();}}
            onLoadedData={()=>{
              if(posterPath){
                videoPosters.setForeground(owner.current,false);
              }
              onReady?.();
            }}
            onPlaying={()=>{if(posterPath)videoPosters.setForeground(owner.current,true);}}
            onPause={()=>videoPosters.setForeground(owner.current,false)}/>

          {!compact && <PlaybackSpeedButton />}
        </NeutralVideoSkin>

        <TimelineNotes expanded={expanded} onToggleExpanded={onToggleExpanded} onScrub={onScrub} markerFocusRequest={markerFocusRequest} root={skin} timelineMarkers={timelineMarkers} onAddTimestamp={onAddTimestamp}/>
      </div>
    </VideoPlayer>
  );
}
