import { useEffect, useRef, useState } from 'react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';

function formatDate(raw?: string | null, full = false) {
  if (!raw) return 'Unavailable';
  try {
    const date = new Date(Number(BigInt(raw)) / 1e6);
    if (Number.isNaN(date.getTime())) return 'Unavailable';
    return new Intl.DateTimeFormat(undefined, full
      ? { dateStyle: 'medium', timeStyle: 'short' }
      : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  } catch { return 'Unavailable'; }
}

function formatDuration(value:number|null){if(value===null)return '—';const seconds=Math.floor(value);return `${Math.floor(seconds/3600)}:${String(Math.floor(seconds/60)%60).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;}
export function MediaFileDates({ created, modified, className, path, kind }: { created?: string | null; modified?: string | null; className: string; path?:string; kind?:string }) {
  const host=useRef<HTMLDivElement>(null),[duration,setDuration]=useState<number|null>(null);
  useEffect(()=>{
    if(!path||!['video','audio'].includes(kind||''))return;
    let active=true,probe:HTMLMediaElement|null=null;
    const read=async()=>{
      try{await invoke('media_prepare_preview',{path});if(!active)return;probe=document.createElement(kind==='video'?'video':'audio');probe.preload='metadata';probe.onloadedmetadata=()=>{if(Number.isFinite(probe?.duration)&&probe!.duration>0)setDuration(probe!.duration);};probe.onerror=()=>setDuration(null);probe.src=convertFileSrc(path);probe.load();}catch{/* Unavailable media keeps the compact placeholder. */}
    };
    const node=host.current;if(!node)return;
    const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();void read();}});observer.observe(node);
    return()=>{active=false;observer.disconnect();if(probe){probe.onloadedmetadata=null;probe.onerror=null;probe.removeAttribute('src');probe.load();}};
  },[path,kind]);
  return <dl className={`ig-file-dates ${className}`}>
    {([['Created', created], ['Modified', modified]] as const).map(([label, raw]) =>
      <div key={label}><dt>{label}</dt><dd title={`${label} ${formatDate(raw, true)}`}>{formatDate(raw)}</dd></div>
    )}
    {['video','audio'].includes(kind||'')&&<div ref={host}><dt>Duration</dt><dd>{formatDuration(duration)}</dd></div>}
  </dl>;
}
