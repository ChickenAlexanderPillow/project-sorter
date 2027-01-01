import {convertFileSrc, invoke} from '@tauri-apps/api/core';

/** Deduplicate access checks; retries stay possible after a missing/offline file. */
export function createPreviewPreparation(check:(path:string)=>Promise<string>,limit=64) {
  const entries=new Map<string,{promise:Promise<string>;ready:boolean;url:string}>();
  return {
    isPrepared:(path:string)=>entries.get(path)?.ready??false,
    playbackSrc:(path:string)=>entries.get(path)?.url||convertFileSrc(path),
    prepare(path:string):Promise<string> {
      const existing=entries.get(path);
      if(existing){entries.delete(path);entries.set(path,existing);return existing.promise;}
      const entry={promise:Promise.resolve(''),ready:false,url:''};
      entry.promise=check(path).then(url=>{
        entry.ready=true;
        entry.url=url||convertFileSrc(path);
        return entry.url;
      }).catch(error=>{
        if(entries.get(path)===entry)entries.delete(path);
        throw error;
      });
      entries.set(path,entry);
      if(entries.size>limit)entries.delete(entries.keys().next().value!);
      return entry.promise;
    },
  };
}
export const previewPreparation=createPreviewPreparation(path=>invoke<string>('media_prepare_preview',{path}));
export async function playbackSrc(path:string){return previewPreparation.prepare(path);}
