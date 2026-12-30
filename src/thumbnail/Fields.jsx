import React, { useLayoutEffect, useRef, useState } from "react";
import {
  LoaderCircle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Upload,
  UserRound,
  WandSparkles,
  SlidersHorizontal,
  Check,
  Plus,
  Braces,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { insertField, removeField } from "./literal.mjs";
import "./fields.css";
import { useDismiss } from "./useDismiss";
const EmojiPicker = React.lazy(() => import("./EmojiPicker"));
export function Icon({ title, children, ...props }) {
  return (
    <button
      type="button"
      aria-label={title}
      title={title}
      className="nt-icon"
      {...props}
    >
      {children}
    </button>
  );
}
export function RetryButton({ title, disabled, onClick }) {
  return (
    <Icon className="nt-icon nt-retry" title={title} disabled={disabled} onClick={onClick}>
      <RotateCcw />
    </Icon>
  );
}
export function CopyButton({ text, title = "Copy", disabled = false }) {
  const [done, set] = useState(false);
  return (
    <Icon
      title={title}
      disabled={disabled || !text || /[{}]/.test(text)}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        set(true);
        setTimeout(() => set(false), 1300);
      }}
    >
      {done ? <Check /> : <Copy />}
    </Icon>
  );
}
function SourceMenu({ source, insert, close, panel }) {
  const { identity, event, product, edit, person } = source;
  function row(field, id, label, value, update) {
    return (
      <div className="nt-field-row">
        <label>
          <span>{label}</span>
          <input value={value ?? ""} onChange={(e) => update(e.target.value)} />
        </label>
        <Icon
          title={`Insert linked ${label.toLowerCase()}${value ? " · " + value : ""}`}
          onClick={() => insert(id == null ? { field } : { field, id })}
        >
          <Plus />
        </Icon>
      </div>
    );
  }
  return (
    <div
      className="nt-field-menu"
      ref={panel}
      role="group"
      aria-label="Source fields"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      <b>Source fields</b>
      {identity.companies.map((c, i) => (
        <React.Fragment key={c.id}>
          {row("Company", c.id, "Company", c.name, (name) =>
            edit({
              identity: {
                ...identity,
                companies: identity.companies.map((a, j) =>
                  i === j ? { ...a, name } : a,
                ),
              },
            }),
          )}
        </React.Fragment>
      ))}
      {identity.people.map((g, i) => (
        <div className="nt-guest-fields" key={g.id}>
          {row("Name", g.id, "Name", g.name, (name) => person(i, { name }))}
          {row("Title", g.id, "Job title", g.title, (title) =>
            person(i, { title }),
          )}
          {identity.companies.length > 1 && (
            <label>
              <span>Employer</span>
              <select
                value={g.company_id}
                onChange={(e) => person(i, { company_id: e.target.value })}
              >
                {identity.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      ))}
      {row("Show", null, "Show", event, (event) => edit({ event }))}
      {product != null &&
        row("Product", null, "Product", product, (product) =>
          edit({ product }),
        )}
    </div>
  );
}

function selectionOffsets(editor) {
  const selection = window.getSelection();
  if (!selection.rangeCount || !editor.contains(selection.anchorNode) ||
      !editor.contains(selection.focusNode)) return;
  const range = selection.getRangeAt(0).cloneRange();
  const length = range.toString().length;
  range.setStart(editor, 0);
  const end = range.toString().length;
  return [end - length, end];
}

function placeCaret(editor, offset) {
  editor.focus();
  const selection = window.getSelection();
  for (const [index, node] of editor.childNodes.entries()) {
    const length = node.textContent.length;
    if (offset <= length) {
      if (node.nodeType === Node.TEXT_NODE) selection.collapse(node, offset);
      else selection.collapse(editor, index + (offset ? 1 : 0));
      return;
    }
    offset -= length;
  }
  selection.collapse(editor, editor.childNodes.length);
}

export function Highlight({ row, index, values, locked, change, remove }) {
  const input = useRef(), caret = useRef();
  const [open, setOpen] = useState(false);
  const popup = useDismiss(open, setOpen);
  return (
    <div className="nt-highlight">
      <button type="button" ref={popup.trigger} className="nt-emoji"
        title="Choose emoji" aria-label={"Choose emoji for highlight " + (index + 1)}
        aria-expanded={open} aria-haspopup="dialog" disabled={locked}
        onClick={() => setOpen(!open)}>{row.emoji || "+"}</button>
      {open && !locked && <React.Suspense fallback={null}>
        <EmojiPicker popup={popup} value={row.emoji} select={emoji => {
          setOpen(false);
          change({ emoji });
        }} />
      </React.Suspense>}
      <Description input={input} caret={caret} label={"Highlight " + (index + 1)}
        body={row.body} values={values} locked={locked} change={body => change({ body })} />
      {!locked && <Icon title={"Remove highlight " + (index + 1)} onClick={remove}><Trash2 /></Icon>}
    </div>
  );
}

// Keep DOM ownership with the browser while typing, including IME composition.
// Only rebuild on an external change, or to restore a protected reference.
function Description({ input, caret, body, values, locked = false, change, label = "Intro" }) {
  const restore = useRef(null);
  const fields = body.flatMap((part, i) => typeof part === "string" ? [] : [i]);
  function draw() {
    const editor = input.current;
    const nodes = body.map((part, i) => {
      if (typeof part === "string") return part;
      const chip = document.createElement("mark");
      chip.contentEditable = "false";
      chip.className = "nt-field-chip version-label";
      chip.dataset.field = JSON.stringify(part);
      const label = document.createElement("button");
      label.type = "button";
      label.disabled = locked;
      label.textContent = values[i];
      const remove = document.createElement("button");
      remove.type = "button";
      remove.disabled = locked;
      remove.title = "Remove linked " + part.field.toLowerCase() + " · " + values[i];
      remove.setAttribute("aria-label", remove.title);
      remove.className = "nt-remove-field";
      chip.append(label, remove);
      return chip;
    });
    editor.replaceChildren(...nodes);
  }
  function intact() {
    const chips = input.current.querySelectorAll(".nt-field-chip");
    return chips.length === fields.length && fields.every((index, position) => {
      const chip = chips[position];
      return chip.parentNode === input.current &&
        chip.dataset.field === JSON.stringify(body[index]) &&
        chip.textContent === values[index] &&
        chip.firstChild?.disabled === locked;
    });
  }
  useLayoutEffect(() => {
    if (input.current.textContent !== values.join("") || !intact()) draw();
    if (restore.current !== null) {
      placeCaret(input.current, restore.current);
      restore.current = null;
    }
  });
  function rememberSelection() {
    const range = selectionOffsets(input.current);
    if (range) caret.current = range[1];
  }
  function onInput() {
    const editor = input.current;
    if (!intact()) {
      draw();
      placeCaret(editor, caret.current ?? 0);
      return;
    }
    let position = 0;
    const parts = Array.from(editor.childNodes, node =>
      node.nodeType === Node.TEXT_NODE ? node.data :
      node.matches(".nt-field-chip") ? body[fields[position++]] : node.textContent,
    );
    caret.current = selectionOffsets(editor)?.[1];
    change(parts.length ? parts : [""]);
  }
  return (
    <div
      role="textbox"
      aria-label={label}
      aria-multiline="true"
      aria-readonly={locked}
      className="nt-description-input"
      ref={input}
      contentEditable={locked ? false : "plaintext-only"}
      onCopy={event => {
        // Native clipboard serialization skips non-editable chip buttons.
        const range = selectionOffsets(input.current);
        if (!range || range[0] === range[1]) return;
        event.clipboardData.setData("text/plain", values.join("").slice(...range));
        event.preventDefault();
      }}
      onInput={onInput}
      onKeyUp={rememberSelection}
      onPointerUp={rememberSelection}
      onMouseDown={event => {
        if (event.target.closest(".nt-remove-field")) event.preventDefault();
      }}
      onClick={event => {
        const chip = event.target.closest(".nt-field-chip");
        if (!chip || locked) return;
        const index = fields[Array.from(input.current.querySelectorAll(".nt-field-chip")).indexOf(chip)];
        const offset = values.slice(0, index).join("").length;
        if (event.target.closest(".nt-remove-field")) {
          caret.current = offset;
          restore.current = offset;
          change(removeField(body, index));
        } else {
          chip.firstChild.focus();
          caret.current = offset + values[index].length;
        }
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && event.target.closest(".nt-field-chip")) {
          event.stopPropagation();
          placeCaret(input.current, caret.current ?? 0);
        }
      }}
    />
  );
}

export function Writing({
  label,
  loading,
  part,
  body,
  values,
  locked,
  change,
  ideas = [],
  action,
  children,
  hover,
  highlight,
  fields,
  normalize,
}) {
  const input = useRef(),
    caret = useRef(),
    [menu, showMenu] = useState(false),
    [proposal, set] = useState();
  const sourcePopup = useDismiss(menu, showMenu);
  const value = values.join(""),
    linked = part === "body";
  const options = useRef([...new Set([value, ...ideas])]).current;
  const current = options.indexOf(value);
  const cycle = (direction) =>
    change([
      options[
        (Math.max(current, 0) + direction + options.length) % options.length
      ],
    ]);
  const Input = part === "sub" ? "input" : "textarea";
  const source = JSON.stringify([body, values]);
  function rewrite() {
    const [a, b] = selectionOffsets(input.current) ?? [0, 0];
    const from = a === b ? 0 : a,
      to = a === b ? value.length : b;
    let cursor = 0;
    const next = body.map((part, i) => {
      const start = cursor;
      cursor += values[i].length;
      if (typeof part !== "string" || start >= to || cursor <= from)
        return part;
      const left = Math.max(0, from - start),
        right = Math.min(part.length, to - start);
      const literal = part
        .slice(left, right)
        .replace(/[ \t]+/g, " ")
        .replace(/\bin order to\b/gi, "to")
        .replace(/\bvery /gi, "")
        .replace(
          /joins iGaming Business to discuss/g,
          "talks to iGaming Business about",
        )
        .replace(/\bthe technology behind\b/gi, "what powers")
        .replace(/\bThe Future of\b/i, "What’s Next for")
        .replace(/\bReflecting on\b/i, "Looking back at");
      return (
        part.slice(0, left) +
        literal.replace(/^./, (c) =>
          from === 0 && start === 0 ? c.toUpperCase() : c,
        ) +
        part.slice(right)
      );
    });
    set({ source, next });
  }
  return (
    <div
      className="writing"
      data-lit={hover === part}
      onPointerEnter={() => highlight?.(part)}
      onPointerLeave={() => highlight?.("")}
    >
      <div className="bar">
        <b>{label}</b>
        {loading && <LoaderCircle className="nt-spin" size={14} aria-label={"Generating " + label} />}
        <span className="grow" />
        {action}
        {linked && fields && !locked && (
          <Icon
            title="Source fields and linked inserts"
            ref={sourcePopup.trigger}
            aria-expanded={menu}
            onClick={() => showMenu(!menu)}
          >
            <Braces />
          </Icon>
        )}
        {options.length > 1 && !locked && (
          <div className="cycle">
            <Icon title="Previous headline" onClick={() => cycle(-1)}>
              <ChevronLeft />
            </Icon>
            <span>
              {current < 0 ? "–" : current + 1} / {options.length}
            </span>
            <Icon title="Next headline" onClick={() => cycle(1)}>
              <ChevronRight />
            </Icon>
          </div>
        )}
        {!locked && linked && (
          <Icon
            title={"Rewrite " + label}
            onMouseDown={(e) => e.preventDefault()}
            onClick={rewrite}
          >
            <WandSparkles />
          </Icon>
        )}
        {linked && <CopyButton text={value} title="Copy intro" disabled={loading} />}
      </div>
      {menu && fields && !locked && (
        <SourceMenu
          panel={sourcePopup.panel}
          source={fields}
          close={() => showMenu(false)}
          insert={(field) => {
            const next = insertField(
              body,
              values,
              caret.current ?? value.length,
              field,
            );
            change(next);
            showMenu(false);
            requestAnimationFrame(() => {
              const el = input.current;
              if (!el) return;
              const after = next.slice(next.indexOf(field) + 1);
              const suffix = after.reduce(
                (length, part) =>
                  length +
                  (typeof part === "string"
                    ? part.length
                    : values[body.indexOf(part)].length),
                0,
              );
              caret.current = el.textContent.length - suffix;
              placeCaret(el, caret.current);
            });
          }}
        />
      )}
      {linked ? (
        <Description
          input={input}
          caret={caret}
          body={body}
          values={values}
          locked={locked}
          change={change}
        />
      ) : (
        <div>
          <Input
            value={value}
            disabled={locked}
            aria-label={label}
            className={"lineEdit " + part}
            rows={1}
            maxLength={part === "title" ? 60 : 70}
            placeholder={label}
            ref={input}
            onChange={(event) => change([event.target.value])}
            onBlur={(event) => {
              const next = normalize?.(event.target.value);
              if (next !== undefined && next !== event.target.value) change([next]);
            }}
          />
        </div>
      )}
      {children}
      {proposal && (
        <div className="nt-proposal">
          {proposal.next
            .map((v, i) => (typeof v === "string" ? v : values[i]))
            .join("")}
          <div className="bar">
            <button
              disabled={locked || proposal.source !== source}
              onClick={() => {
                change(proposal.next);
                set(null);
              }}
            >
              Replace
            </button>
            <button onClick={() => set(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
export function Guest({
  guest,
  identity,
  photo = {},
  product,
  locked,
  lit,
  enter,
  leave,
  update,
  replace,
  browse,
  frame,
  front,
  advanced,
  correct,
}) {
  const picker = useRef(),
    [controls, toggle] = useState(false);
  const lowerPopup = useDismiss(controls, toggle);
  const visible = photo.showHeadshot !== false;
  return (
    <div
      className="person"
      data-lit={lit}
      onPointerEnter={enter}
      onPointerLeave={leave}
    >
      <div className="bar">
        <b>{product ? "Product image" : "Guest"}</b>
        <span className="grow" />
        {!product && (
          <Icon
            title="Lower third and order"
            ref={lowerPopup.trigger}
            aria-expanded={controls}
            onClick={() => toggle(!controls)}
          >
            <SlidersHorizontal />
          </Icon>
        )}
        <Icon
          title={product ? (visible ? "Hide frame" : "Show frame") : (visible ? "Hide portrait" : "Show portrait")}
          disabled={locked}
          onClick={() => update({ showHeadshot: !visible })}
        >
          {visible ? <Eye /> : <EyeOff />}
        </Icon>
      </div>
      <div className="identityRow">
        <button
          className="portrait"
          aria-label={product ? "Use frame" : "Replace image"}
          disabled={locked}
          onClick={product ? frame : () => picker.current.click()}
        >
          {photo.headshotUrl ? (
            <img
              src={photo.headshotUrl}
              alt=""
              style={{ opacity: visible ? 1 : 0.45 }}
            />
          ) : (
            product ? <Camera /> : <UserRound />
          )}
          {!product && <Upload />}
        </button>
        <input
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          ref={picker}
          onChange={(e) => {
            const f = e.target.files[0];
            if (f) replace(f);
            e.target.value = "";
          }}
        />
        <div className="identityText">
          {!product &&
            [
              ["name", "Guest name"],
              ["title", "Job title"],
            ].map(([k, label]) => (
              <textarea
                key={k}
                rows={1}
                className={"lineEdit " + (k === "title" ? "role" : "name")}
                aria-label={label}
                disabled={locked || !advanced}
                value={guest[k] || ""}
                onChange={(e) =>
                  correct({ [k]: e.target.value.replace(/\n/g, " ") })
                }
              />
            ))}
          <span>
            {product
              ? identity.companies.map((c) => c.name).join(" & ")
              : identity.companies.find((c) => c.id === guest.company_id)?.name}
          </span>
        </div>
      </div>
      <div className="sources">
        {!product && <button disabled={locked} onClick={() => picker.current.click()}>
          <Upload />
          Replace
        </button>}
        {!product && (
          <button onClick={browse}>
            <UserRound />
            Library
          </button>
        )}
        {product && <button disabled={locked} onClick={frame}>
          <Camera />
          Use frame
        </button>}
      </div>
      {controls && (
        <div className="nt-lower" ref={lowerPopup.panel}>
          {["Name", "Title", "Company"].map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={photo["show" + k] !== false}
                onChange={(e) => update({ ["show" + k]: e.target.checked })}
              />
              {k}
            </label>
          ))}
          {identity.people.length > 1 && (
            <button onClick={front}>Bring forward</button>
          )}
        </div>
      )}
    </div>
  );
}
