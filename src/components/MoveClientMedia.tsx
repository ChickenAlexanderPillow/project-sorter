import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { MEDIA_ROLES_BY_KIND, mediaRoleIcon } from './MediaTypes';
import { filedAssetForMove, type FiledAsset } from './filedAsset';
import type { ClientAsset } from './clientFileGroups';

const labels:Record<string,string> = {
  'Full-resolution video':'Video (Raw)', 'Proxy video':'Video (Proxy)',
  'Raw audio':'Audio (Raw)', 'Clean audio':'Audio (Clean)',
};
type Manifest = {files:FiledAsset[]};

export function MoveClientMedia({file,projectRoot,onClose,onMoved}:{
  file:ClientAsset; projectRoot:string; onClose:()=>void; onMoved:(role:string,path:string)=>void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [record,setRecord] = useState<FiledAsset>();
  const [role,setRole] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  useEffect(()=>{
    const modal = dialog.current!;
    modal.showModal();
    let active = true;
    invoke<Manifest>('ingest_load',{projectRoot}).then(({files})=>{
      if(active) setRecord(filedAssetForMove(files,file.path));
    }).catch(e=>{if(active)setError(String(e));});
    return ()=>{active=false; modal.close();};
  },[projectRoot,file.path]);

  async function move() {
    if(!record || !role || busy) return;
    setBusy(true);
    setError('');
    try {
      const {files} = await invoke<Manifest>('ingest_reclassify',{
        projectRoot,fileId:record.id,previousRole:record.role,role,
      });
      const path = files.find(f=>f.id===record.id)?.destinations[0];
      if(!path) throw new Error('Refresh the client to check the new location.');
      onMoved(role,path);
    } catch(e) {
      setError(String(e));
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="ig-confirm-dialog cf-move" aria-labelledby="cf-move-title"
    onCancel={event=>{event.preventDefault();if(!busy)onClose();}}>
    <header className="ig-confirm-heading"><div>
      <h2 id="cf-move-title">Change media type</h2>
      <p>{file.name}{record && ' · '+(labels[record.role]||record.role)}</p>
    </div></header>
    <div className="ig-confirm-content">
      {record ? <>
        <div className="cf-move-options">{MEDIA_ROLES_BY_KIND[file.kind].filter(r=>r!==record.role).map(r=>{
          const Icon = mediaRoleIcon(file.name,r);
          return <button key={r} className="ig-button" aria-pressed={role===r} disabled={busy}
            onClick={()=>{setRole(r);setError('');}}><Icon size={15}/>{labels[r]||r}</button>;
        })}</div>
        <p>Existing edits may need to relink this file.</p>
      </> : !error && 'Checking file…'}
      {error && <div role="alert">{error}</div>}
    </div>
    <footer className="ig-confirm-actions">
      <button className="ig-button" disabled={busy} onClick={onClose}>Cancel</button>
      <button className="ig-button ig-primary" disabled={!role||busy} onClick={move}>{busy?'Moving…':'Move'}</button>
    </footer>
  </dialog>;
}
