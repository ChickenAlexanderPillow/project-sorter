import { useEffect, useState, type ComponentProps } from "react";
import { InlineVideoPlayer } from "./InlineVideoPlayer";
import { previewPreparation } from "./previewPreparation";

/** Resolve a player URL after the backend grants access to this file. */
export function usePlaybackSrc(path: string | null | undefined) {
  const [src, setSrc] = useState(() => (path && previewPreparation.isPrepared(path) ? previewPreparation.playbackSrc(path) : ""));
  useEffect(() => {
    if (!path) {
      setSrc("");
      return;
    }
    let active = true;
    if (previewPreparation.isPrepared(path)) setSrc(previewPreparation.playbackSrc(path));
    void previewPreparation
      .prepare(path)
      .then((url) => {
        if (active) setSrc(url);
      })
      .catch(() => {
        if (active) setSrc("");
      });
    return () => {
      active = false;
    };
  }, [path]);
  return src;
}

export function PlaybackVideoPlayer({ path, ...props }: { path: string } & Omit<ComponentProps<typeof InlineVideoPlayer>, "src">) {
  const src = usePlaybackSrc(path);
  if (!src) return <div className="ig-preview-placeholder" />;
  return <InlineVideoPlayer {...props} src={src} />;
}
