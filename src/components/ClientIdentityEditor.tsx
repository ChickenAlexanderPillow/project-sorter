import { useRef, useState } from "react";
import { ArrowRightLeft, Building2, GripVertical, Plus, UserRound, UserRoundPlus, X } from "lucide-react";
import { companyLabel, newCompany, type ClientIdentity } from "./clientIdentity";
import "./ClientIdentityEditor.css";

type Props = {
  value: ClientIdentity;
  onChange: (value: ClientIdentity) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  newClient?: boolean;
};

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return (parts[0].charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : "")).toUpperCase();
}

export function ClientIdentityEditor({ value, onChange, disabled = false, autoFocus, newClient }: Props) {
  const { companies, people } = value;
  const multiple = companies.length > 1;
  const [dragged, setDragged] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const focusNext = useRef<string | null>(null);

  function reorder(from: number, to: number) {
    if (from === to || to < 0 || to >= companies.length) return;
    const ordered = [...companies];
    ordered.splice(to, 0, ...ordered.splice(from, 1));
    onChange({ ...value, companies: ordered });
  }

  function updatePerson(id: string, changes: Partial<ClientIdentity["people"][number]>) {
    onChange({ ...value, people: people.map(p => p.id === id ? { ...p, ...changes } : p) });
  }

  function focusAdded(input: HTMLInputElement | null, id: string) {
    if (input && focusNext.current === id) {
      input.focus();
      focusNext.current = null;
    }
  }

  const addCompany = <button type="button" onClick={() => {
    const company = newCompany();
    focusNext.current = company.id;
    onChange({ ...value, companies: [...companies, company] });
  }}>{newClient ? <Building2 size={15}/> : <Plus size={13}/>}Add company</button>;

  return <fieldset className="identity-editor" disabled={disabled} aria-label="Companies and people">
    {newClient && <legend>Company &amp; people</legend>}
    {companies.map((company, index) => {
      const members = people.filter(p => p.company_id === company.id);
      const label = company.name || `Company ${index + 1}`;
      return <div key={company.id} className="identity-company"
        data-drop={target === index && dragged !== null && dragged !== index ? (dragged < index ? "after" : "before") : undefined}
        data-company-index={index}>
        <div className="identity-line">
          {multiple && <button type="button" className="identity-grip"
            aria-label={`Reorder ${label}`} title="Drag or use the up and down arrow keys to reorder"
            aria-keyshortcuts="ArrowUp ArrowDown"
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragged(index);
            }}
            onPointerMove={event => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-company-index]");
              setTarget(row && event.currentTarget.closest(".identity-editor")?.contains(row)
                ? Number(row.dataset.companyIndex) : null);
            }}
            onPointerUp={() => {
              if (dragged === index && target !== null) reorder(index, target);
              setDragged(null);
              setTarget(null);
            }}
            onLostPointerCapture={() => { setDragged(null); setTarget(null); }}
            onKeyDown={event => {
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
              event.preventDefault();
              reorder(index, index + (event.key === "ArrowUp" ? -1 : 1));
            }}><GripVertical size={15}/></button>}
          <label>{newClient ? <Building2 size={16}/> : "Company name"}
            <input autoFocus={autoFocus && index === 0} ref={el => focusAdded(el, company.id)}
              aria-label="Company name" placeholder={newClient ? "Company name" : "e.g. Digitain"} value={company.name}
              onChange={event => onChange({ ...value, companies: companies.map(c =>
                c.id === company.id ? { ...c, name: event.target.value } : c) })}/>
          </label>
          {multiple && <button type="button" className="identity-quiet" disabled={members.length > 0}
            title={members.length ? "Move or remove people first" : "Remove company"}
            aria-label={`Remove ${label}`} onClick={() => onChange({ ...value,
              companies: companies.filter(c => c.id !== company.id) })}><X size={14}/></button>}
        </div>
        {members.map(person => <div className="identity-person" key={person.id}>
          <div className="identity-line">
            {newClient && <span className="nc-avatar" aria-hidden="true">{initials(person.name) || <UserRound size={14}/>}</span>}
            <input aria-label="Person name" placeholder="Full name" value={person.name}
              ref={el => focusAdded(el, person.id)} onChange={event => updatePerson(person.id, { name: event.target.value })}/>
            <input aria-label="Job title" placeholder={newClient ? "Job title" : "Job title (optional)"} value={person.title}
              onChange={event => updatePerson(person.id, { title: event.target.value })}/>
            {multiple && <button type="button" className="identity-quiet" title="Move to another company"
              aria-label="Move to another company" aria-expanded={moving === person.id}
              onClick={() => setMoving(moving === person.id ? null : person.id)}><ArrowRightLeft size={13}/></button>}
            <button type="button" className="identity-quiet" aria-label="Remove person" title="Remove person"
              onClick={() => onChange({ ...value, people: people.filter(p => p.id !== person.id) })}><X size={14}/></button>
          </div>
          {multiple && moving === person.id && <select autoFocus aria-label="Move person to" value={company.id}
            onKeyDown={event => { if (event.key === "Escape") setMoving(null); }}
            onChange={event => { updatePerson(person.id, { company_id: event.target.value }); setMoving(null); }}>
            {companies.map((c, i) => <option key={c.id} value={c.id}>{c.name || `Company ${i + 1}`}</option>)}
          </select>}
        </div>)}
        <div className="identity-actions">
          <button type="button" disabled={people.length >= 4} onClick={() => {
            const id = crypto.randomUUID();
            focusNext.current = id;
            onChange({ ...value, people: [...people, { id, name: "", title: "", company_id: company.id }] });
          }}>{newClient ? <UserRoundPlus size={16}/> : <Plus size={13}/>}Add person</button>
          {!multiple && addCompany}
          {people.length >= 3 && index === companies.length - 1 && <span>{people.length}/4 people</span>}
        </div>
      </div>;
    })}
    {multiple && <div className="identity-summary">
      {addCompany}
      {companies.every(c => c.name.trim()) && <div aria-live="polite">Client name <strong>{companyLabel(value)}</strong></div>}
    </div>}
  </fieldset>;
}
