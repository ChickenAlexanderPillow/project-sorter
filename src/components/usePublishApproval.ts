import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { approvalCandidate } from "./approvalCandidate";
import { recordApproval } from "./approvalTimes";

type Decision = { key: string; native: boolean; approved: boolean; token?: string };
type Candidate = ReturnType<typeof approvalCandidate>;

// Native approvalStatus launches a media helper. Serialize background checks
// so a long production list cannot start one process per client at once.
let backgroundChecks = Promise.resolve();

// The workspace unmounts on collapse. Keep the decision with its client row.
export function usePublishApproval(
  clientPath: string,
  candidate: Candidate,
  expanded: boolean,
  published: boolean,
  eligible = /_(HUDDLE|EXHIBITOR|PRODUCT)$/i.test(clientPath),
) {
  const [decision, setDecision] = useState<Decision>();
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState("");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const key = candidate?.key;
  const version = candidate?.clean.version;
  const localKey = "pepper.delivery.approved." + clientPath.toLowerCase();
  const check = eligible && (expanded || (!!key && !published));

  useEffect(() => {
    if (!eligible) {
      setDecision(undefined);
      setEnabled(false);
      return;
    }
    if (!check) return;
    let active = true;
    setError("");
    // Recheck on opening a row, including after a failed background read.
    // Keep a confirmed decision for this exact pair while refreshing.
    setDecision(previous => previous?.key === key && previous?.approved ? previous : undefined);
    async function load() {
      const native =
        eligible &&
        (await invoke<boolean>("thumbnail_editor", { clientPath, request: { action: "enabled" } }));
      if (!active) return;
      setEnabled(native);
      if (!key) return;
      if (!native) {
        const approved = localStorage.getItem(localKey) === key;
        recordApproval(key, approved ? Number(localStorage.getItem(localKey + ".at")) : 0);
        setDecision({ key, native, approved });
        return;
      }
      const readStatus = async () => {
        if (!active) return;
        const status = await invoke<{ approved: boolean; approvedAt?: string; token: string; version: number }>(
          "thumbnail_editor",
          { clientPath, request: { action: "approvalStatus" } },
        );
        if (!active) return;
        if (status.version !== version) throw Error("Waiting for the latest clean export.");
        if (!status.approved || status.approvedAt) recordApproval(key, Date.parse(status.approvedAt || ""));
        setDecision({ key, native, approved: status.approved, token: status.token });
      };
      if (expanded) return readStatus();
      const pending = backgroundChecks.then(readStatus);
      backgroundChecks = pending.catch(() => {});
      return pending;
    }
    void load().catch((e) => {
      if (active) { setDecision(undefined); setError(String(e)); }
    });
    return () => {
      active = false;
    };
  }, [clientPath, eligible, check, expanded, key, version, localKey]);

  const current = key && decision?.key === key ? decision : undefined;
  async function approve() {
    if (!current || approving || current.approved) return false;
    setApproving(true);
    setError("");
    try {
      if (current.native)
        await invoke("thumbnail_editor", {
          clientPath,
          request: { action: "approve", token: current.token, version },
        });
      else localStorage.setItem(localKey, current.key);
      const at = Date.now();
      recordApproval(current.key, at);
      if (!current.native) {
        try { localStorage.setItem(localKey + ".at", String(at)); } catch { /* Optional display metadata. */ }
      }
      setDecision((previous) => (previous === current ? { ...current, approved: true } : previous));
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    } finally {
      setApproving(false);
    }
  }
  return {
    native: enabled,
    approved: eligible ? !!current?.approved : true,
    ready: !!key,
    canApprove: eligible && !!current,
    approving,
    approve,
    error,
    versionKey: key,
    eligible,
  };
}
