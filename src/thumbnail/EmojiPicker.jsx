import React, { useLayoutEffect, useRef, useState } from "react";
import { Clock3, Smile, Hand, PawPrint, Apple, Car, Trophy, Lightbulb, Hash, Flag, Search, X, Palette } from "lucide-react";
import data from "emojibase-data/en/compact.json";

const groups = [
  ["Recent", Clock3], ["Smileys & emotion", Smile], ["People & body", Hand],
  ["Animals & nature", PawPrint], ["Food & drink", Apple], ["Travel & places", Car],
  ["Activities", Trophy], ["Objects", Lightbulb], ["Symbols", Hash], ["Flags", Flag],
];
const normalise = text => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
const catalogue = data.filter(item => item.group != null).map(item => ({
  ...item,
  category: item.group < 2 ? item.group + 1 : item.group === 2 ? 2 : item.group,
  keywords: normalise([item.label, item.unicode, ...(item.tags || [])].join(" ")),
}));
const recentKey = "pepper-highlight-emojis";
const all = new Map(catalogue.flatMap(item => [item, ...(item.skins || [])].map(e => [e.unicode, e])));
function recentItems() {
  try { return JSON.parse(localStorage.getItem(recentKey) || "[]").map(key => all.get(key)).filter(Boolean); }
  catch { return []; }
}

export default function EmojiPicker({ popup, value, select }) {
  const [recent] = useState(recentItems);
  const [category, setCategory] = useState(recent.length ? 0 : 1);
  const [query, search] = useState("");
  const [variants, setVariants] = useState(null);
  const input = useRef(null), grid = useRef(null);
  const { panel, trigger } = popup;
  useLayoutEffect(() => {
    const element = panel.current;
    element.showPopover();
    function position() {
      const rect = trigger.current.getBoundingClientRect();
      const top = rect.bottom + 6;
      const above = rect.top - element.offsetHeight - 6;
      element.style.left = Math.max(8, Math.min(rect.left, innerWidth - element.offsetWidth - 8)) + "px";
      element.style.top = Math.max(8, top + element.offsetHeight <= innerHeight - 8 ? top :
        above >= 8 ? above : innerHeight - element.offsetHeight - 8) + "px";
    }
    position();
    input.current.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    document.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", position, true);
      element.hidePopover();
    };
  }, [panel, trigger]);
  useLayoutEffect(() => { grid.current.scrollTop = 0; }, [query, category, variants]);
  const term = normalise(query.trim());
  const words = term.split(/\s+/);
  const items = variants ? [variants, ...variants.skins] : term
    ? catalogue.filter(item => words.every(word => item.keywords.includes(word)))
        .sort((a,b) => Number(b.label.toLowerCase().startsWith(term)) - Number(a.label.toLowerCase().startsWith(term)))
    : category ? catalogue.filter(item => item.category === category) : recent;
  function choose(item) {
    const next = [item.unicode, ...recent.map(r => r.unicode).filter(e => e !== item.unicode)];
    try { localStorage.setItem(recentKey, JSON.stringify(next.slice(0, 32))); } catch { /* optional history */ }
    select(item.unicode);
    trigger.current?.focus({ preventScroll: true });
  }
  function move(event) {
    const index = Number(event.target.dataset.index);
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: 8, ArrowUp: -8 }[event.key];
    if (!offset || !Number.isInteger(index)) return;
    event.preventDefault();
    if (index + offset < 0) input.current.focus();
    else grid.current.querySelector('[data-index="' + (index + offset) + '"]')?.focus();
  }
  return (
    <div ref={panel} popover="manual" className="nt-emoji-picker" role="dialog" aria-label="Choose emoji">
      <div className="nt-emoji-search">
        <Search size={15} />
        <input ref={input} placeholder="Search emoji" aria-label="Search emoji" value={query}
          onChange={e => { search(e.target.value); setVariants(null); }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "Enter") {
              e.preventDefault();
              if (e.key === "ArrowDown") grid.current.querySelector("button")?.focus();
              else if (items.length) choose(items[0]);
            }
          }} />
        {query && <button type="button" aria-label="Clear search" onClick={() => {
          search(""); setVariants(null); input.current.focus();
        }}><X size={14}/></button>}
      </div>
      <div className="nt-emoji-categories">
        {groups.map(([name, Symbol], i) => (
          <button type="button" key={name} title={name} aria-label={name}
            aria-pressed={!term && !variants && category === i} disabled={!i && !recent.length}
            onClick={() => { setCategory(i); search(""); setVariants(null); }}>
            <Symbol size={16}/>
          </button>
        ))}
      </div>
      <div className="nt-emoji-caption">
        {variants ? <button type="button" onClick={() => setVariants(null)}>← Back to emoji</button>
          : term ? "Search results" : groups[category][0]}
      </div>
      <div className="nt-emoji-grid" ref={grid} onKeyDown={move}>
        {items.map((item, index) => (
          <div key={item.hexcode}>
            <button type="button" title={item.label} aria-label={item.label} data-index={index}
              aria-pressed={value === item.unicode} onClick={() => choose(item)}>
              {item.unicode}
            </button>
            {!variants && item.skins?.length > 0 &&
              <button type="button" className="nt-emoji-tones" title="Skin tones"
                aria-label={"Skin tones for " + item.label} onClick={() => setVariants(item)}>
                <Palette size={11}/>
              </button>}
          </div>
        ))}
        {!items.length && <span>No emoji found</span>}
      </div>
    </div>
  );
}
