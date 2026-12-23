import React, { useState } from "react";
import { LoaderCircle, Search, X } from "lucide-react";
import { CopyButton, Icon, RetryButton } from "./Fields";
import "./transcript.css";

export function Transcript({
  draft,
  locked,
  edit,
  seek,
  clock,
  transcribing,
  error,
  retry,
}) {
  const [search, setSearch] = useState("");
  const [searching, toggle] = useState(false);
  const [editing, setEditing] = useState(null);
  const timed = draft.segments.length > 0;
  const text = timed
    ? draft.segments.map((s) => s.text).join("\n")
    : draft.transcriptText || "";
  const lines = timed
    ? draft.segments
    : text
        .split(/\n+|(?<=[.!?])\s+(?=[A-Z])/)
        .filter((t) => t.trim())
        .map((text) => ({ text }));
  const needle = search.trim().toLowerCase();
  const matches = lines
    .map((s, index) => ({ ...s, index }))
    .filter((s) => s.text.toLowerCase().includes(needle));
  const showSearch = searching && !!text.trim();
  function closeSearch() {
    toggle(false);
    setSearch("");
  }
  return (
    <aside className="nt-transcript">
      <div className="bar">
        <b>Transcript</b>
        <span className="grow" />
        {retry && !transcribing && (
          <RetryButton title="Retry transcript" disabled={locked} onClick={retry} />
        )}
        {transcribing ? (
          <span
            role="status"
            aria-label="Transcribing audio with OpenAI"
            title="Transcribing audio with OpenAI"
            className="nt-speech-spinner"
          >
            <LoaderCircle className="nt-spin" />
          </span>
        ) : text.trim() ? (
          <>
            <Icon
              title={showSearch ? "Close search" : "Search transcript"}
              aria-expanded={showSearch}
              onClick={() => (showSearch ? closeSearch() : toggle(true))}
            >
              {showSearch ? <X /> : <Search />}
            </Icon>
            <CopyButton title="Copy transcript" text={text} />
          </>
        ) : null}
      </div>
      {error && <small role="alert">{error}</small>}
      {showSearch && (
        <input
          type="search"
          autoFocus
          aria-label="Search transcript"
          placeholder="Search transcript"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") closeSearch();
          }}
        />
      )}
      {!timed && !showSearch ? (
        (!transcribing || text.trim()) && (
          <textarea
            className="nt-transcript-text"
            aria-label="Transcript text"
            placeholder="Paste a transcript here"
            rows={12}
            value={text}
            readOnly={locked}
            onChange={(e) =>
              edit({ transcriptText: e.target.value }, "transcript")
            }
          />
        )
      ) : (
        <div className="nt-passages">
          {matches.map(({ time, text, index }) => (
            <div key={index} className="nt-segment">
              {Number.isFinite(time) && (
                <button
                  type="button"
                  className="nt-stamp"
                  title={"Seek to " + clock(time)}
                  onClick={() => { setEditing(null); seek(time); }}
                >
                  {clock(time)}
                </button>
              )}
              {locked || showSearch || !timed ? (
                <span>{text}</span>
              ) : editing !== index ? (
                <button
                  type="button"
                  className="nt-passage"
                  title="Jump to passage. Double-click to edit."
                  onClick={() => seek(time)}
                  onDoubleClick={() => setEditing(index)}
                  onKeyDown={(e) => { if (e.key === "F2") setEditing(index); }}
                >{text}</button>
              ) : (
                <textarea
                  autoFocus
                  onBlur={() => setEditing(null)}
                  onKeyDown={(e) => { if (e.key === "Escape") setEditing(null); }}
                  aria-label={"Passage " + (index + 1)}
                  value={text}
                  onChange={(e) =>
                    edit(
                      {
                        segments: draft.segments.map((s, i) =>
                          i === index ? { ...s, text: e.target.value } : s,
                        ),
                      },
                      "segment-" + index,
                    )
                  }
                />
              )}
              <CopyButton title="Copy quote" text={text} />
            </div>
          ))}
          {text.trim() && !matches.length && <p>No matches</p>}
        </div>
      )}
    </aside>
  );
}
