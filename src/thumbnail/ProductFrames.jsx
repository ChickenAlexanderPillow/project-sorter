import React, { useEffect, useState } from "react";

export function ProductFrames({ url, locked, selected, choose, load }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    setResult(null);
    if (url) load().then(
      frames => { if (active) setResult({ frames }); },
      error => { if (active) setResult({ error: String(error) }); },
    );
    return () => { active = false; };
  }, [url]);
  if (!url) return null;
  return (
    <div className="nt-product-frames">
      <b>Choose a video frame</b>
      {!result ? <small>Extracting frames…</small> : result.error ?
        <small>{result.error}</small> : !result.frames.length ?
        <small>No sample frames. Use the video player to capture a frame.</small> :
        <div className="nt-frame-grid">
          {result.frames.map(({ timestamp, image }) => (
            <button key={timestamp} disabled={locked}
              aria-pressed={timestamp === selected}
              onClick={() => choose(image, timestamp)}>
              <img src={image} alt="" />
              <span>{Math.floor(timestamp / 60)}:{String(Math.floor(timestamp % 60)).padStart(2, "0")}</span>
            </button>
          ))}
        </div>
      }
    </div>
  );
}

export async function sampleVideo(url) {
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.preload = "auto";
  const wait = (event, start) => new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener("error", fail);
    };
    const ready = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error("Could not extract video frames")); };
    video.addEventListener(event, ready, { once: true });
    video.addEventListener("error", fail, { once: true });
    timer = setTimeout(fail, 20000);
    start();
  });
  try {
    await wait("loadeddata", () => { video.src = url; });
    const start = Math.min(10.5, video.duration / 5), end = video.duration - start;
    const count = Math.min(12, Math.max(3, Math.floor((end - start) / 10) + 1));
    if (end < start) return [];
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(1280, video.videoWidth);
    canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
    const frames = [];
    for (let i = 0; i < count; i++) {
      const timestamp = start + (end - start) * i / (count - 1);
      await wait("seeked", () => { video.currentTime = timestamp; });
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push({ timestamp, image: canvas.toDataURL("image/jpeg", 0.9) });
    }
    return frames;
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}
