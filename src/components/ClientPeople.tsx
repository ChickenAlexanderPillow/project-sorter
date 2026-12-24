import { useEffect, useState } from "react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { invoke } from "@tauri-apps/api/core";
import { Users, Check, Copy, Pencil, Plus, X } from "lucide-react";
import type { ClientIdentity } from "./clientIdentity";

export function ClientPeople({ identity, clientPath, onIdentitySaved }: {
  identity: ClientIdentity;
  clientPath: string;
  onIdentitySaved: (path: string, identity: ClientIdentity) => void;
}) {
  const [draft, setDraft] = useState<ClientIdentity["people"][number] | null>(null);
  const [original, setOriginal] = useState<ClientIdentity["people"][number] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  function cancel() {
    setDraft(null);
    setOriginal(null);
    setError("");
  }
  async function save() {
    if (!draft?.name.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const person = { ...draft, name: draft.name.trim(), title: draft.title.trim() };
      const updated = await invoke<ClientIdentity>(
        original ? "edit_client_person" : "add_client_person",
        {clientPath, identity, person, original},
      );
      onIdentitySaved(clientPath, updated);
      cancel();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  }

  const [feedback, setFeedback] = useState<{ id: string; copied: boolean } | null>(null);
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy(id: string, text: string) {
    try {
      await writeText(text);
      setFeedback({ id, copied: true });
    } catch {
      setFeedback({ id, copied: false });
    }
  }

  const form = draft && <form key={draft.id} className="cen-person-form" aria-label={original ? "Edit person" : "Add person"}
      onKeyDown={e => { if (e.key === "Escape" && !saving) { e.stopPropagation(); cancel(); } }}
      onSubmit={e => {e.preventDefault(); void save();}}>
      {identity.companies.length > 1 && <select aria-label="Company" disabled={saving} value={draft.company_id}
        onChange={e => setDraft({...draft, company_id:e.target.value})}>
        {identity.companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>}
      <input autoFocus required disabled={saving} aria-label="Full name" placeholder="Full name" value={draft.name}
        onChange={e => setDraft({...draft,name:e.target.value})}/>
      <input disabled={saving} aria-label="Job title" placeholder="Job title (optional)" value={draft.title}
        onChange={e => setDraft({...draft,title:e.target.value})}/>
      <button type="submit" aria-label="Save person" title="Save person" disabled={saving || !draft.name.trim()}><Check size={15}/></button>
      <button type="button" aria-label={original ? "Cancel editing person" : "Cancel adding person"} title="Cancel" disabled={saving} onClick={cancel}><X size={15}/></button>
      {error && <div role="alert">{error}</div>}
    </form>;

  return <section className="cen-people-section" aria-label="People">
    <div className="cen-title"><Users size={14}/><strong>People</strong>
      <span className="cen-count">{identity.people.length}</span>
      {!draft && identity.people.length < 4 && <button type="button" className="cen-add-person"
        onClick={() => setDraft({id:crypto.randomUUID(), company_id:identity.companies[0].id, name:"", title:""})}>
        <Plus size={13}/>Add person
      </button>}
    </div>
    <div className="cen-people">
      {identity.companies.map(company => identity.people.filter(person => person.company_id === company.id).map(person => {
        if (original?.id === person.id) return form;
        const detail = [person.title.trim(), company.name.trim()].filter(Boolean).join(", ");
        const name = person.name.trim();
        return <div className="cen-person" key={person.id}>
          {[name, detail].map((text, index) => {
            const id = `${person.id}-${index}`;
            const copied = feedback?.id === id && feedback.copied;
            const label = index === 0 ? "Copy name" : "Copy title and company";
            return <div className="cen-person-field" key={id}>
              {index === 0 ? <strong>{text}</strong> : <span>{text}</span>}
              <button type="button" aria-label={`${label} for ${name}`} title={copied ? "Copied" : label}
                onClick={() => void copy(id, text)}>
                {copied ? <Check size={13}/> : <Copy size={12}/>}
              </button>
            </div>;
          })}
          <button type="button" className="cen-edit-person" disabled={Boolean(draft)}
            aria-label={`Edit ${name}`} title="Edit person"
            onClick={() => { setOriginal(person); setDraft(person); setFeedback(null); }}>
            <Pencil size={12}/>
          </button>
        </div>;
      }))}
    </div>
    {(!original || !identity.people.some(p => p.id === original.id)) && form}
    {feedback && !feedback.copied && <div role="alert">Copy failed. Select the text to copy it manually.</div>}
  </section>;
}
