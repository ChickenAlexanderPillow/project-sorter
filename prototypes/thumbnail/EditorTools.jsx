import { suggestions, replaceSelection } from "./draft.js";
import React, { useState, useRef, useEffect } from "react";
import {
  X,
  Camera,
  Check,
  UserRound,
  WandSparkles,
  Settings2,
  Video,
  Copy,
  ArrowRight,
} from "lucide-react";
import { sample, client, samples, context, product } from "./context";
import "./editor.css";

export const videoURL = (v) =>
  "/media/" + (product ? "product" : "interview") + "-" + v + ".mp4";
export const seconds = (t) =>
  t.split(":").reduce((a, b) => a * 60 + Number(b), 0);
const stamp = (n) =>
  [Math.floor(n / 60), Math.floor(n % 60)]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
export function Panel({ heading, close, children }) {
  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <article role="dialog" aria-label={heading}>
        <div className="row">
          <h2>{heading}</h2>
          <div className="grow" />
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </article>
    </div>
  );
}
export function Clients() {
  return (
    <div className="clients">
      {samples.map((path) => {
        const c = context(path);
        return (
          <a href={"/?" + new URLSearchParams({ client: path })} key={path}>
            <span>
              <b>{c.company}</b>
              <small>
                {c.show} · {c.mode}
                {c.type === "HUDDLE" &&
                  (c.sponsored ? " · Sponsored" : " · Paid")}
              </small>
            </span>
            {sample === path ? <Check /> : <ArrowRight />}
          </a>
        );
      })}
    </div>
  );
}
export const defaultFormat = "{description}\n\n{chapters}";
export function Settings({ format, apply, advanced, setAdvanced }) {
  const [text, change] = useState(format);
  const [enabled, toggle] = useState(advanced);
  return (
    <>
      <label className="modeOption">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => toggle(e.target.checked)}
        />
        Advanced mode · Edit source details
      </label>
      <p>
        Default description for all clients on this browser. Changes appear in
        the Publish preview. Saved copy stays intact.
      </p>
      <textarea
        aria-label="Description template"
        rows={6}
        value={text}
        onChange={(e) => change(e.target.value)}
      />
      <small>
        Keep {"{description}"} and {"{chapters}"}. Add {"{company}"} or{" "}
        {"{show}"} where needed.
      </small>
      <footer>
        <button onClick={() => change(defaultFormat)}>Restore default</button>
        <button
          className="primary"
          disabled={
            !text.includes("{description}") || !text.includes("{chapters}")
          }
          onClick={() => {
            if (enabled !== advanced) setAdvanced(enabled);
            apply(text);
          }}
        >
          Apply
        </button>
      </footer>
    </>
  );
}
export function Player({ v, choose, player, seek }) {
  const [now, time] = useState(0),
    [ready, enable] = useState(false),
    [error, fail] = useState("");
  function capture() {
    const el = player.current;
    if (!el || el.seeking || el.readyState < 2) return;
    el.pause();
    const c = document.createElement("canvas");
    c.width = el.videoWidth;
    c.height = el.videoHeight;
    c.getContext("2d").drawImage(el, 0, 0);
    choose(c.toDataURL("image/jpeg", 0.96), stamp(el.currentTime));
  }
  return (
    <div className="player">
      <video
        ref={player}
        key={v}
        src={videoURL(v)}
        controls
        playsInline
        preload="auto"
        onError={() => fail("Sample video unavailable")}
        onLoadedData={(e) => {
          enable(true);
          if (seek) e.target.currentTime = seek;
        }}
        onSeeking={() => enable(false)}
        onSeeked={() => enable(true)}
        onTimeUpdate={(e) => time(e.target.currentTime)}
      />
      <div className="row under">
        <Video />
        Sample export · V{v}
        <div className="grow" />
        {error || stamp(now)}
        {choose && (
          <button className="border" disabled={!ready} onClick={capture}>
            <Camera />
            Use frame
          </button>
        )}
      </div>
    </div>
  );
}
const libraryKey = "pepper-demo-portraits-v1";
function readLibrary() {
  try {
    return JSON.parse(localStorage.getItem(libraryKey)) || [];
  } catch {
    return [];
  }
}
const archive = [
  {
    personId: "guest-01",
    name: "Oliver Lamb",
    company: "Kambi",
    photo: "/face.webp",
    x: -49,
    y: -201,
    z: 100,
  },
  {
    personId: "guest-02",
    name: "Hmayak Arakelyan",
    company: "Digitain",
    photo: "/digitain.webp",
    x: -39,
    y: -276,
    z: 94,
  },
];
export function Library({ d, choose }) {
  const [list, set] = useState(readLibrary),
    [q, search] = useState(""),
    [err, fail] = useState("");
  const records = [...list, ...archive];
  const match = (item) =>
    item.personId
      ? item.personId === d.personId
      : item.name.toLowerCase() === d.name.trim().toLowerCase() &&
        item.company === d.company;
  const filtered = records.filter((item) =>
    q
      ? (item.name + " " + item.company).toLowerCase().includes(q.toLowerCase())
      : match(item),
  );
  function remember() {
    const next = [
      {
        name: d.name.trim(),
        personId: d.personId,
        company: d.company,
        photo: d.photo,
        x: d.x,
        y: d.y,
        z: d.z,
        flip: d.flip,
      },
      ...list,
    ];
    try {
      localStorage.setItem(libraryKey, JSON.stringify(next));
      set(next);
      search("");
    } catch {
      fail("Browser storage full. Try a smaller image.");
    }
  }
  return (
    <>
      <input
        className="lookup"
        type="search"
        value={q}
        placeholder="Search all guests or companies"
        onChange={(e) => search(e.target.value)}
      />
      <small>
        {q ? "Search results" : "Matching " + d.name + " · " + d.company}
      </small>
      <div className="library">
        {filtered.map((item, i) => (
          <button key={i} onClick={() => choose(item)}>
            <img src={item.photo} />
            <span>
              {item.name}
              <small>{item.company}</small>
            </span>
          </button>
        ))}
      </div>
      {!filtered.length && <p>No matching headshots</p>}
      {err && <p>{err}</p>}
      <footer>
        <button
          disabled={
            !d.name.trim() ||
            records.some((i) => match(i) && i.photo === d.photo)
          }
          onClick={remember}
        >
          <UserRound />
          Save current headshot to library
        </button>
      </footer>
    </>
  );
}
export function Rewrite({ target, ideas, apply, close }) {
  const { field, text, start, end } = target;
  const original = text.slice(start, end);
  const partial = start > 0 || end < text.length;
  const choices = suggestions(target, ideas, client);
  const [n, next] = useState(0),
    [manual, change] = useState(null);
  const replacement = manual ?? choices[n] ?? original;
  const updated = replaceSelection(target, replacement);
  return (
    <>
      <p className="selection">
        {partial && <span>{text.slice(0, start).slice(-50)}</span>}
        <strong>{original}</strong>
        {partial && <span>{text.slice(end, end + 50)}</span>}
      </p>
      <small>
        {choices.length
          ? "Suggested rewrite · Sample copy"
          : "No sample suggestion for this selection. Edit it below."}
      </small>
      <textarea
        aria-label="Replacement"
        rows={4}
        value={replacement}
        onChange={(e) => change(e.target.value)}
      />
      <footer>
        {choices.length > 1 && (
          <button
            onClick={() => {
              change(null);
              next((n + 1) % choices.length);
            }}
          >
            Another
          </button>
        )}
        <button onClick={close}>Cancel</button>
        <button
          className="primary"
          disabled={
            !replacement.trim() ||
            updated === text ||
            updated.length > ({ title: 60, sub: 70 }[field] ?? Infinity)
          }
          onClick={() => apply({ [field]: updated })}
        >
          Replace
        </button>
      </footer>
    </>
  );
}
