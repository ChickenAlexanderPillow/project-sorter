import { companyLabel, identityError, identityFromName, type ClientIdentity } from "./clientIdentity";
import { NewClientForm } from "./NewClientForm";
import { type HuddleTemplate } from "./InterviewTypeSelect";
import { outputEnabled } from "./workspaceRecipes";
import { useProjectSeasons } from "./MariyaSeasonSelect";
import type { WorkspaceClientType, WorkspaceFolderTemplate } from "./workspaceTypes";
import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';

export type CreateIngestClient = (name:string,mode:string,template:string,season?:string,sponsored?:boolean,identity?:ClientIdentity)=>Promise<void>;
export function NewIngestClient({projectRoot,disabled,onCreate,clientTypes,defaultClientType,folderTemplates}:{projectRoot:string;disabled:boolean;onCreate:CreateIngestClient;clientTypes:WorkspaceClientType[];defaultClientType:string;folderTemplates?:WorkspaceFolderTemplate[]}) {
  const [open,setOpen]=useState(false),[mode,setMode]=useState('');
  const [template,setTemplate]=useState<HuddleTemplate>('VIDEO_CALL'),[creating,setCreating]=useState(false),[error,setError]=useState('');
  const [identity,setIdentity]=useState(() => identityFromName(""));
  const name = companyLabel(identity);
  const [sponsored,setSponsored]=useState<boolean|null>(null);
  const preferredMode = defaultClientType;
  useEffect(() => {
    setOpen(false);
    setIdentity(identityFromName(""));
    setSponsored(null);
    setMode(preferredMode);
    setTemplate('VIDEO_CALL');
    setError('');
  }, [projectRoot, preferredMode]);
  const selectedType=clientTypes.find(type=>type.id===mode);
  const needsSeason = outputEnabled(selectedType, "seasons");
  const seasons = useProjectSeasons(projectRoot,open&&needsSeason);
  const seasonPending = needsSeason && (seasons.loading || seasons.creating || !seasons.season);
  const bookingPending = outputEnabled(selectedType, "booking") && sponsored === null;
  const submit=async()=>{
    if(!name.trim()||!mode||creating||seasonPending||bookingPending)return;
    const issue = identityError(identity);
    if (issue) { setError(issue); return; }
    const clean=name.trim();
    if(/[\\/:*?"<>|]/.test(clean)||/[. ]$/.test(clean)){setError('Use a client name without file-path characters or a trailing dot.');return;}
    setCreating(true);setError('');
    try{await onCreate(clean,mode,template,needsSeason?seasons.season:undefined,outputEnabled(selectedType, "booking")&&sponsored===true,identity);setIdentity(identityFromName(""));setSponsored(null);setMode(preferredMode);setTemplate('VIDEO_CALL');setOpen(false);}catch(error){setError(String(error));}finally{setCreating(false);}
  };
  return <section className={`ig-new-client-card ${open?'open':''}`} aria-label="New client">
    {!open?<button className="ig-new-client-placeholder" disabled={disabled} onClick={()=>setOpen(true)}><Plus size={17}/><span>New client</span></button>:<NewClientForm
      identity={identity} onIdentity={setIdentity} types={clientTypes} folderTemplates={folderTemplates} mode={mode} onMode={setMode}
      template={template} onTemplate={setTemplate} sponsored={sponsored} onSponsored={setSponsored}
      seasons={seasons} creating={creating} disabled={disabled} error={error} onSubmit={submit}
      onCancel={()=>{setOpen(false);setIdentity(identityFromName(""));setSponsored(null);setMode(preferredMode);setError('');setTemplate('VIDEO_CALL');}}
    />}
  </section>;
}
