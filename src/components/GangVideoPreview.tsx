import { usePlayerSpace } from "./usePlayerSpace";
import { useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { LoaderCircle, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { ClientAsset } from './clientFileGroups';
import { previewPreparation } from './previewPreparation';
import './GangVideoPreview.css';

const time=(seconds:number)=>`${Math.floor(seconds/60)}:${Math.floor(seconds%60).toString().padStart(2,'0')}`;

/** One clock and a readiness barrier across every angle, with independent audio. */
export function GangVideoPreview({files}:{files:ClientAsset[]}) {
  const videos=useRef<(HTMLVideoElement|null)[]>([]);
  const root=useRef<HTMLDivElement>(null);
  const wanted=useRef(false), starting=useRef(false), generation=useRef(0);
  const [prepared,setPrepared]=useState(false),[error,setError]=useState('');
  const [playing,setPlaying]=useState(false),[waiting,setWaiting]=useState(false);
  const [clock,setClock]=useState(0),[duration,setDuration]=useState(0),[ready,setReady]=useState(false);
  const [mutedPaths,setMutedPaths]=useState<Set<string>>(()=>new Set()),[rate,setRate]=useState(1);
  const key=files.map(file=>file.path).join('\0');

  const pause=()=>{
    generation.current++;
    videos.current.forEach(video=>video?.pause());
    setPlaying(false);
  };
  const stop=()=>{wanted.current=false;pause();setWaiting(false);};
  const fail=(message:string)=>{stop();setError(message);};
  const resume=async()=>{
    const media=videos.current.filter((video):video is HTMLVideoElement=>!!video);
    if(!wanted.current||starting.current||media.length!==files.length||media.some(video=>video.readyState<3||video.seeking))return;
    if(media.every(video=>!video.paused))return;
    const token=generation.current;
    starting.current=true;
    try{
      await Promise.all(media.map(video=>video.play()));
      if(token!==generation.current||!wanted.current){media.forEach(video=>video.pause());return;}
      setPlaying(true);setWaiting(false);
    }catch{
      if(token===generation.current)fail('Could not play every video. Try again or preview separately.');
    }finally{
      starting.current=false;
      // A seek or buffering event may finish while play() is still pending.
      if(wanted.current&&token!==generation.current)void resume();
    }
  };
  const loaded=()=>{
    const media=videos.current;
    const complete=media.length===files.length&&media.every(video=>video&&Number.isFinite(video.duration)&&video.duration>0);
    setReady(complete);
    if(complete)setDuration(Math.min(...media.map(video=>video!.duration)));
    void resume();
  };
  const seek=(seconds:number)=>{
    pause();
    const target=Math.max(0,Math.min(seconds,duration));
    videos.current.forEach(video=>{if(video)video.currentTime=target;});
    setClock(target);
    if(wanted.current){setWaiting(true);void resume();}
  };
  useEffect(()=>{
    let active=true;
    void Promise.all(files.map(file=>previewPreparation.prepare(file.path))).then(()=>{if(active)setPrepared(true);})
      .catch(()=>{if(active)setError('A video is unavailable. Preview separately or refresh the files.');});
    return()=>{active=false;wanted.current=false;generation.current++;videos.current.forEach(video=>video?.pause());};
  },[key]);
  useEffect(()=>{
    if(!prepared)return;
    const mountedVideos=[...videos.current];
    // A retained workspace can be hidden while still mounted. Silence all angles.
    const observer=new MutationObserver(()=>{if(root.current?.closest('[hidden]'))stop();});
    for(let parent=root.current?.parentElement;parent;parent=parent.parentElement)observer.observe(parent,{attributes:true,attributeFilter:['hidden']});
    const visibility=()=>{if(document.hidden)stop();};
    document.addEventListener('visibilitychange',visibility);
    let frame=0;
    const tick=()=>{
      const leader=videos.current[0];
      if(wanted.current&&leader&&!leader.paused){
        setClock(leader.currentTime);
        if(duration&&leader.currentTime>=duration){stop();setClock(duration);}
        else for(const video of videos.current.slice(1)){
          if(video&&!video.seeking&&Math.abs(video.currentTime-leader.currentTime)>.12)video.currentTime=leader.currentTime;
        }
      }
      frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return()=>{observer.disconnect();document.removeEventListener('visibilitychange',visibility);cancelAnimationFrame(frame);mountedVideos.forEach(video=>video?.pause());};
  },[prepared,duration]);

  const toggleAll = () => {
    if(!ready)return;
    if(wanted.current){stop();return;}
    setError('');
    if(clock>=duration-.05)seek(0);
    wanted.current=true;setWaiting(true);void resume();
  };
  usePlayerSpace(root,toggleAll);
  return <div ref={root} className="gang-preview" aria-label="Synchronized raw video preview">
    {!prepared&&!error&&<div className="gang-status" role="status"><LoaderCircle size={18} className="cf-spin"/>Opening videos…</div>}
    {prepared&&<div className="gang-grid">{files.map((file,index)=><figure key={file.path}>
      <video ref={element=>{videos.current[index]=element;}} src={convertFileSrc(file.path)} playsInline preload="auto" muted={mutedPaths.has(file.path)}
        onLoadedMetadata={loaded} onCanPlay={loaded} onSeeked={()=>void resume()}
        onWaiting={()=>{if(wanted.current){pause();setWaiting(true);}}}
        onEnded={()=>{stop();setClock(duration);}}
        onError={()=>fail(`Could not preview ${file.name}. Preview separately to check this file.`)}/>
      <figcaption><span title={file.path}>{file.name}</span><button type="button" aria-label={`${mutedPaths.has(file.path)?'Unmute':'Mute'} ${file.name}`} aria-pressed={!mutedPaths.has(file.path)} title={mutedPaths.has(file.path)?'Unmute audio':'Mute audio'} onClick={()=>setMutedPaths(current=>{
        const next=new Set(current);
        if(next.has(file.path))next.delete(file.path);else next.add(file.path);
        return next;
      })}>{mutedPaths.has(file.path)?<VolumeX size={14}/>:<Volume2 size={14}/>}</button></figcaption>
    </figure>)}</div>}
    {error&&<div className="gang-error" role="alert">{error}</div>}
    {prepared&&<div className="gang-controls" role="group" aria-label="Shared video controls">
      <button type="button" aria-label={playing||waiting?'Pause all videos':'Play all videos'} disabled={!ready} onClick={toggleAll}>{waiting?<LoaderCircle size={17} className="cf-spin"/>:playing?<Pause size={17}/>:<Play size={17}/>}</button>
      <input type="range" aria-label="Seek all videos" min={0} max={duration||1} step={.01} value={Math.min(clock,duration)} disabled={!ready} onChange={event=>seek(Number(event.target.value))}/>
      <span className="gang-time">{time(clock)} / {time(duration)}</span>
      <button type="button" aria-label={`Playback speed ${rate}x`} title="Change playback speed" onClick={()=>{
        const next=rate===1?2:rate===2?4:1;setRate(next);videos.current.forEach(video=>{if(video)video.playbackRate=next;});
      }}>{rate}x</button>
    </div>}
  </div>;
}
