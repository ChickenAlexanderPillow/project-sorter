import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ChevronDown, Pin, Plus, Search, X } from "lucide-react";
import { projectTitle, type Project } from "./projectTitle";

const pinKey = "pepper.pinnedProjects.v1";
function readPins(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(pinKey) ?? "[]");
    return Array.isArray(stored) ? stored.filter(p => typeof p === "string") : [];
  } catch { return []; }
}

type Props = {
  projects: Project[];
  current?: Project;
  open: boolean;
  onOpen: (open: boolean) => void;
  choose: (root: string) => void;
  create: () => void;
  onProjectMenu: (event: MouseEvent, project: Project) => void;
};

export function ProjectSwitcher({projects, current, open, onOpen, choose, create, onProjectMenu}: Props) {
  const [pins, setPins] = useState(readPins);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const pinned = (p: Project) => pins.includes(p.path);
  const matches = projects.filter(p => p.name.replace(/_/g, " ").toLowerCase().includes(query.trim().replace(/_/g, " ").toLowerCase()))
    .sort((a,b) => Number(pinned(b)) - Number(pinned(a)));
  const index = Math.max(0, matches.findIndex(p => p.path === cursor));
  const close = () => { onOpen(false); trigger.current?.focus(); };
  const select = (p: Project) => { close(); choose(p.path); };

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    setCursor(current?.path ?? "");
    input.current?.focus();
    function outside(event: Event) {
      if (!container.current?.contains(event.target as Node)) onOpen(false);
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [open, current?.path, onOpen]);

  useEffect(() => {
    if (open) document.getElementById("project-choice-" + index)?.scrollIntoView({block:"nearest"});
  }, [open, index, query]);

  return <div className="ps-switch" ref={container} onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); close(); }
  }}>
    <button ref={trigger} className="ps-trigger" aria-haspopup="listbox" aria-expanded={open}
      onContextMenu={current ? event => onProjectMenu(event, current) : undefined}
      onClick={() => onOpen(!open)}>
      <strong>{current ? current.name.replace(/^(\d+)[_\s-]+/, "$1 \u00b7 ").replace(/_/g, " ") : "Choose a project"}</strong>
      <ChevronDown size={15} aria-hidden="true"/>
    </button>
    {open && <div className="ps-menu">
      <div className="ps-actions">
        <div className="ps-search">
          <Search size={15}/>
          <input ref={input} role="combobox" aria-label="Find a project" aria-expanded="true" aria-controls="ps-projects"
            aria-activedescendant={matches.length ? "project-choice-" + index : undefined}
            placeholder="Find a project" value={query}
            onChange={e => { setQuery(e.target.value); setCursor(""); }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || !matches.length) return;
              if (e.key === "Enter") { e.preventDefault(); select(matches[index]); }
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                setCursor(matches[(index + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length].path);
              }
            }}/>
          {query && <button aria-label="Clear project search" onClick={() => {
            setQuery(""); setCursor(""); input.current?.focus();
          }}><X size={14}/></button>}
        </div>
        <button type="button" className="ps-create" aria-label="New project" title="New project" aria-haspopup="dialog" onClick={() => { close(); create(); }}>
          <Plus size={17} aria-hidden="true"/>
        </button>
      </div>
      <div className="ps-list" id="ps-projects" role="listbox" aria-label="Projects">
        {matches.map((p,i) => (
          <div key={p.path} className="ps-option" data-cursor={i === index} onContextMenu={event => onProjectMenu(event, p)} onMouseMove={() => setCursor(p.path)}>
            <button role="option" id={"project-choice-" + i} tabIndex={-1} aria-selected={current?.path === p.path} onClick={() => select(p)}>
              <span>{p.number === Number.MAX_SAFE_INTEGER ? null : p.number}</span>
              <strong title={projectTitle(p.name)}>{projectTitle(p.name)}</strong>
            </button>
            <button className="ps-pin" aria-pressed={pinned(p)} title={pinned(p) ? "Unpin project" : "Pin project to top"}
              aria-label={(pinned(p) ? "Unpin " : "Pin ") + projectTitle(p.name)} onClick={() => {
                const next = pinned(p) ? pins.filter(path => path !== p.path) : [...pins,p.path];
                setPins(next); setCursor(p.path); input.current?.focus();
                try { localStorage.setItem(pinKey, JSON.stringify(next)); } catch { /* Keep session pins. */ }
              }}><Pin size={13} aria-hidden="true"/></button>
          </div>
        ))}
        {!matches.length && <div className="ps-empty">No matching projects</div>}
      </div>
    </div>}
  </div>;
}
