import React, { useState, useRef, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  Image,
  FileText,
  ScrollText,
  Check,
  ChevronDown,
  ArrowUpRight,
  RotateCcw,
  Maximize2,
  Minimize2,
  Undo2,
  Redo2,
  Copy,
  Upload,
  Eye,
  EyeOff,
  Clock3,
  X,
  ArrowRight,
  Video,
  Folder,
  ChevronRight,
  LucideMove,
  History,
  Settings2,
  WandSparkles,
} from "lucide-react";
import "./style.css";
import {
  Clients,
  Panel,
  Settings,
  Player,
  Library,
  Rewrite,
  defaultFormat,
  seconds,
} from "./EditorTools";
import exportsByType from "./media/exports.json";

import {
  client,
  context,
  samples,
  sample,
  redesign,
  product,
  exhibitor,
} from "./context.js";
import { Artwork } from "./Artwork.jsx";
import { LinkedCopy } from "./LinkedCopy.jsx";
import { description, literalRange, templateEdit } from "./description.js";
import { GeneratorArt } from "./GeneratorArt.jsx";
import { Title } from "./Title.jsx";
if (redesign) document.title = "Pepper · Thumbnail redesign";
const position = !redesign
  ? { x: 0, y: 0, z: 100 }
  : product
    ? { x: 78, y: 7, z: 98 }
    : exhibitor
      ? { x: 78, y: 6, z: 124 }
      : redesign
        ? { x: 79, y: 4, z: 106 }
        : { x: 80, y: 5, z: 100 };

const ideas = product
  ? ["Live match centre", "Every play in real time", "Inside the match centre"]
  : exhibitor
    ? [
        "The next era of sportsbooks",
        "Behind the sportsbook",
        "Live betting at scale",
      ]
    : [
        "The future of sports betting",
        "What makes a great sportsbook?",
        "Beyond the odds",
      ];
const topics = product
  ? [
      "Live match centre",
      "Following live play",
      "Possession statistics",
      "The mobile view",
    ]
  : [
      "A new era for sportsbooks",
      "Making live betting faster",
      "A more personal experience",
      "What comes next",
    ];
const kind = product ? "product" : "interview";
const prior = exportsByType[kind + 1],
  latest = exportsByType[kind + 2];
const old = prior.times,
  fresh = latest.times,
  lines = latest.lines;
const base = {
  personId: product ? null : exhibitor ? "guest-02" : "guest-01",
  title: ideas[0],
  sub: product
    ? client.company
    : exhibitor
      ? client.company + " at " + client.show
      : "How technology is changing the game",
  body: product
    ? "Northstar demonstrates its live match centre at " +
      client.show +
      ". Follow live play, possession and match statistics from a single screen."
    : exhibitor
      ? "Digitain joins us at " +
        client.show +
        " to discuss the next generation of sportsbooks, from live betting to personalised experiences."
      : "What will the next generation of sportsbooks look like?\n\nKambi joins iGaming Business to discuss the technology behind live betting, the shift towards more personalised experiences and what it takes to keep pace with the game.",
  ...position,
  ...(!redesign && !product
    ? exhibitor
      ? {
          x: -39,
          y: -276,
          z: 94,
          title: "The World Cup Traffic Test",
          name: "Hmayak Arakelyan",
          role: "Deputy Chief Commercial Officer for Europe & Africa",
        }
      : {
          x: -49,
          y: -201,
          title: "The Future of AI-First\nSportsbook Trading",
          sub: "Reflecting on the World Cup",
          name: "Oliver Lamb",
          role: "SVP Trading & Risk",
        }
    : {}),
  company: client.company,
  event: client.show,
  frame: null,
  flip: false,
  show: true,
  bg: product
    ? "orange"
    : exhibitor
      ? redesign
        ? "teal_old"
        : "red"
      : "red_new",
  photo: product ? "/device.svg" : exhibitor ? "/digitain.webp" : "/face.webp",
  topics,
  times: old,
};
const legacyBody = base.body;
if (!redesign)
  base.body = product
    ? "{Company} demonstrates {Product} at {Show}. Follow live play, possession and match statistics from a single screen."
    : exhibitor
      ? "{Name}, {Title} at {Company}, joins us at {Show} to discuss the next generation of sportsbooks, from live betting to personalised experiences."
      : "What will the next generation of sportsbooks look like?\n\n{Name}, {Title} at {Company}, joins iGaming Business to discuss the technology behind live betting, the shift towards more personalised experiences and what it takes to keep pace with the game.";
