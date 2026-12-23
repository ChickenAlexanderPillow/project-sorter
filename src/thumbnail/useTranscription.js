import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

// A quick client switch can remount the editor before a paid request finishes.
const pending = new Map();
function transcribe(key, clientPath, request, transport) {
  if (!pending.has(key)) {
    const operation = Promise.resolve()
      .then(() =>
        transport
          ? transport(request)
          : invoke("thumbnail_editor", { clientPath, request }),
      )
      .then(({ segments }) => {
        if (!segments?.length) throw Error("No speech detected.");
        return segments;
      })
      .finally(() => pending.delete(key));
    pending.set(key, operation);
  }
  return pending.get(key);
}

export function useTranscription({
  clientPath,
  active,
  draft,
  enabled,
  dirty,
  edit,
  session,
  advanced,
  clean,
  transport,
}) {
  const [result, setResult] = useState();
  const attempted = useRef();
  const key = draft && JSON.stringify([clientPath, draft.id]);
  const vacant =
    draft && !draft.segments.length && !draft.transcriptText?.trim();
  const current = result?.key === key ? result : null;
  function request(saved, refresh = false) {
    return transcribe(key, clientPath, {
      action: "transcribe",
      advanced,
      session,
      id: saved.id,
      rev: saved.rev,
      mode: saved.type,
      clean,
      ...(refresh ? { refresh: true } : {}),
    }, transport);
  }
  async function retry(saved) {
    attempted.current = key;
    setResult(null);
    try {
      return await request(saved, true);
    } catch (e) {
      if (attempted.current === key) setResult({ key, error: String(e) });
      return null;
    }
  }

  useEffect(() => {
    if (!enabled || !vacant || dirty.current) return;
    if (current?.segments) {
      edit({ segments: current.segments, transcriptText: "" });
      setResult(null);
    } else if (active && attempted.current !== key) {
      attempted.current = key;
      setResult({ key, working: true });
      request(draft).then(
        (segments) => {
          if (attempted.current === key) setResult({ key, segments });
        },
        (e) => {
          if (attempted.current === key) setResult({ key, error: String(e) });
        },
      );
    }
  });

  return {
    transcribing: !!(vacant && (current?.working || current?.segments)),
    speechError: current?.error,
    retry: enabled ? retry : undefined,
  };
}
