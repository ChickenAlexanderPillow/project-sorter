import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import type {ComputerNameMap} from './computerNames';
export type ComputerNamesState={machine:string;names:ComputerNameMap};
export function useComputerNames(workspaceRoot:string){
  const [value,setValue]=useState<ComputerNamesState>({machine:'',names:{}});
  const version=useRef(0);
  useEffect(()=>{
    let active=true,timer:number|undefined;
    if(!workspaceRoot){setValue({machine:'',names:{}});return;}
    const poll=async()=>{const started=version.current;try{
      const next=await invoke<ComputerNamesState>('computer_names_load',{workspaceRoot});
      if(active&&version.current===started)setValue(current=>JSON.stringify(current)===JSON.stringify(next)?current:next);
    }catch{/* Preserve known names during a temporary disconnect. */}finally{if(active)timer=window.setTimeout(()=>void poll(),3000);}};
    void poll();return()=>{active=false;window.clearTimeout(timer);};
  },[workspaceRoot]);
  const save=async(machineName:string,displayName:string)=>{
    version.current++;const next=await invoke<ComputerNamesState>('computer_name_save',{workspaceRoot,machineName,displayName});version.current++;setValue(next);
  };
  return {...value,save};
}
function NameRow({machine,name,current,onSave}:{machine:string;name:string;current:boolean;onSave:(machine:string,name:string)=>Promise<void>}){
  const [draft,setDraft]=useState(name),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const focused=useRef(false);
  useEffect(()=>{if(!focused.current)setDraft(name);},[name]);
  const commit=async()=>{if(draft.trim()===name||saving)return;setSaving(true);setError('');try{await onSave(machine,draft);}catch(error){setError(String(error));}finally{setSaving(false);}};
  return <div className="computer-name-row"><label className="settings-row"><div><strong>{machine}{current?' (this computer)':''}</strong>{error&&<small role="alert">{error}</small>}</div><input aria-label={`Display name for ${machine}`} value={draft} disabled={saving} maxLength={80} placeholder="Display name" onFocus={()=>{focused.current=true;}} onChange={event=>setDraft(event.target.value)} onBlur={()=>{focused.current=false;void commit();}} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/></label></div>;
}
export function ComputerNamesSettings({machine,names,onSave}:{machine:string;names:ComputerNameMap;onSave:(machine:string,name:string)=>Promise<void>}){
  const [newMachine,setNewMachine]=useState(''),[newName,setNewName]=useState(''),[error,setError]=useState(''),[saving,setSaving]=useState(false);
  const machines=[...new Set([machine,...Object.keys(names)].filter(Boolean))].sort();
  return <section className="settings-group computer-names-settings"><h4>Computer display names</h4><p className="settings-feedback">Names shown during imports. Shared across this workspace.</p>
    {machines.map(key=><NameRow key={key} machine={key} current={key===machine} name={names[key]||''} onSave={onSave}/>)}
    <form className="computer-name-add" onSubmit={event=>{event.preventDefault();setSaving(true);setError('');void onSave(newMachine,newName).then(()=>{setNewMachine('');setNewName('');}).catch(error=>setError(String(error))).finally(()=>setSaving(false));}}><input aria-label="Computer name" placeholder="Computer name" value={newMachine} onChange={event=>setNewMachine(event.target.value)}/><input aria-label="New computer display name" placeholder="Display name" value={newName} maxLength={80} onChange={event=>setNewName(event.target.value)}/><button className="ghost" disabled={saving||!newMachine.trim()||!newName.trim()}>Add</button></form>{error&&<p className="settings-feedback" role="alert">{error}</p>}
  </section>;
}
