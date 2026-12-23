import React, { useRef } from "react";
import {
  Camera,
  Upload,
  UserRound,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
} from "lucide-react";
import { exhibitor, product } from "./context";
import "./artwork.css";

export function Artwork({
  d,
  edit,
  locked,
  upload,
  showTool,
  fields,
  rewriteButton,
  ideas,
  advanced,
}) {
  const file = useRef();
  const options = useRef([...new Set([d.title, ...ideas])]);
  const current = options.current.indexOf(d.title);
  function cycle(direction) {
    const pool = options.current;
    const i =
      current < 0
        ? direction > 0
          ? 0
          : pool.length - 1
        : (current + direction + pool.length) % pool.length;
    edit({ title: pool[i] });
  }
  function tool(label, Icon, action, props = {}) {
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={locked}
        onClick={action}
        {...props}
      >
        <Icon />
      </button>
    );
  }
  function field(id, label, limit, multi = false) {
    const Input = multi ? "textarea" : "input";
    return (
      <Input
        className={"lineEdit " + id}
        placeholder={label}
        aria-label={label}
        ref={(el) => {
          fields.current[id] = el;
        }}
        value={d[id] ?? ""}
        rows={multi ? (id === "title" ? 2 : 1) : undefined}
        onKeyDown={(e) => {
          if (
            id !== "title" &&
            e.key === "Enter" &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            e.target.blur();
          }
        }}
        maxLength={limit}
        disabled={
          locked ||
          ((product || exhibitor) && id === "sub") ||
          (!advanced && ["name", "role", "company", "event"].includes(id))
        }
        onChange={(e) =>
          edit(
            {
              [id]:
                id === "title"
                  ? e.target.value
                  : e.target.value.replace(/\n/g, " "),
            },
            true,
          )
        }
      />
    );
  }
  return (
    <div className="artwork">
      <div className="writing" data-part="title">
        <div className="bar">
          <b>Headline</b>
          <div className="grow" />
          {!locked && (
            <div className="cycle">
              {tool("Previous headline", ChevronLeft, () => cycle(-1))}
              <span>
                {current < 0 ? "–" : current + 1} / {options.current.length}
              </span>
              {tool("Next headline", ChevronRight, () => cycle(1))}
            </div>
          )}
          {rewriteButton("title")}
        </div>
        {field("title", "Headline", 60, true)}
      </div>
      <div className="writing" data-part="sub">
        <div className="bar">
          <b>Subtitle</b>
          <div className="grow" />
          {!product && !exhibitor && rewriteButton("sub")}
        </div>
        {field("sub", "Subtitle", 70)}
      </div>
      <div className="person">
        <div className="bar">
          <b>{product ? "Product image" : "Guest"}</b>
          <div className="grow" />
          {tool(
            (d.show ? "Hide " : "Show ") + (product ? "image" : "portrait"),
            d.show ? Eye : EyeOff,
            () => edit({ show: !d.show }),
          )}
        </div>
        <div className="identityRow">
          <button
            className="portrait"
            data-part="portrait"
            title="Replace image"
            disabled={locked}
            onClick={() => file.current.click()}
            aria-label="Replace image"
          >
            <img src={d.photo} alt="" style={{ opacity: d.show ? 1 : 0.45 }} />
            <Upload />
          </button>
          <input
            type="file"
            ref={file}
            hidden
            disabled={locked}
            accept="image/*"
            onChange={upload}
          />
          <div className="identityText">
            {!product && (
              <>
                <div data-part="name">
                  {field("name", "Guest name", 120, true)}
                </div>
                <div data-part="role">
                  {field("role", "Job title", 120, true)}
                </div>
              </>
            )}
            <div data-part="company">{field("company", "Company", 100)}</div>
            {advanced && (exhibitor || product) && field("event", "Show", 100)}
          </div>
        </div>
        {!locked && (
          <div className="sources" data-part="portrait">
            <button onClick={() => file.current.click()}>
              <Upload />
              Replace
            </button>
            {!product && (
              <button onClick={() => showTool("Headshot library")}>
                <UserRound />
                Library
              </button>
            )}
            <button onClick={() => showTool("Choose frame")}>
              <Camera />
              {d.frame || "Frame"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
