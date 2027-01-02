import { useEffect, useRef, useState } from 'react';
import { PlaybackVideoPlayer } from './usePlaybackSrc';
import { ClipReviewList } from './ClipReviewList';
import { ClipWaveform } from './ClipWaveform';
import type { ClientClip } from './useClientClips';
import { ArrowUpRight } from 'lucide-react';

export function ClientClips({clientPath,approved,clips,mainPublished,disabled,publishStates,onPublish}:{clientPath:string;approved:boolean;clips:ClientClip[];mainPublished:boolean;disabled:boolean;publishStates:Record<string,"Queued"|"Publishing">;onPublish:(clip:ClientClip)=>Promise<void>}) {
  const [selected,setSelected]=useState('');
  const [clock,setClock]=useState({time:0,duration:0});
  const root=useRef<HTMLDivElement>(null);
  const chosen=clips.find(clip=>clip.path===selected)??clips[0];
  useEffect(()=>{root.current?.querySelectorAll<HTMLMediaElement>('video,audio').forEach(media=>media.pause());setClock({time:0,duration:0});},[chosen?.path]);
  if(!chosen)return null;
  return <section ref={root} className="client-clips" aria-label="Client clips">
    <div className="version-browser client-clips-layout">
      <article className="export-preview" aria-label={chosen.name}><div className="clip-review-stage"><PlaybackVideoPlayer path={chosen.path} onPlaybackTimeChange={(time,duration)=>setClock({time,duration})}/></div><ClipWaveform clientPath={clientPath} path={chosen.path} fraction={clock.duration?clock.time/clock.duration:0}/></article>
      <ClipReviewList label="Clips" items={clips.map(clip=>({id:clip.path,name:clip.name,status:publishStates[clip.path]??(clip.current?'Published':clip.published?'Changed':undefined)}))} selected={chosen.path} onSelect={setSelected} renderAction={id=>{
        if(!approved)return null;
        const clip=clips.find(item=>item.path===id)!;
        const title=publishStates[clip.path]?`${publishStates[clip.path]} ${clip.name}`:!mainPublished?'Publish the main video before publishing clips':clip.current?'Clip is already published':`Publish ${clip.name} to FINAL clips`;
        return <button type="button" className="frameio-icon-button clip-publish-button" title={title} aria-label={title} disabled={disabled||!mainPublished||clip.current||Boolean(publishStates[clip.path])} onClick={()=>void onPublish(clip)}><ArrowUpRight size={14} aria-hidden="true"/></button>;
      }}/>
    </div>
  </section>;
}
