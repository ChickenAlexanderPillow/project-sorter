import { ArrowUpRight, CirclePlus, Replace, Scissors, Search, StickyNote, Trash2, Wrench } from 'lucide-react';
import type { IssueType, NoteReference, NoteTask } from './clientNotesSync';
import type { FileContextMenu } from './ClientFiles';

export const issueIcons = {note:StickyNote, remove:Scissors, fix:Wrench, replace:Replace, insert:CirclePlus, check:Search};
const types = Object.keys(issueIcons) as (keyof typeof issueIcons)[];
export function IssueOptions() {
  return types.map(type=><option className="issue-option" key={type} value={type}>{issueName(type)}</option>);
}
export function issueName(type?: IssueType) {
  const key = type || 'note';
  return key[0].toUpperCase() + key.slice(1);
}
export function IssueIcon({type, size=13}:{type?:IssueType;size?:number}) {
  const Icon = issueIcons[type || 'note'] || StickyNote;
  return <Icon size={size} aria-hidden="true"/>;
}
export function issueMenu(value: IssueType | undefined, change: (type:IssueType)=>void, inherited?:IssueType): Parameters<FileContextMenu>[2] {
  const options: Parameters<FileContextMenu>[2] = types.map(type=>({
    icon: issueIcons[type],
    label: issueName(type),
    disabled: type===(value || (inherited===undefined?'note':'')),
    action:()=>change(type),
  }));
  if(inherited!==undefined) options.unshift({
    icon:ArrowUpRight,label:'Use note type ('+issueName(inherited)+')',disabled:!value,action:()=>change(''),
  });
  return options;
}

export function markerMenu(ref:Pick<NoteReference,'issue'>, parent:IssueType|undefined,
  change:(type:IssueType)=>void, remove:()=>void): Parameters<FileContextMenu>[2] {
  return [
    ...issueMenu(ref.issue,change,parent||''),
    {icon:Trash2,label:'Delete marker',separatorBefore:true,action:remove},
  ];
}

export function MarkerTypes({value,choose}:{value?:IssueType;choose:(type:IssueType)=>void}) {
  return <div className="marker-types" role="group" aria-label="Marker type">
    {types.map(type=>{
      const label=(value===undefined?'Add ':'')+issueName(type);
      return <button type="button" key={type} title={label} aria-label={label}
        aria-pressed={value===undefined?undefined:(value||'note')===type}
        onClick={()=>choose(type)}><IssueIcon type={type} size={15}/></button>;
    })}
  </div>;
}

export function IssueLabel({type}:{type?:IssueType}) {
  if(!type||type==='note')return null;
  return <span className="issue-label" title={issueName(type)} aria-label={issueName(type)}><IssueIcon type={type}/></span>;
}

export function markerDetails(task:NoteTask,ref:NoteReference) {
  return {readOnly:task.read_only,taskId:task.id,referenceId:ref.id,timecode:ref.timecode,end_timecode:ref.end_timecode,
    text:task.text || ref.text || '',issue:ref.issue,parent:(task.issue||'') as IssueType,
    completed:task.completed||!!ref.completed,drawings:ref.drawings||[],replacement:ref.replacement||''};
}
