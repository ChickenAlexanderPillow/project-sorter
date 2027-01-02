import { usePlayerSpace } from "./usePlayerSpace";
import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { ClientAsset } from './clientFileGroups';
import { previewPreparation } from './previewPreparation';
import { mediaLocalTime } from './syncedPreview';
import { loadWaveformPeaks } from './waveformPeaks';
import { WaveformBars } from './WaveformBars';
import { matchedLocalRange, rangeFractions, type SyncSpan } from './syncMatchRegions';
import './GangVideoPreview.css';

const time=(seconds:number)=>`${Math.floor(seconds/60)}:${Math.floor(seconds%60).toString().padStart(2,'0')}`;

type GangProps = {
  files: ClientAsset[];
  audioFiles?: ClientAsset[];
  offsets?: Record<string, number>;
  clientPath?: string;
};

/** One clock and a readiness barrier across every angle, with independent audio. */
export function GangVideoPreview({files, audioFiles = [], offsets, clientPath}: GangProps) {
  const videos=useRef<(HTMLVideoElement|null)[]>([]);
  const audios=useRef<(HTMLAudioElement|null)[]>([]);
  const root=useRef<HTMLDivElement>(null);
  const wanted=useRef(false), starting=useRef(false), generation=useRef(0);
  const [prepared,setPrepared]=useState(false),[error,setError]=useState('');
  const [playing,setPlaying]=useState(false),[waiting,setWaiting]=useState(false);
  const [clock,setClock]=useState(0),[duration,setDuration]=useState(0),[ready,setReady]=useState(false);
  const clockRef=useRef(0);
  const [mutedPaths,setMutedPaths]=useState<Set<string>>(()=>new Set()),[rate,setRate]=useState(1);
  const [peaks,setPeaks]=useState<Record<string, number[]>>({});
  const [lengths,setLengths]=useState<Record<string, number>>({});
  const aligned=Boolean(offsets);
  const key=[...files, ...audioFiles].map(file=>file.path).join('\0');
  const offsetOf=(path:string)=>offsets?.[path] ?? 0;

  const mediaElements=()=>[
    ...videos.current.filter((video):video is HTMLVideoElement=>!!video),
    ...audios.current.filter((audio):audio is HTMLAudioElement=>!!audio),
  ];
  const pause=()=>{
    generation.current++;
    mediaElements().forEach(media=>media.pause());
    setPlaying(false);
  };
  const stop=()=>{wanted.current=false;pause();setWaiting(false);};
  const fail=(message:string)=>{stop();setError(message);};
  const applyClock=(seconds:number, play:boolean)=>{
    files.forEach((file,index)=>{
      const video=videos.current[index];
      if(!video||!Number.isFinite(video.duration))return;
      const local=aligned?mediaLocalTime(seconds, offsetOf(file.path)):seconds;
      if(local<0){video.pause();if(video.currentTime!==0)video.currentTime=0;return;}
      const target=Math.min(local, video.duration);
      if(Math.abs(video.currentTime-target)>.08)video.currentTime=target;
      if(play&&local<video.duration-.02)void video.play().catch(()=>{});
      else video.pause();
    });
    audioFiles.forEach((file,index)=>{
      const audio=audios.current[index];
      if(!audio||!Number.isFinite(audio.duration))return;
      const local=mediaLocalTime(seconds, offsetOf(file.path));
      if(local<0){audio.pause();if(audio.currentTime!==0)audio.currentTime=0;return;}
      const target=Math.min(local, audio.duration);
      if(Math.abs(audio.currentTime-target)>.08)audio.currentTime=target;
      if(play&&local<audio.duration-.02)void audio.play().catch(()=>{});
      else audio.pause();
    });
  };
  const resume=async()=>{
    const media=mediaElements();
    const expected=files.length+audioFiles.length;
    if(!wanted.current||starting.current||media.length!==expected||media.some(item=>item.readyState<3||item.seeking))return;
    const token=generation.current;
    starting.current=true;
    try{
      if(aligned){
        applyClock(clockRef.current, true);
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
  const seek=(seconds:number)=>{
    pause();
    const target=Math.max(0,Math.min(seconds,duration));
    if(aligned)applyClock(target, false);
    else videos.current.forEach(video=>{if(video)video.currentTime=target;});
    clockRef.current=target;
    setClock(target);
    if(wanted.current){setWaiting(true);void resume();}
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
        if(!ignore&&data.length)setPeaks(current=>({...current,[file.path]:data}));
      });
    });
    return()=>{ignore=true;};
  },[clientPath, key]);
  useEffect(()=>{
    if(!prepared)return;
    const mounted=[...videos.current, ...audios.current];
    const observer=new MutationObserver(()=>{if(root.current?.closest('[hidden]'))stop();});
    for(let parent=root.current?.parentElement;parent;parent=parent.parentElement)observer.observe(parent,{attributes:true,attributeFilter:['hidden']});
    const visibility=()=>{if(document.hidden)stop();};
    document.addEventListener('visibilitychange',visibility);
    let frame=0;
    let last=performance.now();
    const tick=(now:number)=>{
      if(wanted.current){
        if(aligned){
          const delta=(now-last)/1000*rate;
          const next=Math.min(duration||clockRef.current+delta, clockRef.current+delta);
          clockRef.current=next;
          applyClock(next, true);
          setClock(next);
          if(duration&&next>=duration){stop();clockRef.current=duration;setClock(duration);}
        }else{
          const leader=videos.current[0];
          if(leader&&!leader.paused){
            setClock(leader.currentTime);
            if(duration&&leader.currentTime>=duration){stop();setClock(duration);}
            else for(const video of videos.current.slice(1)){
              if(video&&!video.seeking&&Math.abs(video.currentTime-leader.currentTime)>.12)video.currentTime=leader.currentTime;
            }
          }
        }
      }
      last=now;
      frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return()=>{observer.disconnect();document.removeEventListener('visibilitychange',visibility);cancelAnimationFrame(frame);mounted.forEach(media=>media?.pause());};
  },[prepared,duration,aligned,rate,key]);

  const toggleAll = () => {
    if(!ready)return;
    if(wanted.current){stop();return;}
    setError('');
    if(clock>=duration-.05)seek(0);
    wanted.current=true;setWaiting(true);void resume();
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
    {prepared&&files.length>0&&<div className="gang-grid">{files.map((file,index)=><figure key={file.path}>
      <video ref={element=>{videos.current[index]=element;}} src={previewPreparation.playbackSrc(file.path)} playsInline preload="auto" muted={mutedPaths.has(file.path)}
        onLoadedMetadata={loaded} onCanPlay={loaded} onSeeked={()=>void resume()}
        onWaiting={()=>{if(wanted.current){pause();setWaiting(true);}}}
        onEnded={()=>{if(!aligned){stop();setClock(duration);}}}
        onError={()=>fail(`Could not preview ${file.name}. Preview separately to check this file.`)}/>
      <figcaption><span title={file.path}>{file.name}</span><button type="button" aria-label={`${mutedPaths.has(file.path)?'Unmute':'Mute'} ${file.name}`} aria-pressed={!mutedPaths.has(file.path)} title={mutedPaths.has(file.path)?'Unmute audio':'Mute audio'} onClick={()=>mute(file.path)}>{mutedPaths.has(file.path)?<VolumeX size={14}/>:<Volume2 size={14}/>}</button></figcaption>
    </figure>)}</div>}
    {prepared&&showWaves&&<div className="gang-audio" aria-label="Synced audio">
      {audioFiles.map((file,index)=><audio key={file.path} ref={element=>{audios.current[index]=element;}} src={previewPreparation.playbackSrc(file.path)} preload="auto" muted={mutedPaths.has(file.path)}
            onLoadedMetadata={loaded} onCanPlay={loaded} onSeeked={()=>void resume()}
            onError={()=>fail(`Could not preview ${file.name}.`)}/>)}
      {waveTracks.map(file=>{
        const wave=peaks[file.path]||[];
        const local=Math.max(0, aligned?mediaLocalTime(clock, offsetOf(file.path)):clock);
        const length=lengths[file.path]||0;
        const fraction=length>0?Math.min(1, local/length):0;
        const match=rangeFractions(matchedLocalRange(file.path, spans), length);
        return <div className="gang-audio-row" key={file.path}>
          <div className="gang-audio-meta">
            <span title={file.path}>{file.name}</span>
            <button type="button" aria-label={`${mutedPaths.has(file.path)?'Unmute':'Mute'} ${file.name}`} aria-pressed={!mutedPaths.has(file.path)} onClick={()=>mute(file.path)}>{mutedPaths.has(file.path)?<VolumeX size={14}/>:<Volume2 size={14}/>}</button>
          </div>
          {wave.length>0?<div className="gang-wave">
            <WaveformBars peaks={wave} bars={512} height={48} amplitude={20} fraction={fraction} match={match}/>
          </div>:<div className="gang-wave gang-wave-empty" aria-hidden="true"/>}
        </div>;
      })}
    </div>}
    {error&&<div className="gang-error" role="alert">{error}</div>}
    {prepared&&<div className="gang-controls" role="group" aria-label="Shared video controls">
      <button type="button" aria-label={playing||waiting?'Pause all videos':'Play all videos'} disabled={!ready} onClick={toggleAll}>{waiting?<LoaderCircle size={17} className="cf-spin"/>:playing?<Pause size={17}/>:<Play size={17}/>}</button>
      <input type="range" aria-label="Seek all videos" min={0} max={duration||1} step={.01} value={Math.min(clock,duration)} disabled={!ready} onChange={event=>seek(Number(event.target.value))}/>
      <span className="gang-time">{time(clock)} / {time(duration)}</span>
      <button type="button" aria-label={`Playback speed ${rate}x`} title="Change playback speed" onClick={()=>{
        const next=rate===1?2:rate===2?4:1;setRate(next);videos.current.forEach(video=>{if(video)video.playbackRate=next;});audios.current.forEach(audio=>{if(audio)audio.playbackRate=next;});
      }}>{rate}x</button>
    </div>}
  </div>;
}
