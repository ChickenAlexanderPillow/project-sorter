import type { ReactNode } from "react";
import { ArrowUpRight, Check, Clapperboard, CloudUpload, Film, HardDriveUpload, Link, Pause, Scissors, Send } from "lucide-react";

export function ExportStatusTooltip({ id, details, label, children }: {
  id: string; details: string[]; label?: string; children: ReactNode;
}) {
  return <span role={label ? "img" : undefined} aria-label={label} className="export-status-tooltip-anchor"
    data-pepper-tooltip={details.join("\n")} data-tooltip-id={id}>{children}</span>;
}

type Stage = "Editing" | "Approval" | "Delivery" | "Published";

function Signal({ text, children, tone = "", guest }: { text: string; children: ReactNode; tone?: string; guest?: string }) {
  if (guest) {
    const label = guest + " · " + text;
    return <span className={"ps-mini " + tone} role="img" aria-label={label} data-pepper-tooltip={label}>
      <span className="ps-rest" aria-hidden="true">{children}</span>
    </span>;
  }
  return <span className={"ps-signal " + tone} tabIndex={0} role="img" aria-label={text}>
    <span className="ps-rest" aria-hidden="true">{children}</span>
    <span className="ps-explain" aria-hidden="true">{text}</span>
  </span>;
}

export function ClientSteps({ stage, shared, version, manuallyPublished, guest }: {
  guest?: string;
  stage: Stage; shared: boolean; version: number | null; manuallyPublished?: boolean;
}) {
  if (stage === "Published") {
    const text = manuallyPublished ? "Published manually" : version == null ? "Published" : "Published V" + version;
    return <Signal guest={guest} text={text} tone="done">
      <Check size={16} strokeWidth={1.85}/>
    </Signal>;
  }
  const step = stage === "Editing" ? 1 : stage === "Approval" ? 2 : 3;
  const Icon = step === 1 ? Scissors : step === 3 ? ArrowUpRight : shared ? Link : Send;
  const cut = version == null ? "" : " V" + version;
  const text = step === 1 ? "Editing" : step === 3 ? "Publish" + cut
    : shared ? (cut.trim() + " with client").trim() : "Send" + cut + " for review";
  return <Signal guest={guest} text={text} tone={step === 3 || (step === 2 && !shared) ? "ready" : ""}>
    <Icon size={16} strokeWidth={1.85}/>
    {!guest && <span className="ps-segments">{[1,2,3].map(i => <i key={i} data-lit={step >= i}/>)}</span>}
  </Signal>;
}

export function ClientProgress({ kind, version, percent, paused, guest }: {
  guest?: string;
  kind: "Publishing" | "Uploading" | "Exporting" | "Rendering";
  version: number | null; percent: number | null; paused?: string | null;
}) {
  const Icon = paused ? Pause : kind === "Publishing" ? HardDriveUpload : kind === "Uploading" ? CloudUpload
    : kind === "Exporting" ? Film : Clapperboard;
  const text = (paused || kind) + (version == null ? "" : " V" + version)
    + (percent == null || paused ? "" : " · " + percent + "%");
  return <Signal guest={guest} text={text} tone={paused ? "paused" : ""}>
    <Icon size={16} strokeWidth={1.85}/>
    {!guest && <span className="ps-meter" data-moving={percent == null && !paused}>
      <i style={{width: (paused ? 0 : percent ?? 32) + "%"}}/>
    </span>}
  </Signal>;
}
