import React from "react";
import "./concept.css";

// Fit the same title lines in the editor and the small delivery preview.
const measure = document.createElement("canvas").getContext("2d");
measure.font = '100px Impact, "Arial Black", sans-serif';
function layout(title) {
  const words = title.toUpperCase().trim().split(/\s+/);
  const width = (s) => measure.measureText(s).width;
  let best,
    score = Infinity;
  for (let i = 1; i <= words.length; i++) {
    for (let j = i; j <= words.length; j++) {
      const lines = [words.slice(0, i), words.slice(i, j), words.slice(j)]
        .filter((w) => w.length)
        .map((w) => w.join(" "));
      const widths = lines.map(width),
        max = Math.max(...widths, 1);
      const size = Math.min(118, 260 / lines.length, 53500 / max);
      const cost =
        -size +
        (12 * (max - Math.min(...widths))) / max +
        (lines.length === 3 ? 5 : 0);
      if (cost < score) {
        score = cost;
        best = { lines, size };
      }
    }
  }
  return best;
}
export function Title({ d }) {
  const { lines, size } = layout(d.title);
  return (
    <div className="conceptTitle">
      <div style={{ fontSize: size / 10 + "cqw" }}>
        {lines.map((line, i) => (
          <div key={i}>{line}</div>
        ))}
      </div>
      {d.sub && (
        <span style={{ fontSize: Math.min(2.32, 92 / d.sub.length) + "cqw" }}>
          {d.sub}
        </span>
      )}
    </div>
  );
}
