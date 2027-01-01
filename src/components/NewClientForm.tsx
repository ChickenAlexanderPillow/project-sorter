import { LoaderCircle, Plus } from "lucide-react";
import { ClientIdentityEditor } from "./ClientIdentityEditor";
import { companyLabel, identityError, type ClientIdentity } from "./clientIdentity";
import { clientTypeLabel } from "./clientTypes";
import { HelpLink } from "./Help";
import { InterviewTypeSelect, type HuddleTemplate } from "./InterviewTypeSelect";
import { ProjectSeasonSelect, type useProjectSeasons } from "./MariyaSeasonSelect";
import { SponsoredOption } from "./SponsoredOption";
import { enabledFolderPaths } from "./projectProfileMatch";
import { choiceStoredValue, interviewChoice, outputEnabled } from "./workspaceRecipes";
import type { WorkspaceClientType, WorkspaceFolderTemplate, WorkspaceProfile } from "./workspaceTypes";
import "./NewClientForm.css";

type Props = {
  project?: string | null;
  identity: ClientIdentity;
  onIdentity: (value: ClientIdentity) => void;
  types: WorkspaceClientType[];
  profile?: WorkspaceProfile | null;
  folderTemplates?: WorkspaceFolderTemplate[];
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
  const selected = types.find(type => type.id.toLowerCase() === mode.toLowerCase());
  const names = Object.fromEntries(types.map(type => [type.id.toLowerCase(), type.name]));
  const folders = enabledFolderPaths(props.folderTemplates, selected);
  const seasonal = outputEnabled(selected, "seasons");
  const booking = outputEnabled(selected, "booking");
  const choice = interviewChoice(selected);
  const interview = Boolean(choice);
  const issue = identityError(identity);
  const hint = props.error || (companyLabel(identity).trim() && issue)
    || (!selected ? types.length ? "Choose a video type" : "No video types available for this project" : "");
  const blocked = disabled || creating || !selected || !!issue || (booking && sponsored === null)
    || (seasonal && (seasons.loading || seasons.creating || !seasons.season));
  return <form className="nc-form" aria-label="Create client" aria-busy={creating}
    onSubmit={event => { event.preventDefault(); if (!blocked) props.onSubmit(); }}>
    <header><strong>New client</strong>{props.project && <span>{props.project}</span>}<HelpLink topic="client"/></header>
    <div className="nc-body">
      <ClientIdentityEditor newClient autoFocus value={identity} disabled={creating} onChange={props.onIdentity}/>
      <div className="nc-options">
        <fieldset className="nc-types" disabled={creating}>
          <legend>Video type</legend>
          <div>{types.map(type => <button key={type.id} type="button" aria-pressed={selected === type}
            onClick={() => props.onMode(type.id)}>
            {clientTypeLabel(type.id, names)}
          </button>)}</div>
        </fieldset>
        {seasonal && <ProjectSeasonSelect selection={seasons}/>}
        {interview && choice && <InterviewTypeSelect value={props.template} onChange={props.onTemplate} disabled={creating} legend={choice.name} options={choice.options.map((option) => ({ value: choiceStoredValue(option), title: option.name }))}/>}
        {booking && <SponsoredOption value={sponsored} onChange={props.onSponsored} disabled={creating}/>}
        {folders.length > 0 && <section className="nc-folders" aria-label="Folder structure">
          <strong>Folder structure</strong>
          <ul>{folders.map(path => <li key={path}>{path}</li>)}</ul>
        </section>}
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
