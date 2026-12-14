import { clientRecordingMetadataLookup, type ClientAsset } from './clientFileGroups.ts';
import type { RecordingMetadata } from './recordingGroups';

export const isVideoCallHuddle = (clientType?:string|null, template?:string|null) =>
  clientType?.toUpperCase()==='HUDDLE' && template==='VIDEO_CALL';

/** Compare whole seconds, ignoring frame-level/container rounding differences. */
export function gangPreviewFiles(files:ClientAsset[], selectedPath:string|null, metadata:Record<string,RecordingMetadata|null>):ClientAsset[] {
  const lookup=clientRecordingMetadataLookup(metadata);
  const seconds=(file:ClientAsset)=>{
    const data=lookup(file.path);
    if(file.kind!=='video'||file.variant!=='Raw'||data?.probe_error||!/^\d+$/.test(data?.duration_ns??''))return null;
    const duration=Number(data!.duration_ns)/1e9;
    return Number.isFinite(duration)&&duration>0?Math.round(duration):null;
  };
  const selected=files.find(file=>file.path===selectedPath);
  const duration=selected?seconds(selected):null;
  if(duration===null)return [];
  const matches=files.filter(file=>seconds(file)===duration);
  return matches.length>1?matches:[];
}
