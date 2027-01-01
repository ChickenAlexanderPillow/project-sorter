import { clientRecordingMetadataLookup, type ClientAsset } from './clientFileGroups.ts';
import type { RecordingMetadata } from './recordingGroups';

export const isVideoCallHuddle = (clientType?:string|null, template?:string|null, studioSession = clientType?.toUpperCase()==='HUDDLE') =>
  Boolean(studioSession) && template==='VIDEO_CALL';

// Restream primary cameras can finish a few seconds apart when someone leaves.
function cameraStart(name:string){
  const match=/^(\d{2}-\d{2}-\d{2})_.+_PRIMARY_CAM_([a-z]{3}-\d{1,2}-\d{4})\.mp4$/i.exec(name);
  return match?`${match[1]}_${match[2].toLowerCase()}`:null;
}

export function gangPreviewFiles(files:ClientAsset[], selectedPath:string|null, metadata:Record<string,RecordingMetadata|null>):ClientAsset[] {
  const lookup=clientRecordingMetadataLookup(metadata);
  const seconds=(file:ClientAsset)=>{
    const data=lookup(file.path);
    if(file.kind!=='video'||file.variant!=='Raw'||data?.probe_error||!/^\d+$/.test(data?.duration_ns??''))return null;
    const duration=Number(data!.duration_ns)/1e9;
    return Number.isFinite(duration)&&duration>0?duration:null;
  };
  const selected=files.find(file=>file.path===selectedPath);
  if(!selected)return [];
  const duration=seconds(selected);
  if(duration===null)return [];
  const start=cameraStart(selected.name);
  const matches=files.filter(file=>{
    const length=seconds(file);
    if(length===null)return false;
    return Math.round(length)===Math.round(duration)
      || (start!==null&&cameraStart(file.name)===start&&Math.abs(length-duration)<=5);
  });
  return matches.length>1?matches:[];
}
