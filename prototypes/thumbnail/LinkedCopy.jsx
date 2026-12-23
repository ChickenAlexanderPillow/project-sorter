import React, { useRef } from "react";
import { templateEdit } from "./description";
export function LinkedCopy({ view, fields, edit, locked, notify }) {
  const mirror = useRef();
  return (
    <>
      <div className="linkedCopy">
        <div ref={mirror} aria-hidden="true">
          {view.parts.map((part, i) =>
            part.key ? <mark key={i}>{part.text}</mark> : part.text,
          )}
        </div>
        <textarea
          rows={9}
          disabled={locked}
          aria-label="Description"
          value={view.text}
          ref={(el) => {
            fields.current.body = el;
          }}
          onScroll={(e) => {
            mirror.current.scrollTop = e.target.scrollTop;
          }}
          onChange={(e) => {
            const next = templateEdit(view, e.target.value);
            if (next === null) {
              notify("Linked details are edited in Artwork");
              return;
            }
            edit({ body: next }, true);
          }}
        />
      </div>
      <small className="linkNote">
        Highlighted details follow the source fields.
      </small>
    </>
  );
}