import { nextDraft } from "./draft.js";
const carryForward = (previous) => nextDraft(previous, prior, latest);
const firstDraft = { ...base, reviewed: true };
const initial = {
  1: firstDraft,
  2: carryForward(firstDraft),
  sourceId: latest.id,
  published: 1,
};
const key = redesign
  ? "pepper-art-alt-" + sample
  : "pepper-generator-01-" + sample;
const load = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (!saved) return initial;
    if (!saved[2]) saved[2] = carryForward(saved[1]);
    if (saved.sourceId && saved.sourceId !== latest.id) {
      localStorage.setItem(
        key + "-archive-" + saved.sourceId,
        JSON.stringify(saved),
      );
      saved[2] = carryForward(saved[2]);
      saved[2].reviewed = false;
    }
    saved.sourceId = latest.id;
    // Drafts retain editable fields only. Branding belongs to the client.
    for (const rev of [1, 2, "delivery"]) {
      if (saved[rev])
        saved[rev] = Object.fromEntries(
          Object.keys(initial[1]).map((k) => [
            k,
            saved[rev][k] ?? initial[1][k],
          ]),
        );
    }
    if (!redesign && saved[1].times[1] === "01:24") {
      saved[1].times = old;
      saved[2].times = saved[2].reviewed ? fresh : old;
    }
    if (!redesign)
      for (const n of [1, 2]) {
        if (saved[n].body === legacyBody) saved[n].body = base.body;
      }
    return saved;
  } catch {
    return initial;
  }
};
function Art({ d, edit, preview, advanced }) {
  const drag = useRef();
  if (!redesign)
    return (
      <GeneratorArt advanced={advanced} d={d} edit={edit} preview={preview} />
    );
  return (
    <div
      className={
        redesign ? "art concept " + d.bg + (product ? " product" : "") : "art"
      }
      style={{ backgroundImage: "url(/" + d.bg + ".jpg)" }}
    >
      {redesign && (
        <>
          <div className="sweep" />
          <div className="dots" />
          <div className="shade" />
        </>
      )}
      <img src={client.logo} className="brand" alt={client.mode} />
      {d.show && (
        <img
          className="face"
          src={d.photo}
          draggable={false}
          alt={product ? "Product" : "Guest"}
          title={edit ? "Drag to position" : undefined}
          style={{
            left: d.x + "%",
            top: d.y + "%",
            height: d.z * 1.08 + "%",
            cursor: edit ? "grab" : "default",
          }}
          onPointerDown={(e) => {
            if (!edit) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              a: e.clientX,
              b: e.clientY,
              x: d.x,
              y: d.y,
              rect: e.currentTarget.parentElement.getBoundingClientRect(),
            };
          }}
          onPointerMove={(e) => {
            const p = drag.current;
            if (!p) return;
            edit(
              {
                x: Math.max(
                  0,
                  Math.min(100, p.x + (100 * (e.clientX - p.a)) / p.rect.width),
                ),
                y: Math.max(
                  -70,
                  Math.min(80, p.y + (100 * (e.clientY - p.b)) / p.rect.height),
                ),
              },
              true,
            );
          }}
          onLostPointerCapture={() => (drag.current = null)}
        />
      )}
      <Title d={d} />
    </div>
  );
}
function App() {
  const [advanced, setAdvanced] = useState(false);
  const [data, set] = useState(load),
    [v, version] = useState(2),
    [page, tab] = useState("Artwork"),
    [modal, open] = useState(""),
    [msg, toast] = useState(""),
    [q, search] = useState(""),
    [zoom, expand] = useState(false),
    [saved, save] = useState(true),
    [menu, toggle] = useState(false);
  const preview = useRef(),
    past = useRef([]),
    future = useRef([]),
    timer = useRef(),
    last = useRef(0);
  const [tool, showTool] = useState(""),
    [format, setFormat] = useState(
      () => localStorage.getItem("pepper-copy-template") || defaultFormat,
    );
  const source = useRef(),
    fields = useRef({}),
    target = useRef(),
    seek = useRef(0);
  function rewrite(field) {
    const el = fields.current[field],
      text = d[field];
    if (field === "body" && !redesign) {
      const range = literalRange(view, el.selectionStart, el.selectionEnd);
      if (!range) {
        notify("Select text outside the linked details");
        return;
      }
      target.current = { field, text: view.text, ...range };
      showTool("Rewrite");
      return;
    }
    const range = el.selectionEnd > el.selectionStart;
    target.current = {
      field,
      text,
      start: range ? el.selectionStart : 0,
      end: range ? el.selectionEnd : text.length,
    };
    showTool("Rewrite");
  }
  function rewriteButton(field) {
    if (locked || redesign) return null;
    return (
      <button
        className="rewrite"
        aria-label={
          "Rewrite " +
          { title: "headline", sub: "subtitle", body: "description" }[field]
        }
        title="Rewrite selection or whole field"
        disabled={!d[field].trim()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => rewrite(field)}
      >
        <WandSparkles />
      </button>
    );
  }
  function useFrame(photo, time) {
    edit({ photo, frame: time, show: true, ...position, flip: false });
    showTool("");
    tab("Artwork");
    notify("Frame selected · " + time);
  }
  const d = data[v],
    locked = v === 1;
  function notify(t) {
    toast(t);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => toast(""), 2100);
  }
  useEffect(() => {
    const persist = () => {
      try {
        localStorage.setItem(key, JSON.stringify(data));
        save(true);
      } catch {
        save(false);
      }
    };
    const id = setTimeout(persist, 250);
    window.addEventListener("pagehide", persist);
    return () => {
      clearTimeout(id);
      window.removeEventListener("pagehide", persist);
    };
  }, [data]);
  useEffect(() => {
    const esc = (e) => {
      if (e.key === "Escape") {
        showTool("");
        open("");
        toggle(false);
        expand(false);
      }
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  function edit(patch, group = false) {
    if (locked) return;
    if (!redesign) {
      if (
        !advanced &&
        ["name", "role", "company", "event"].some((k) => k in patch)
      )
        return;
      if ("company" in patch || "event" in patch) {
        const next = { ...d, ...patch };
        if (product) patch.sub = next.company;
        if (exhibitor) patch.sub = next.company + " at " + next.event;
      }
    }
    if (!group || Date.now() - last.current > 400)
      past.current = [...past.current.slice(-39), d];
    last.current = group ? Date.now() : 0;
    future.current = [];
    set({ ...data, [v]: { ...d, ...patch } });
  }
  function step(from, to) {
    if (!from.current.length) return;
    to.current.push(d);
    set({ ...data, [v]: from.current.pop() });
    last.current = 0;
  }
  function pick(n) {
    version(n);
    seek.current = 0;
    toggle(false);
    past.current = [];
    future.current = [];
    search("");
  }
  const copy = async (s) => {
    try {
      await navigator.clipboard.writeText(s);
      notify("Copied");
    } catch {
      notify("Clipboard unavailable");
    }
  };
  const view = description(d);
  const chapters = d.times.map((t, i) => t + "  " + d.topics[i]).join("\n");
  const copyText = format.replace(
    /\{(description|chapters|company|show)\}/g,
    (_, k) =>
      ({
        description: view.text,
        chapters,
        company: d.company,
        show: d.event,
      })[k],
  );
  const info = [d.title.replace(/\n/g, " "), copyText].join("\n\n");
  const issues = [
    !d.title.trim() && "Headline",
    !d.body.trim() && "Description",
    view.parts.some((part) => part.missing) && "Guest details",
    !d.reviewed && "Timestamps",
    d.topics.some((x) => !x.trim()) && "Chapter titles",
  ].filter(Boolean);
  function upload(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () =>
      edit({ photo: reader.result, frame: null, show: true, ...position });
    reader.readAsDataURL(file);
    e.target.value = "";
  }
  const icon = (title, I, fn, disabled = false) => (
    <button
      className="icon"
      title={title}
      aria-label={title}
      onClick={fn}
      disabled={disabled}
    >
      <I />
    </button>
  );
  const timings = (
    <div className="timings">
      {d.times.map((time, i) => (
        <div className="row" key={i}>
          <time>{time}</time>
          {!d.reviewed && time !== fresh[i] && (
            <>
              <ArrowRight />
              <time className="new">{fresh[i]}</time>
            </>
          )}
          <input
            disabled={locked || modal === "times"}
            aria-label={"Chapter " + (i + 1)}
            value={d.topics[i]}
            onChange={(e) =>
              edit(
                {
                  topics: d.topics.map((a, j) =>
                    i === j ? e.target.value : a,
                  ),
                },
                true,
              )
            }
          />
        </div>
      ))}
    </div>
  );
  return (
    <>
      <header>
        <img src="/icon.png" />
        Pepper
        <span className="divider" />{" "}
        {redesign ? (
          <>
            {" "}
            <select
              className="samplePicker"
              aria-label="Sample project and client"
              value={sample}
              onChange={(e) =>
                (location.search = new URLSearchParams({
                  client: e.target.value,
                }))
              }
            >
              {samples.map((path) => {
                const c = context(path);
                return (
                  <option key={path} value={path}>
                    {c.show} / {c.company} · {c.type}
                    {!redesign &&
                      c.type === "HUDDLE" &&
                      (c.sponsored ? " · Sponsored" : " · Paid")}
                  </option>
                );
              })}
            </select>
          </>
        ) : (
          <>
            <button onClick={() => showTool("Clients")}>
              <Folder />
              {client.show} <ChevronRight />
              {client.company}
              <ChevronDown />
            </button>
            <span className="sampleLabel">Demo</span>
          </>
        )}
        <div className="grow" />
        {redesign && (
          <a
            href="http://127.0.0.1:5198/"
            target="_blank"
            rel="noreferrer"
            className="designLink"
          >
            Original ↗
          </a>
        )}
        {!redesign && icon("Settings", Settings2, () => showTool("Settings"))}
        <button onClick={() => open("reset")}>
          <RotateCcw />
          Reset demo
        </button>
      </header>
      <main className={zoom ? "wide" : ""}>
        <div className="row heading">
          <div className="row crumb">
            <Folder />
            {client.mode} <ChevronRight />
            <b>{client.company}</b>
          </div>
          <div className="anchor">
            <button className="border" onClick={() => toggle(!menu)}>
              V{v}
              <ChevronDown />
            </button>
            {menu && (
              <div className="menu">
                {[2, 1].map((n) => (
                  <button key={n} onClick={() => pick(n)}>
                    V{n} · {n === 1 ? "Previous version" : "Latest export"}{" "}
                    {n === v && <Check />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="grow" />
          <small>
            {!saved
              ? "Couldn’t save draft"
              : locked
                ? "Read only"
                : data.delivery &&
                    data.deliveryInfo === info &&
                    JSON.stringify(data.delivery) === JSON.stringify(d)
                  ? "Published"
                  : null}
          </small>
          <button
            className="primary"
            disabled={locked}
            onClick={() => open("publish")}
          >
            Publish <ArrowUpRight />
          </button>
        </div>
        <nav>
          {[
            ["Artwork", Image],
            ["Description", FileText],
            ["Transcript", ScrollText],
          ].map(([name, I]) => (
            <button
              key={name}
              aria-pressed={name === page}
              onClick={() => {
                tab(name);
                expand(false);
              }}
            >
              <I />
              {name}
              {name === "Description" && !d.reviewed && <i />}
            </button>
          ))}
          <div className="grow" />
          {icon(
            "Undo",
            Undo2,
            () => step(past, future),
            !past.current.length || locked,
          )}
          {icon(
            "Redo",
            Redo2,
            () => step(future, past),
            !future.current.length || locked,
          )}
          {icon(
            zoom ? "Show controls" : "Focus preview",
            zoom ? Minimize2 : Maximize2,
            () => expand(!zoom),
          )}
        </nav>
        <section>
          <div className="preview">
            {page === "Transcript" && !redesign ? (
              <Player
                v={v}
                player={source}
                choose={locked ? null : useFrame}
                seek={seek.current}
              />
            ) : (
              <>
                <Art
                  key={v}
                  advanced={advanced}
                  d={d}
                  edit={locked ? null : edit}
                  preview={preview}
                />
              </>
            )}
            {!zoom && page !== "Artwork" && (
              <div className="version row">
                <History />
                <span>
                  {locked
                    ? "Viewing V1 · Original delivery"
                    : !d.reviewed
                      ? "V2 uses the V1 draft · Intro shortened by 12s"
                      : "V2 · Chapter timings updated"}
                </span>
                <div className="grow" />
                {locked ? (
                  <button onClick={() => pick(2)}>
                    Back to V2 <ArrowRight />
                  </button>
                ) : !d.reviewed ? (
                  <button
                    onClick={() => {
                      tab("Description");
                      open("times");
                    }}
                  >
                    Review timestamps <ArrowRight />
                  </button>
                ) : (
                  <Check />
                )}
              </div>
            )}
          </div>
          {!zoom && (
            <aside>
              {page === "Artwork" && !redesign ? (
                <Artwork
                  key={v}
                  {...{
                    d,
                    edit,
                    locked,
                    upload,
                    showTool,
                    fields,
                    rewriteButton,
                    ideas,
                    advanced,
                  }}
                />
              ) : page === "Artwork" ? (
                <>
                  <div className="row">
                    <b>Headline</b>
                    <div className="grow" />
                    {rewriteButton("title")}
                  </div>
                  <textarea
                    ref={(el) => (fields.current.title = el)}
                    aria-label="Headline"
                    className="headline"
                    rows="2"
                    maxLength="60"
                    disabled={locked}
                    value={d.title}
                    onChange={(e) => edit({ title: e.target.value }, true)}
                  />
                  <div className="row label">
                    Subtitle
                    <div className="grow" />
                    {!product && rewriteButton("sub")}
                  </div>
                  <input
                    disabled={locked || (!redesign && product)}
                    ref={(el) => (fields.current.sub = el)}
                    aria-label="Subtitle"
                    value={d.sub}
                    maxLength={70}
                    onChange={(e) => edit({ sub: e.target.value }, true)}
                  />
                  <details>
                    <summary>Headline suggestions</summary>
                    {ideas.map((t) => (
                      <button
                        key={t}
                        disabled={locked}
                        onClick={() => edit({ title: t })}
                      >
                        {t}
                        {t === d.title && <Check />}
                      </button>
                    ))}
                  </details>
                  <hr />
                  <div className="row">
                    <b>{product ? "Product image" : "Guest"}</b>
                    <div className="grow" />
                    {icon(
                      "Reset position",
                      RotateCcw,
                      () => edit({ ...position }),
                      locked,
                    )}
                    {icon(
                      (d.show ? "Hide " : "Show ") +
                        (product ? "product" : "guest"),
                      d.show ? Eye : EyeOff,
                      () => edit({ show: !d.show }),
                      locked,
                    )}
                  </div>
                  <div className="row guest">
                    <img src={d.photo} />
                    <div>
                      {client.company}
                      <small>
                        <LucideMove />
                        Drag to position
                      </small>
                    </div>
                    <div className="grow" />
                    <label className="replace">
                      <Upload />
                      Replace
                      <input
                        type="file"
                        hidden
                        disabled={locked}
                        accept="image/*"
                        onChange={upload}
                      />
                    </label>
                  </div>
                  <div className="row range">
                    Size
                    <input
                      type="range"
                      min={redesign ? 55 : product ? 100 : 25}
                      max={product && !redesign ? 150 : 175}
                      value={d.z}
                      disabled={locked || !d.show}
                      onChange={(e) => edit({ z: +e.target.value }, true)}
                    />
                    <span>{d.z}%</span>
                  </div>
                  {redesign && (
                    <>
                      <hr />
                      <div className="row backgrounds">
                        <b>Background</b>
                        <div className="grow" />
                        {["red_new", "orange", "teal_old"].map((bg, i) => (
                          <button
                            key={bg}
                            className={redesign ? "palette " + bg : ""}
                            title={
                              (redesign
                                ? [
                                    "Interviews blue",
                                    "Product orange",
                                    "Spotlight red",
                                  ]
                                : ["Midnight", "Orange", "Teal"])[i]
                            }
                            disabled={locked}
                            style={
                              redesign
                                ? undefined
                                : { backgroundImage: "url(/" + bg + ".jpg)" }
                            }
                            aria-pressed={d.bg === bg}
                            onClick={() => edit({ bg })}
                          >
                            {d.bg === bg && <Check />}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </>
              ) : page === "Description" ? (
                <>
                  <div className="row">
                    <b>Description</b>
                    <div className="grow" />
                    {rewriteButton("body")}
                    {icon("Copy description", Copy, () => copy(view.text))}
                  </div>
                  <LinkedCopy {...{ view, fields, edit, locked, notify }} />
                  <hr />
                  <div className="row">
                    <b>Chapters</b>
                    <div className="grow" />
                    {icon("Copy chapters", Copy, () => copy(chapters))}
                  </div>
                  {timings}
                  {!d.reviewed && (
                    <button
                      className="border action"
                      onClick={() => open("times")}
                    >
                      <Clock3 />
                      Update timestamps
                    </button>
                  )}
                </>
              ) : (
                <>
                  <div className="row">
                    <b>Transcript · V{v}</b>
                    <div className="grow" />
                    {icon("Copy transcript", Copy, () =>
                      copy(lines.join("\n")),
                    )}
                  </div>
                  <input
                    type="search"
                    placeholder="Search transcript"
                    value={q}
                    onChange={(e) => search(e.target.value)}
                  />
                  {lines.map(
                    (text, i) =>
                      text.toLowerCase().includes(q.toLowerCase()) && (
                        <div className="quote" key={i}>
                          <button
                            className="stamp"
                            onClick={() => {
                              seek.current = seconds((locked ? old : fresh)[i]);
                              if (source.current)
                                source.current.currentTime = seek.current;
                            }}
                          >
                            {(locked ? old : fresh)[i]}
                          </button>
                          {text}
                          {icon("Copy quote", Copy, () => copy(text))}
                        </div>
                      ),
                  )}
                  {!lines.some((t) =>
                    t.toLowerCase().includes(q.toLowerCase()),
                  ) && <p>No matches</p>}
                </>
              )}
            </aside>
          )}
        </section>
      </main>
      {tool && (
        <Panel heading={tool} close={() => showTool("")}>
          {tool === "Clients" && <Clients />}
          {tool === "Settings" && (
            <Settings
              advanced={advanced}
              setAdvanced={(value) => {
                setAdvanced(value);
                past.current = [];
                future.current = [];
              }}
              format={format}
              apply={(t) => {
                localStorage.setItem("pepper-copy-template", t);
                setFormat(t);
                showTool("");
              }}
            />
          )}
          {tool === "Choose frame" && (
            <Player
              v={v}
              player={source}
              choose={useFrame}
              seek={seek.current}
            />
          )}
          {tool === "Headshot library" && (
            <Library
              d={d}
              choose={({ photo, x, y, z, flip = false }) => {
                edit({ photo, x, y, z, flip, show: true, frame: null });
                showTool("");
              }}
            />
          )}
          {tool === "Rewrite" && (
            <Rewrite
              target={target.current}
              ideas={ideas}
              apply={(patch) => {
                if ("body" in patch) {
                  const result = templateEdit(view, patch.body);
                  if (result === null) {
                    notify("Keep linked details unchanged");
                    return;
                  }
                  patch.body = result;
                }
                edit(patch);
                showTool("");
              }}
              close={() => showTool("")}
            />
          )}
        </Panel>
      )}
      {modal && (
        <div
          className="scrim"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) open("");
          }}
        >
          <article role="dialog" aria-modal="true">
            <div className="row">
              <h2>
                {
                  {
                    publish: "Publish V2",
                    times: "Update timestamps",
                    reset: "Reset demo?",
                    done: "Published V2 · Demo",
                  }[modal]
                }
              </h2>
              <div className="grow" />
              {icon("Close", X, () => open(""))}
            </div>
            {modal === "times" ? (
              <>
                <p>
                  The intro is 12 seconds shorter. Only the chapter times will
                  change.
                </p>
                {timings}
              </>
            ) : modal === "reset" ? (
              <p>
                Restore both sample versions and discard your local changes?
              </p>
            ) : modal === "done" ? (
              <p>
                Video, thumbnail and INFO.txt delivered together in the
                simulation. No files were written to FINAL.
              </p>
            ) : (
              <>
                <div className="bundle">
                  <Art d={d} preview={preview} />
                  <div>
                    <b>04_FINAL</b>
                    <div className="row">
                      <Video />
                      {client.stem}.mp4
                    </div>
                    <div className="row">
                      <Image />
                      {client.stem}_THUMBNAIL.jpg
                    </div>
                    <div className="row">
                      <FileText />
                      INFO.txt
                    </div>
                  </div>
                </div>
                <pre>{info}</pre>
                {issues.length ? (
                  <p>Review before publishing · {issues.join(", ")}</p>
                ) : (
                  <small>
                    Demo only · Replaces the V{data.published} package in this
                    browser.
                  </small>
                )}
              </>
            )}
            <footer>
              {modal !== "done" && (
                <button onClick={() => open("")}>Cancel</button>
              )}
              <button
                className="primary"
                onClick={() => {
                  if (modal === "publish") {
                    if (issues.length) {
                      expand(false);
                      tab(
                        ["Headline", "Guest details"].includes(issues[0])
                          ? "Artwork"
                          : "Description",
                      );
                      open(issues[0] === "Timestamps" ? "times" : "");
                      return;
                    }
                    set({
                      ...data,
                      published: 2,
                      delivery: d,
                      deliveryInfo: info,
                    });
                    open("done");
                    return;
                  }
                  if (modal === "times") {
                    edit({ times: fresh, reviewed: true });
                    notify("Timestamps updated · Copy preserved");
                  }
                  if (modal === "reset") {
                    set(initial);
                    pick(2);
                    tab("Artwork");
                    expand(false);
                  }
                  open("");
                }}
              >
                {
                  {
                    publish: issues.length
                      ? "Review " + issues[0].toLowerCase()
                      : "Publish",
                    times: "Update timestamps",
                    reset: "Reset demo",
                    done: "Done",
                  }[modal]
                }
              </button>
            </footer>
          </article>
        </div>
      )}
      {msg && (
        <div className="toast">
          <Check />
          {msg}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
