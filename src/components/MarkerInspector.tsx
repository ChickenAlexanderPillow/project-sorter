import {useId, useState} from 'react';
import {Crosshair, Paperclip, Pencil, X} from 'lucide-react';
import type {IssueType, NoteReference} from './clientNotesSync';
import {IssueIcon,IssueOptions,issueName} from './NoteIssues';
import {defaultRangeEnd} from './noteTimelineGeometry';
import {formatNoteTime, parseNoteTime, validNoteRange} from './noteTiming';

type Props = {
  marker: NoteReference;
  parent?: IssueType;
  files: {relative_path:string; kind:string}[];
  playback: {currentTime:number;duration:number};
  seek: (seconds:number)=>void;
  patch: (changes: Partial<NoteReference>)=>void;
};

export function MarkerInspector({marker, parent, files, playback, seek, patch}: Props) {
  const [attachment,setAttachment]=useState(false);
  const [error,setError]=useState('');
  const [draft,setDraft]=useState<{field:'in'|'out';value:string}|null>(null);
  const first=parseNoteTime(marker.timecode)??0;
  const last=parseNoteTime(marker.end_timecode||'');
  const range=last!==null;
  const id=useId();

  function commit(start:number|null,end:number|null) {
    if(!validNoteRange(start,end,playback.duration)){
      setError(!playback.duration?'Waiting for media duration.':
        (start??0)>playback.duration||(end??0)>playback.duration?'Time exceeds '+formatNoteTime(playback.duration)+'.':
        'In must be earlier than Out.');
      return;
    }
    setError('');
    patch({timecode:formatNoteTime(start!),end_timecode:end===null?'':formatNoteTime(end)});
  }
  function toggleRange(){
    const end=range?null:defaultRangeEnd(first,playback.duration);
    if(!range&&end===null){setError('Move the start earlier to add a range.');return;}
    commit(first,end);
  }
  function boundary(field:'in'|'out',seconds:number){
    const label=field==='in'?'In':'Out';
    const change=(value:number)=>field==='in'?commit(value,last):commit(first,value);
    return <div className="mi-time">
      <button type="button" title={'Go to '+label} onClick={()=>seek(seconds)}>{label}</button>
      <input className={seconds>=3600?'long':''} aria-label={label+' timestamp'} value={draft?.field===field?draft.value:formatNoteTime(seconds).replace(/^00:/,'')}
        onFocus={e=>e.target.select()} onChange={e=>{setDraft({field,value:e.target.value});setError('');}}
        onBlur={()=>{
          if(draft?.field!==field)return;
          const value=parseNoteTime(draft.value);
          if(value===null)setError('Use minutes and seconds, for example 01:30.');
          else change(value);
          setDraft(null);
        }}
        onKeyDown={e=>{
          if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}
          if(e.key==='Escape'){e.stopPropagation();setDraft(null);setError('');}
          if(e.key==='ArrowUp'||e.key==='ArrowDown'){
            e.preventDefault();
            const next=Math.max(0,seconds+(e.key==='ArrowUp'?1:-1)*(e.shiftKey?5:1));
            setDraft(null);change(next);
          }
        }}/>
      <button type="button" title={'Set '+label+' to playhead'} aria-label={'Set '+label+' to playhead'}
        onClick={()=>change(Math.floor(playback.currentTime))}><Crosshair size={11}/></button>
    </div>;
  }
  return <>
    <button type="button" className="cen-edit-marker" popoverTarget={id}
      aria-label="Edit marker" title="Edit marker"><Pencil size={11}/></button>
    <div id={id} popover="auto" className="marker-inspector"
    onToggle={event=>{if(event.newState==='closed'){setAttachment(false);setError('');setDraft(null);}}} role="group" aria-label="Marker settings"
    onClick={e=>e.stopPropagation()} onContextMenu={e=>e.stopPropagation()}
    onKeyDown={e=>e.stopPropagation()}>
    <div className="mi-actions">
      <label className="mi-type">
        <IssueIcon type={marker.issue||parent}/>
        <select aria-label="Marker type" value={marker.issue||''}
          onChange={event=>patch({issue:event.target.value as IssueType})}>
          <option value="">{issueName(parent)}</option>
          <IssueOptions/>
        </select>
      </label>
      <select className="mi-mode" aria-label="Marker format" disabled={!playback.duration}
        value={range?'range':'point'} onChange={toggleRange}>
        <option value="point">Point</option>
        <option value="range">Range</option>
      </select>
      <button type="button" className="mi-attach" title="Replacement media" aria-label="Replacement media"
        aria-expanded={attachment} aria-pressed={!!marker.replacement} onClick={()=>setAttachment(!attachment)}><Paperclip size={13}/></button>
      <button type="button" aria-label="Close marker settings" title="Close" popoverTarget={id} popoverTargetAction="hide"><X size={13}/></button>
    </div>
    <div className="mi-times">
      {boundary('in',first)}
      {range&&boundary('out',last)}
    </div>
    {attachment&&<select className="mi-media" aria-label="Choose replacement media" value={marker.replacement||''}
      onChange={e=>{patch({replacement:e.target.value});setAttachment(false);}}>
      <option value="">No replacement</option>
      {marker.replacement&&!files.some(file=>file.relative_path===marker.replacement)&&
        <option disabled value={marker.replacement}>Missing · {marker.replacement}</option>}
      {files.filter(file=>['video','audio','image'].includes(file.kind)).map(file=>
        <option key={file.relative_path} value={file.relative_path}>{file.relative_path}</option>)}
    </select>}
    {error&&<span role="alert">{error}</span>}
  </div></>;
}
