import React, { useEffect, useState, useRef } from "react";
import { client, exhibitor, product } from "./context.js";
import "./generator.css";

import { createPainter } from "./painter";
import { FlipHorizontal2, RotateCcw } from "lucide-react";
export function GeneratorArt({ d, edit, preview, advanced = false }) {
  const ref = useRef(),
    drag = useRef(),
    painter = useRef();
  const [error, fail] = useState(false);
  const [layout, setLayout] = useState({});
  const [direct, focus] = useState(null);
  const editing = direct?.part;
  const original = useRef();
  const session = useRef(false);
  const labels = {
    portrait: product ? "Product image" : "Guest portrait",
    title: "Headline",
    sub: "Subtitle",
    name: "Guest name",
    role: "Job title",
    company: "Company from client",
    logo: "Brand from client",
  };
  function start(part, box) {
    if (
      !edit ||
      !box.font ||
      (!advanced && ["name", "role", "company"].includes(part)) ||
      ((product || exhibitor) && part === "sub")
    )
      return;
    original.current = d[part];
    session.current = true;
    focus({ part, box });
  }
  function finish(cancel = false) {
    if (!session.current) return;
    session.current = false;
    if (cancel) edit({ [editing]: original.current }, true);
    focus(null);
  }

  useEffect(() => {
    let active = true;
    const canvas = ref.current;
    painter.current ??= createPainter();
    const frame = requestAnimationFrame(async () => {
      try {
        if (!active) return;
        if (
          !edit &&
          preview.current?.draft === d &&
          preview.current.canvas !== canvas
        ) {
          const source = preview.current.canvas;
          canvas.width = source.width;
          canvas.height = source.height;
          canvas.getContext("2d").drawImage(source, 0, 0);
          return;
        }
        const logo = product
          ? "product"
          : exhibitor
            ? "huddle"
            : client.sponsored
              ? "interviews_with_sponsor"
              : "huddle_interviews";
        const image = d.show ? d.photo : undefined;
        const rawMode = product
          ? "Product"
          : exhibitor
            ? "Exhibitor"
            : "Interviews";
        const bounds = await painter.current.draw(canvas, {
          editing,
          width: 960,
          height: 540,
          orientation: "horizontal",
          rawMode,
          mode: product ? "Exhibitor" : rawMode,
          backgroundUrl: "/background_variants/background_" + d.bg + ".jpg",
          logoUrl: "/assets/" + logo + ".png",
          headshotUrl: product ? undefined : image,
          productUrl: product ? image : undefined,
          headshotScale: d.z / 100,
          productScale: d.z / 100,
          headshotFlipped: d.flip,
          brightness: 1,
          offsetX: d.x,
          offsetY: d.y,
          headline: d.title
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)
            .join(" // "),
          subtitle: d.sub,
          guestName: d.name,
          jobTitle: d.role,
          company: d.company,
          drawText: true,
        });
        if (active) {
          if (edit) {
            if (bounds) setLayout(bounds);
            preview.current = editing ? null : { draft: d, canvas };
          }
          fail(false);
        }
      } catch (err) {
        console.error(err);
        if (active) fail(true);
      }
    });
    return () => {
      active = false;
      painter.current.cancel();
      cancelAnimationFrame(frame);
    };
  }, [d, editing]);
  function dragStart(e) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      a: e.clientX,
      b: e.clientY,
      x: d.x,
      y: d.y,
      rect: e.currentTarget.parentElement.getBoundingClientRect(),
    };
  }
  function dragTo(e) {
    const p = drag.current;
    if (!p || Math.hypot(e.clientX - p.a, e.clientY - p.b) < 3) return;
    edit(
      {
        x: Math.round(p.x - ((e.clientX - p.a) * 960) / p.rect.width),
        y: product
          ? 0
          : Math.round(p.y - ((e.clientY - p.b) * 540) / p.rect.height),
      },
      true,
    );
  }
  const regions =
    editing && !layout[editing] ? { ...layout, [editing]: direct.box } : layout;
  return (
    <div className="art generator">
      <canvas ref={ref} aria-label={client.company + " thumbnail"} />
      {edit &&
        Object.entries(regions).map(([part, box]) => {
          const active = editing === part;
          const fixed =
            part === "logo" ||
            (!advanced && ["name", "role", "company"].includes(part)) ||
            ((product || exhibitor) && part === "sub");
          const photo = part === "portrait";
          const multi = part === "title" || part === "sub";
          const Input = multi ? "textarea" : "input";
          const { left, top, font, lines } = box;
          const width =
            active && multi
              ? Math.max(box.width, part === "title" ? 510 : 530)
              : active
                ? Math.min(957 - left, box.width + 5)
                : box.width;
          const height =
            active && multi
              ? Math.max(box.height, box.font * 1.12)
              : box.height;
          const line =
            lines > 1 ? (box.height - font) / (lines - 1) : font * 1.06;
          const type =
            part === "title"
              ? "Axiforma Black"
              : part === "sub"
                ? "Axiforma Medium"
                : "Helvetica LT Std";
          return (
            <div
              key={part}
              data-part={part}
              className={
                "target" + (active ? " editing" : "") + (fixed ? " fixed" : "")
              }
              aria-label={labels[part]}
              title={fixed ? labels[part] : undefined}
              tabIndex={fixed || active ? -1 : 0}
              style={{
                left: left / 9.6 + "%",
                top: top / 5.4 + "%",
                width: width / 9.6 + "%",
                height: height / 5.4 + "%",
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !active && !photo) {
                  e.preventDefault();
                  start(part, box);
                }
              }}
              onDoubleClick={() => {
                if (!active && !fixed && !photo) start(part, box);
              }}
              onPointerDown={photo ? dragStart : undefined}
              onPointerMove={photo ? dragTo : undefined}
              onLostPointerCapture={() => (drag.current = null)}
            >
              {photo && (
                <div
                  className="portraitBar"
                  role="group"
                  aria-label="Image controls"
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                >
                  {!product && (
                    <button
                      title="Flip portrait"
                      aria-label="Flip portrait"
                      aria-pressed={d.flip}
                      onClick={() => edit({ flip: !d.flip })}
                    >
                      <FlipHorizontal2 />
                    </button>
                  )}
                  <input
                    type="range"
                    aria-label="Image size"
                    min={product ? 100 : 25}
                    max={product ? 150 : 175}
                    value={d.z}
                    onChange={(e) => edit({ z: +e.target.value }, true)}
                  />
                  <output>{d.z}%</output>
                  <button
                    title="Reset image"
                    aria-label="Reset image"
                    onClick={() => edit({ x: 0, y: 0, z: 100, flip: false })}
                  >
                    <RotateCcw />
                  </button>
                </div>
              )}
              {active && (
                <Input
                  autoFocus
                  className="inlineText"
                  aria-label={"Edit " + labels[part]}
                  maxLength={part === "title" ? 60 : part === "sub" ? 70 : 120}
                  style={{
                    fontFamily: type,
                    fontSize: font / 9.6 + "cqw",
                    lineHeight: line / 9.6 + "cqw",
                    fontWeight:
                      part === "title" ? 800 : part === "sub" ? 600 : 400,
                  }}
                  value={d[part]}
                  onFocus={(e) => e.target.select()}
                  onBlur={() => finish()}
                  onChange={(e) => edit({ [part]: e.target.value }, true)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (
                      e.key === "Escape" ||
                      (e.key === "Enter" && !(part === "title" && e.shiftKey))
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      finish(e.key === "Escape");
                    }
                  }}
                />
              )}
            </div>
          );
        })}
      {error && <p>Could not load the thumbnail renderer.</p>}
    </div>
  );
}
