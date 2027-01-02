import { usePlayerSpace } from "./usePlayerSpace";
import { memo, useEffect, useRef, useState } from 'react';
import { LoaderCircle, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { ClientAsset } from './clientFileGroups';
import { previewPreparation } from './previewPreparation';
import { mediaLocalTime } from './syncedPreview';
import { loadWaveformPeaks } from './waveformPeaks';
import { WaveformBars } from './WaveformBars';
import { matchedLocalRange, rangeFractions, type SyncSpan } from './syncMatchRegions';
import './GangVideoPreview.css';

const time=(seconds:number)=>`${Math.floor(seconds/60)}:${Math.floor(seconds%60).toString().padStart(2,'0')}`;
const HARD_SEEK=0.16;
const FORCE_SEEK=0.03;
const AUDIO_SOFT=0.02;
const RATE_NUDGE=0.035;
const SCRUB_PREVIEW_MS=90;
const PLAYHEAD_EPS=0.0004;
const SYNC_MS=80;
const STALL_MS=160;
const CLOCK_STALL_MS=180;
const CLOCK_ADVANCE=0.02;
const SPIN_MS=450;
const FRAME_SEEK=1/30;

type PaintedHead = {
  node: SVGPathElement;
  media: HTMLMediaElement | null;
  offset: number;
  width: number;
  last: number;
};

type GangProps = {
  files: ClientAsset[];
  audioFiles?: ClientAsset[];
  offsets?: Record<string, number>;
  clientPath?: string;
};

const GangWaveTrack = memo(function GangWaveTrack({
  file,
  peaks,
  fraction,
  match,
  muted,
  onMute,
}: {
  file: ClientAsset;
  peaks: number[];
  fraction: number;
  match: { start: number; end: number } | null;
  muted: boolean;
  onMute: (path: string) => void;
}) {
  return <div className="gang-audio-row">
    <div className="gang-audio-meta">
      <span title={file.path}>{file.name}</span>
      <button type="button" aria-label={`${muted?'Unmute':'Mute'} ${file.name}`} aria-pressed={!muted} onClick={()=>onMute(file.path)}>{muted?<VolumeX size={14}/>:<Volume2 size={14}/>}</button>
    </div>
    {peaks.length>0?<div className="gang-wave">
      <WaveformBars peaks={peaks} bars={512} height={48} amplitude={20} fraction={fraction} match={match} playheadId={file.path}/>
    </div>:<div className="gang-wave gang-wave-empty" aria-hidden="true"/>}
  </div>;
});

/** One clock and a readiness barrier across every angle, with independent audio. */
export function GangVideoPreview({files, audioFiles = [], offsets, clientPath}: GangProps) {
  const videos=useRef<(HTMLVideoElement|null)[]>([]);
  const audios=useRef<(HTMLAudioElement|null)[]>([]);
  const root=useRef<HTMLDivElement>(null);
  const timeLabel=useRef<HTMLSpanElement>(null);
  const seekBar=useRef<HTMLInputElement>(null);
  const heads=useRef<PaintedHead[]>([]);
  const peakBuf=useRef<Record<string, number[]>>({});
  const peakFlush=useRef(0);
  const wanted=useRef(false), starting=useRef(false), generation=useRef(0);
  const scrubbing=useRef(false), scrubWasPlaying=useRef(false), scrubTarget=useRef(0), lastPreviewSeek=useRef(0), ignoreChange=useRef(false), keyboardSeek=useRef(false), scrubPointer=useRef<number|null>(null);
  const finishScrubPointer=useRef(()=>{});
  const onFinishScrub=useRef(()=>{finishScrubPointer.current();});
  const [prepared,setPrepared]=useState(false),[error,setError]=useState('');
  const [playing,setPlaying]=useState(false),[waiting,setWaiting]=useState(false);
  const [duration,setDuration]=useState(0),[ready,setReady]=useState(false);
  const clockRef=useRef(0);
  const durationRef=useRef(0);
  const [mutedPaths,setMutedPaths]=useState<Set<string>>(()=>new Set()),[rate,setRate]=useState(1);
  const rateRef=useRef(1);
  const [peaks,setPeaks]=useState<Record<string, number[]>>({});
  const [lengths,setLengths]=useState<Record<string, number>>({});
  const lastSync=useRef(0);
  const frameAt=useRef<number[]>([]);
  const frameWatch=useRef<number[]>([]);
  const frameWatchEl=useRef<(HTMLVideoElement|null)[]>([]);
  const lastMediaClock=useRef(0);
  const lastMediaClockAt=useRef(0);
  const warmed=useRef(new WeakSet<HTMLMediaElement>());
  const spinning=useRef(new WeakMap<HTMLMediaElement, number>());
  const aligned=Boolean(offsets);
  const key=[...files, ...audioFiles].map(file=>file.path).join('\0');
  const offsetOf=(path:string)=>offsets?.[path] ?? 0;
  durationRef.current=duration;
  rateRef.current=rate;

  const mediaElements=()=>[
    ...videos.current.filter((video):video is HTMLVideoElement=>!!video),
    ...audios.current.filter((audio):audio is HTMLAudioElement=>!!audio),
  ];
  const cachePlayheads=()=>{
    const nodes=new Map<string, SVGPathElement>();
    root.current?.querySelectorAll<SVGPathElement>('[data-wave-playhead]').forEach(node=>{
      const id=node.dataset.wavePlayhead;
      if(id)nodes.set(id, node);
    });
    const next:PaintedHead[]=[];
    files.forEach((file,index)=>{
      const node=nodes.get(file.path);
      if(!node)return;
      next.push({
        node,
        media:videos.current[index]??null,
        offset:offsetOf(file.path),
        width:Number(node.ownerSVGElement?.viewBox.baseVal.width)||512,
        last:-1,
      });
    });
    audioFiles.forEach((file,index)=>{
      const node=nodes.get(file.path);
      if(!node)return;
      next.push({
        node,
        media:audios.current[index]??null,
        offset:offsetOf(file.path),
        width:Number(node.ownerSVGElement?.viewBox.baseVal.width)||512,
        last:-1,
      });
    });
    heads.current=next;
  };
  const paintClock=(seconds:number, syncSlider=true)=>{
    clockRef.current=seconds;
    if(timeLabel.current)timeLabel.current.textContent=`${time(seconds)} / ${time(durationRef.current)}`;
    if(syncSlider&&!scrubbing.current&&seekBar.current)seekBar.current.value=String(Math.min(seconds, durationRef.current||0));
    const painted=heads.current;
    for(let index=0;index<painted.length;index++){
      const head=painted[index];
      const media=head.media;
      const span=media&&Number.isFinite(media.duration)&&media.duration>0?media.duration:0;
      const local=Math.max(0, aligned?mediaLocalTime(seconds, head.offset):seconds);
      const fraction=span>0?Math.min(1, local/span):0;
      if(Math.abs(fraction-head.last)<PLAYHEAD_EPS)continue;
      head.last=fraction;
      head.node.setAttribute('d', `M${fraction * head.width} 0v48`);
    }
  };
  const pauseMedia=()=>{
    generation.current++;
    mediaElements().forEach(media=>{
      media.pause();
      media.playbackRate=rateRef.current;
    });
    setPlaying(false);
  };
  const stop=()=>{
    wanted.current=false;
    if(scrubbing.current){
      window.removeEventListener('pointerup', onFinishScrub.current);
      window.removeEventListener('pointercancel', onFinishScrub.current);
      window.removeEventListener('mouseup', onFinishScrub.current);
    }
    scrubbing.current=false;
    pauseMedia();
    setWaiting(false);
  };
  const fail=(message:string)=>{stop();setError(message);};
  const trackUsable=(media:HTMLMediaElement|null|undefined)=>Boolean(media&&!media.ended&&Number.isFinite(media.duration)&&media.duration>0);
  const masterMedia=()=>{
    let best:HTMLMediaElement|null=null;
    let bestOffset=Number.POSITIVE_INFINITY;
    const consider=(media:HTMLMediaElement|null|undefined, offset:number)=>{
      if(!trackUsable(media)||!media)return;
      if(aligned&&mediaLocalTime(clockRef.current, offset)<-0.02&&media.paused)return;
      if(offset<bestOffset){best=media;bestOffset=offset;}
    };
    audioFiles.forEach((file,index)=>consider(audios.current[index], aligned?offsetOf(file.path):0));
    files.forEach((file,index)=>consider(videos.current[index], aligned?offsetOf(file.path):0));
    return best??mediaElements()[0]??null;
  };
  const markSpin=(media:HTMLMediaElement)=>{spinning.current.set(media, performance.now()+SPIN_MS);};
  const isSpinning=(media:HTMLMediaElement)=>(spinning.current.get(media)||0)>performance.now();
  const anySpinning=()=>mediaElements().some(isSpinning);
  const syncMedia=(media:HTMLMediaElement, local:number, play:boolean, forceSeek:boolean, master:boolean)=>{
    if(!Number.isFinite(media.duration))return;
    const rateNow=rateRef.current;
    if(local<0){
      if(!media.paused)media.pause();
      if(!media.seeking&&media.currentTime>FORCE_SEEK)media.currentTime=0;
      if(media.playbackRate!==rateNow)media.playbackRate=rateNow;
      return;
    }
    const target=Math.min(local, media.duration);
    const drift=media.currentTime-target;
    const seekLimit=forceSeek?FORCE_SEEK:HARD_SEEK;
    const holdSeek=play&&!forceSeek&&(isSpinning(media)||(master&&anySpinning()))&&Math.abs(drift)<0.45;
    if(!media.seeking&&Math.abs(drift)>seekLimit&&!holdSeek)media.currentTime=target;
    else if(play&&!master&&!media.seeking&&Math.abs(drift)>AUDIO_SOFT){
      const nextRate=rateNow*(drift>0?1-RATE_NUDGE:1+RATE_NUDGE);
      if(Math.abs(media.playbackRate-nextRate)>0.001)media.playbackRate=nextRate;
    }else if(Math.abs(media.playbackRate-rateNow)>0.001)media.playbackRate=rateNow;
    if(play&&local<media.duration-.02){
      if(media.paused){markSpin(media);void media.play().catch(()=>{});}
    }else if(!media.paused)media.pause();
  };
  const applyClock=(seconds:number, play:boolean, forceSeek=false)=>{
    const master=play?masterMedia():null;
    files.forEach((file,index)=>{
      const video=videos.current[index];
      if(!video)return;
      const local=aligned?mediaLocalTime(seconds, offsetOf(file.path)):seconds;
      syncMedia(video, local, play, forceSeek, video===master);
    });
    audioFiles.forEach((file,index)=>{
      const audio=audios.current[index];
      if(!audio)return;
      syncMedia(audio, mediaLocalTime(seconds, offsetOf(file.path)), play, forceSeek, audio===master);
    });
  };
  const mediaClock=()=>{
    const master=masterMedia();
    if(!master)return null;
    const audioIndex=audios.current.indexOf(master as HTMLAudioElement);
    if(audioIndex>=0){
      const file=audioFiles[audioIndex];
      return file?master.currentTime+offsetOf(file.path):master.currentTime;
    }
    const videoIndex=videos.current.indexOf(master as HTMLVideoElement);
    const file=videoIndex>=0?files[videoIndex]:undefined;
    if(!file)return master.currentTime;
    return aligned?master.currentTime+offsetOf(file.path):master.currentTime;
  };
  const startDueTracks=(seconds:number)=>{
    files.forEach((file,index)=>{
      const video=videos.current[index];
      if(!video)return;
      const local=aligned?mediaLocalTime(seconds, offsetOf(file.path)):seconds;
      if(local>=0&&local<video.duration-.02&&video.paused){
        const target=Math.min(local, video.duration);
        if(!video.seeking&&Math.abs(video.currentTime-target)>HARD_SEEK)video.currentTime=target;
        markSpin(video);
        void video.play().catch(()=>{});
      }
    });
    audioFiles.forEach((file,index)=>{
      const audio=audios.current[index];
      if(!audio)return;
      const local=mediaLocalTime(seconds, offsetOf(file.path));
      if(local>=0&&local<audio.duration-.02&&audio.paused){
        const target=Math.min(local, audio.duration);
        if(!audio.seeking&&Math.abs(audio.currentTime-target)>HARD_SEEK)audio.currentTime=target;
        markSpin(audio);
        void audio.play().catch(()=>{});
      }
    });
  };
  const recoverStalledFrames=()=>{
    const now=performance.now();
    videos.current.forEach((video,index)=>{
      if(!video||video.paused||video.seeking||video.ended)return;
      const seen=frameAt.current[index]??0;
      if(!(seen&&now-seen>STALL_MS))return;
      const mark=video.currentTime;
      const lastMark=Number(video.dataset.gangMark||'');
      video.dataset.gangMark=String(mark);
      if(Number.isFinite(lastMark)&&Math.abs(mark-lastMark)<0.01&&Number.isFinite(mark)&&!video.seeking){
        video.pause();
        const next=Math.min(Math.max(mark,0)+FRAME_SEEK, Math.max((video.duration||mark)-0.001, 0));
        if(Math.abs(next-mark)>0.01)video.currentTime=next;
        markSpin(video);
      }
      void video.play().catch(()=>{});
      frameAt.current[index]=now;
    });
  };
  const watchVideoFrames=(video:HTMLVideoElement, index:number)=>{
    if(typeof video.requestVideoFrameCallback!=='function')return;
    if(frameWatchEl.current[index]===video&&frameWatch.current[index])return;
    const tick=(_now:number)=>{
      frameAt.current[index]=performance.now();
      if(videos.current[index]===video)frameWatch.current[index]=video.requestVideoFrameCallback(tick);
    };
    if(frameWatch.current[index]&&frameWatchEl.current[index]){
      try{frameWatchEl.current[index]?.cancelVideoFrameCallback(frameWatch.current[index]);}catch{}
    }
    frameWatchEl.current[index]=video;
    frameWatch.current[index]=video.requestVideoFrameCallback(tick);
  };
  const warmMedia=(media:HTMLMediaElement)=>{
    if(wanted.current||scrubbing.current||warmed.current.has(media)||!Number.isFinite(media.duration)||media.duration<=0)return;
    warmed.current.add(media);
    const muted=media.muted;
    media.muted=true;
    void media.play().then(()=>{
      if(wanted.current||scrubbing.current){media.muted=muted;return;}
      media.pause();
      if(media.currentTime>0.04)media.currentTime=0;
      media.muted=muted;
    }).catch(()=>{media.muted=muted;});
  };
  const followClock=(mediaSeconds:number)=>{
    const now=performance.now();
    if(mediaSeconds>=lastMediaClock.current+CLOCK_ADVANCE){
      lastMediaClock.current=mediaSeconds;
      lastMediaClockAt.current=now;
      return mediaSeconds;
    }
    if(!lastMediaClockAt.current){
      lastMediaClock.current=mediaSeconds;
      lastMediaClockAt.current=now;
      return mediaSeconds;
    }
    if(now-lastMediaClockAt.current<CLOCK_STALL_MS)return Math.max(mediaSeconds, lastMediaClock.current);
    return lastMediaClock.current+((now-lastMediaClockAt.current)/1000)*rateRef.current;
  };
  const resume=async(forceSeek=false)=>{
    const media=mediaElements();
    const expected=files.length+audioFiles.length;
    if(scrubbing.current||!wanted.current||starting.current||media.length!==expected)return;
    if(!media.some(item=>item.readyState>=2&&Number.isFinite(item.duration)))return;
    const token=generation.current;
    starting.current=true;
    try{
      if(aligned){
        applyClock(clockRef.current, true, forceSeek);
      }else{
        await Promise.all(videos.current.filter((video):video is HTMLVideoElement=>!!video).map(video=>video.play()));
      }
      if(token!==generation.current||!wanted.current){media.forEach(item=>item.pause());return;}
      setPlaying(true);setWaiting(false);
    }catch{
      if(token===generation.current)fail(files.length?'Could not play every video. Try again or preview separately.':'Could not play the synced audio.');
    }finally{
      starting.current=false;
      if(wanted.current&&token!==generation.current)void resume();
    }
  };
  const loaded=()=>{
    const videoNodes=videos.current;
    const audioNodes=audios.current;
    const videosReady=!files.length||(videoNodes.length===files.length&&videoNodes.every(video=>video&&Number.isFinite(video.duration)&&video.duration>0));
    const audioReady=!audioFiles.length||(audioNodes.length===audioFiles.length&&audioNodes.every(audio=>audio&&Number.isFinite(audio.duration)&&audio.duration>0));
    const complete=videosReady&&audioReady&&(files.length+audioFiles.length)>0;
    setReady(complete);
    if(complete){
      videoNodes.forEach(video=>{if(video)warmMedia(video);});
      audioNodes.forEach(audio=>{if(audio)warmMedia(audio);});
      const nextLengths:Record<string,number>={};
      files.forEach((file,index)=>{nextLengths[file.path]=videoNodes[index]?.duration||0;});
      audioFiles.forEach((file,index)=>{nextLengths[file.path]=audioNodes[index]?.duration||0;});
      setLengths(nextLengths);
      if(aligned){
        const ends=[
          ...files.map((file,index)=>(videoNodes[index]?.duration||0)+offsetOf(file.path)),
          ...audioFiles.map((file,index)=>(audioNodes[index]?.duration||0)+offsetOf(file.path)),
        ];
        setDuration(Math.max(...ends, 0));
      }else{
        setDuration(Math.min(...videoNodes.map(video=>video!.duration)));
      }
    }
    void resume();
  };
  const previewScrub=(seconds:number)=>{
    if(!scrubbing.current)return;
    const target=Math.max(0,Math.min(seconds,durationRef.current||seconds));
    scrubTarget.current=target;
    paintClock(target, false);
    const now=performance.now();
    if(now-lastPreviewSeek.current<SCRUB_PREVIEW_MS)return;
    lastPreviewSeek.current=now;
    if(aligned)applyClock(target, false, true);
    else videos.current.forEach(video=>{if(video&&!video.seeking)video.currentTime=target;});
  };
  const beginScrub=()=>{
    if(scrubbing.current)return;
    scrubbing.current=true;
    scrubWasPlaying.current=wanted.current;
    scrubTarget.current=clockRef.current;
    pauseMedia();
    window.addEventListener('pointerup', onFinishScrub.current);
    window.addEventListener('pointercancel', onFinishScrub.current);
    window.addEventListener('mouseup', onFinishScrub.current);
  };
  const endScrub=(seconds:number)=>{
    if(!scrubbing.current)return;
    window.removeEventListener('pointerup', onFinishScrub.current);
    window.removeEventListener('pointercancel', onFinishScrub.current);
    window.removeEventListener('mouseup', onFinishScrub.current);
    const target=Math.max(0,Math.min(seconds,durationRef.current||seconds));
    scrubbing.current=false;
    if(scrubPointer.current!=null&&seekBar.current?.hasPointerCapture(scrubPointer.current)){
      seekBar.current.releasePointerCapture(scrubPointer.current);
    }
    scrubPointer.current=null;
    ignoreChange.current=true;
    queueMicrotask(()=>{ignoreChange.current=false;});
    if(aligned)applyClock(target, false, true);
    else videos.current.forEach(video=>{if(video)video.currentTime=target;});
    paintClock(target);
    if(scrubWasPlaying.current){wanted.current=true;setWaiting(true);void resume(true);}
  };
  finishScrubPointer.current=()=>{
    if(!scrubbing.current)return;
    const value=seekBar.current?Number(seekBar.current.value):scrubTarget.current;
    endScrub(value);
  };
  const seek=(seconds:number)=>{
    pauseMedia();
    const target=Math.max(0,Math.min(seconds,durationRef.current||duration));
    if(aligned)applyClock(target, false, true);
    else videos.current.forEach(video=>{if(video)video.currentTime=target;});
    paintClock(target);
    if(wanted.current){setWaiting(true);void resume(true);}
  };
  const onSeeked=()=>{
    if(scrubbing.current){
      previewScrub(scrubTarget.current);
      return;
    }
    void resume(false);
  };
  useEffect(()=>{
    let active=true;
    const paths=[...files, ...audioFiles].map(file=>file.path);
    void Promise.all(paths.map(path=>previewPreparation.prepare(path))).then(()=>{if(active)setPrepared(true);})
      .catch(()=>{if(active)setError(files.length?'A video is unavailable. Preview separately or refresh the files.':'An audio file is unavailable. Refresh the files.');});
    return()=>{active=false;wanted.current=false;generation.current++;mediaElements().forEach(media=>media.pause());};
  },[key]);
  useEffect(()=>{
    if(!clientPath)return;
    let ignore=false;
    [...files, ...audioFiles].forEach(file=>{
      void loadWaveformPeaks(clientPath, file.path).then(data=>{
        if(ignore||!data.length)return;
        peakBuf.current[file.path]=data;
        if(peakFlush.current)return;
        peakFlush.current=requestAnimationFrame(()=>{
          peakFlush.current=0;
          const batch=peakBuf.current;
          peakBuf.current={};
          setPeaks(current=>({...current, ...batch}));
        });
      });
    });
    return()=>{
      ignore=true;
      if(peakFlush.current)cancelAnimationFrame(peakFlush.current);
      peakFlush.current=0;
      peakBuf.current={};
    };
  },[clientPath, key]);
  useEffect(()=>{
    if(!prepared)return;
    const mounted=[...videos.current, ...audios.current];
    const observer=new MutationObserver(()=>{if(root.current?.closest('[hidden]'))stop();});
    for(let parent=root.current?.parentElement;parent;parent=parent.parentElement)observer.observe(parent,{attributes:true,attributeFilter:['hidden']});
    const visibility=()=>{if(document.hidden)stop();};
    document.addEventListener('visibilitychange',visibility);
    let frame=0;
    const tick=(_now:number)=>{
      if(scrubbing.current){
        paintClock(scrubTarget.current, false);
      }else if(wanted.current){
        if(aligned){
          const mediaSeconds=mediaClock();
          if(mediaSeconds==null){
            void resume();
          }else{
            const followed=followClock(mediaSeconds);
            paintClock(followed);
            startDueTracks(followed);
            recoverStalledFrames();
            const now=performance.now();
            if(now-lastSync.current>=SYNC_MS){
              lastSync.current=now;
              applyClock(followed, true, false);
            }
            if(durationRef.current&&followed>=durationRef.current){stop();paintClock(durationRef.current);}
          }
        }else{
          const leader=videos.current[0];
          if(leader&&!leader.paused){
            paintClock(leader.currentTime);
            if(durationRef.current&&leader.currentTime>=durationRef.current){stop();paintClock(durationRef.current);}
            else for(const video of videos.current.slice(1)){
              if(video&&!video.seeking&&Math.abs(video.currentTime-leader.currentTime)>.12)video.currentTime=leader.currentTime;
            }
          }
        }
      }
      frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return()=>{
      observer.disconnect();
      document.removeEventListener('visibilitychange',visibility);
      cancelAnimationFrame(frame);
      window.removeEventListener('pointerup', onFinishScrub.current);
      window.removeEventListener('pointercancel', onFinishScrub.current);
      window.removeEventListener('mouseup', onFinishScrub.current);
      mounted.forEach(media=>media?.pause());
    };
  },[prepared,aligned,key]);
  useEffect(()=>{
    cachePlayheads();
    paintClock(clockRef.current);
  });

  const toggleAll = () => {
    if(!ready)return;
    if(wanted.current){stop();paintClock(clockRef.current);return;}
    setError('');
    if(clockRef.current>=duration-.05)seek(0);
    lastMediaClock.current=clockRef.current;lastMediaClockAt.current=performance.now();
    wanted.current=true;setWaiting(true);void resume(true);
  };
  usePlayerSpace(root,toggleAll);
  const mute=(path:string)=>setMutedPaths(current=>{
    const next=new Set(current);
    if(next.has(path))next.delete(path);else next.add(path);
    return next;
  });
  const spans:SyncSpan[]=[...files, ...audioFiles].map(file=>({
    path:file.path,
    offset:aligned?offsetOf(file.path):0,
    duration:lengths[file.path]||0,
  }));
  const waveTracks=[...files, ...audioFiles];
  const showWaves=waveTracks.length>0;
  return <div ref={root} className={`gang-preview${showWaves?' has-audio':''}`} aria-label="Synchronized raw video preview">
    {!prepared&&!error&&<div className="gang-status" role="status"><LoaderCircle size={18} className="cf-spin"/>Opening media…</div>}
    {prepared&&files.length>0&&<div className="gang-grid" data-count={files.length}>{files.map((file,index)=><figure key={file.path}>
      <video ref={element=>{videos.current[index]=element;if(element)watchVideoFrames(element,index);}} src={previewPreparation.playbackSrc(file.path)} playsInline preload="auto" muted={mutedPaths.has(file.path)}
        onLoadedMetadata={loaded} onCanPlay={loaded} onSeeked={onSeeked}
        onWaiting={()=>{if(wanted.current&&!scrubbing.current)setWaiting(true);}}
        onEnded={()=>{if(!aligned){stop();paintClock(durationRef.current);}}}
        onError={()=>fail(`Could not preview ${file.name}. Preview separately to check this file.`)}/>
      <figcaption><span title={file.path}>{file.name}</span><button type="button" aria-label={`${mutedPaths.has(file.path)?'Unmute':'Mute'} ${file.name}`} aria-pressed={!mutedPaths.has(file.path)} title={mutedPaths.has(file.path)?'Unmute audio':'Mute audio'} onClick={()=>mute(file.path)}>{mutedPaths.has(file.path)?<VolumeX size={14}/>:<Volume2 size={14}/>}</button></figcaption>
    </figure>)}</div>}
    {prepared&&showWaves&&<div className="gang-audio" aria-label="Synced audio">
      {audioFiles.map((file,index)=><audio key={file.path} ref={element=>{audios.current[index]=element;}} src={previewPreparation.playbackSrc(file.path)} preload="auto" muted={mutedPaths.has(file.path)}
            onLoadedMetadata={loaded} onCanPlay={loaded} onSeeked={onSeeked}
            onError={()=>fail(`Could not preview ${file.name}.`)}/>)}
      {waveTracks.map(file=>{
        const wave=peaks[file.path]||[];
        const local=Math.max(0, aligned?mediaLocalTime(clockRef.current, offsetOf(file.path)):clockRef.current);
        const length=lengths[file.path]||0;
        const fraction=length>0?Math.min(1, local/length):0;
        const match=rangeFractions(matchedLocalRange(file.path, spans), length);
        return <GangWaveTrack key={file.path} file={file} peaks={wave} fraction={fraction} match={match} muted={mutedPaths.has(file.path)} onMute={mute}/>;
      })}
    </div>}
    {error&&<div className="gang-error" role="alert">{error}</div>}
    {prepared&&<div className="gang-controls" role="group" aria-label="Shared video controls">
      <button type="button" aria-label={playing||waiting?'Pause all videos':'Play all videos'} disabled={!ready} onClick={toggleAll}>{waiting?<LoaderCircle size={17} className="cf-spin"/>:playing?<Pause size={17}/>:<Play size={17}/>}</button>
      <input ref={seekBar} type="range" aria-label="Seek all videos" min={0} max={duration||1} step={.01} defaultValue={0} disabled={!ready}
        onPointerDown={event=>{if(event.button!==0)return;scrubPointer.current=event.pointerId;event.currentTarget.setPointerCapture(event.pointerId);beginScrub();}}
        onPointerMove={event=>{if(scrubbing.current&&event.buttons!==0)previewScrub(Number(event.currentTarget.value));}}
        onInput={event=>{if(scrubbing.current){previewScrub(Number(event.currentTarget.value));return;}if(seekBar.current)seekBar.current.value=String(Math.min(clockRef.current, durationRef.current||0));}}
        onPointerUp={event=>{if(scrubbing.current)endScrub(Number(event.currentTarget.value));}}
        onPointerCancel={event=>{if(scrubbing.current)endScrub(Number(event.currentTarget.value));}}
        onLostPointerCapture={event=>{if(scrubbing.current)endScrub(Number(event.currentTarget.value));}}
        onMouseUp={event=>{if(scrubbing.current)endScrub(Number(event.currentTarget.value));}}
        onKeyDown={event=>{if(event.key==='ArrowLeft'||event.key==='ArrowRight'||event.key==='Home'||event.key==='End'||event.key==='PageUp'||event.key==='PageDown')keyboardSeek.current=true;}}
        onChange={event=>{
          if(scrubbing.current||ignoreChange.current)return;
          if(keyboardSeek.current){keyboardSeek.current=false;seek(Number(event.target.value));return;}
          if(seekBar.current)seekBar.current.value=String(Math.min(clockRef.current, durationRef.current||0));
        }}/>
      <span ref={timeLabel} className="gang-time">{time(clockRef.current)} / {time(duration)}</span>
      <button type="button" aria-label={`Playback speed ${rate}x`} title="Change playback speed" onClick={()=>{
        const next=rate===1?2:rate===2?4:1;setRate(next);rateRef.current=next;videos.current.forEach(video=>{if(video)video.playbackRate=next;});audios.current.forEach(audio=>{if(audio)audio.playbackRate=next;});
      }}>{rate}x</button>
    </div>}
  </div>;
}
