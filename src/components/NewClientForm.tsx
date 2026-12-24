import { Check, LoaderCircle, Plus } from "lucide-react";
import { ClientIdentityEditor } from "./ClientIdentityEditor";
import { companyLabel, identityError, type ClientIdentity } from "./clientIdentity";
import { clientTypeLabel, isHuddleClientType } from "./clientTypes";
import { HelpLink } from "./Help";
import { InterviewTypeSelect, type HuddleTemplate } from "./InterviewTypeSelect";
import { ProjectSeasonSelect, type useProjectSeasons } from "./MariyaSeasonSelect";
import { SponsoredOption } from "./SponsoredOption";
import type { WorkspaceClientType } from "./workspaceTypes";
import "./NewClientForm.css";

type Props = {
  project?: string | null;
  identity: ClientIdentity;
  onIdentity: (value: ClientIdentity) => void;
  types: WorkspaceClientType[];
  mode: string;
  onMode: (value: string) => void;
  template: HuddleTemplate;
  onTemplate: (value: HuddleTemplate) => void;
  sponsored: boolean | null;
  onSponsored: (value: boolean) => void;
  seasons: ReturnType<typeof useProjectSeasons>;
  error: string;
  creating: boolean;
  disabled: boolean;
  onCancel: () => void;
  onSubmit: () => void;
};

export function NewClientForm(props: Props) {
  const { identity, types, mode, sponsored, seasons, creating, disabled } = props;
  const selected = types.find(type => type.id === mode);
  const names = Object.fromEntries(types.map(type => [type.id.toLowerCase(), type.name]));
  const seasonal = selected?.features.includes("seasons");
  const booking = isHuddleClientType(mode);
  const interview = (selected?.featureOptions.premiere_project?.length ?? 0) > 1;
  const issue = identityError(identity);
  const hint = props.error || (companyLabel(identity).trim() && issue)
    || (booking && sponsored === null ? "Choose Paid or Sponsored" : "");
  const blocked = disabled || creating || !selected || !!issue || (booking && sponsored === null)
    || (seasonal && (seasons.loading || seasons.creating || !seasons.season));
  return <form className="nc-form" aria-label="Create client" aria-busy={creating}
    onSubmit={event => { event.preventDefault(); if (!blocked) props.onSubmit(); }}>
    <header><strong>New client</strong>{props.project && <span>{props.project}</span>}<HelpLink topic="projects"/></header>
    <div className="nc-body">
      <ClientIdentityEditor autoFocus value={identity} disabled={creating} onChange={props.onIdentity}/>
      <div className="nc-options">
        <fieldset className="nc-types" disabled={creating}>
          <legend>Video type</legend>
          <div>{types.map(type => <button key={type.id} type="button" aria-pressed={mode === type.id}
            onClick={() => props.onMode(type.id)}>
            {mode === type.id && <Check size={13} aria-hidden="true"/>}
            {clientTypeLabel(type.id, names)}
          </button>)}</div>
        </fieldset>
        {seasonal && <ProjectSeasonSelect selection={seasons}/>}
        {interview && <InterviewTypeSelect value={props.template} onChange={props.onTemplate} disabled={creating}/>}
        {booking && <SponsoredOption value={sponsored} onChange={props.onSponsored} disabled={creating}/>}
      </div>
    </div>
    <footer>
      <span role={props.error ? "alert" : "status"}>{hint}</span>
      <button type="button" disabled={creating} onClick={props.onCancel}>Cancel</button>
      <button type="submit" disabled={blocked}>
        {creating ? <LoaderCircle size={14} className="spinning"/> : <Plus size={14}/>}
        {creating ? "Creating…" : "Create client"}
      </button>
    </footer>
  </form>;
}
