import { useState } from "react";
import { FolderOpen, LoaderCircle, Plus } from "lucide-react";
import { HelpLink } from "./Help";
import "./NewClientForm.css";
import "./NewProjectForm.css";

type Props = {
  shows?: { name: string }[];
  nextNumber: number;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (name: string, year: number) => void;
};

export function NewProjectForm({ shows, nextNumber, busy, error, onCancel, onSubmit }: Props) {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [selection, setSelection] = useState<string>();
  const [customName, setCustomName] = useState("");
  const selected = selection ?? shows?.[0]?.name ?? "";
  const custom = selected === "";
  const name = custom ? customName.trim() : selected;
  const invalid = custom && /[^a-zA-Z0-9 _-]/.test(name);
  const blocked = busy || !shows || !name || invalid;
  const hint = invalid ? "Use letters A–Z, numbers, spaces, hyphens or underscores." : error;

  return <div className="modal-backdrop" onClick={() => !busy && onCancel()}>
    <div className="project-dialog" role="dialog" aria-modal="true" aria-labelledby="project-create-title"
      onClick={event => event.stopPropagation()}
      onKeyDown={event => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing && !busy) onCancel();
      }}>
      <form className="nc-form" aria-busy={busy} onSubmit={event => {
        event.preventDefault();
        if (!blocked) onSubmit(name, year);
      }}>
        <header><strong id="project-create-title">New project</strong><HelpLink topic="projects"/></header>
        <div className="nc-options">
          <fieldset className="nc-types" disabled={busy || !shows}>
            <legend>Show</legend>
            <div className="project-shows">
              {shows?.map(({ name }) => <button key={name} type="button" autoFocus={selected === name}
                aria-pressed={selected === name} onClick={() => setSelection(name)}>{name}</button>)}
              <button type="button" aria-pressed={custom} onClick={() => setSelection("")}>
                <Plus size={13}/>Custom
              </button>
            </div>
            {custom && shows && <input autoFocus aria-label="Custom show name" placeholder="Custom show name"
              aria-invalid={invalid} value={customName} onChange={event => setCustomName(event.target.value)}/>}
          </fieldset>
          <div className="project-destination">
            <fieldset className="nc-types" disabled={busy}>
              <legend>Year</legend>
              <div>{[currentYear, currentYear + 1].map(value =>
                <button key={value} type="button" aria-pressed={year === value}
                  onClick={() => setYear(value)}>{value}</button>)}</div>
            </fieldset>
            <div>
              <span>Project folder</span>
              <output><FolderOpen size={15}/>{String(nextNumber).padStart(2, "0")}_{name || "Show"} {year}</output>
            </div>
          </div>
        </div>
        <footer>
          <span role={hint ? "alert" : "status"}>{hint || (!shows ? "Loading shows…" : "")}</span>
          <button type="button" disabled={busy} onClick={onCancel}>Cancel</button>
          <button type="submit" disabled={blocked}>
            {busy ? <LoaderCircle size={14} className="spinning"/> : <Plus size={14}/>}
            {busy ? "Creating…" : "Create project"}
          </button>
        </footer>
      </form>
    </div>
  </div>;
}
