export function chapterErrors({ chapters, duration }) {
  return chapters.map((c, i) => {
    if (!Number.isFinite(c.time) || c.time < 0 || c.time >= duration)
      return "Choose a time within the video.";
    // Published timestamps have whole-second precision.
    if (i && Math.floor(c.time) <= Math.floor(chapters[i - 1].time))
      return "Choose a later timestamp than the previous chapter.";
    return c.label.trim() ? "" : "Add a chapter title.";
  });
}

// Save a transcript anchor for the next cut without changing editorial wording.
export function chapterTime(segments, time) {
  const passage = segments.findLast((s) => s.time <= time)?.text;
  return { time, passage, unresolved: false };
}
