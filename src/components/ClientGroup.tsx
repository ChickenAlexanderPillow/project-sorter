import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { ChevronRight, LoaderCircle, Pin, TriangleAlert } from "lucide-react";
import type { ClientInfo } from "../App";

import { ActivityTime, ClientProgress, ClientSteps } from "./ClientStatus";
import { parseClientLabel, videoLabel } from "./ClientLabel";
import { compactTypeName } from "./clientTypes";

type VideoStatus =
  | { loading: true }
  | ComponentProps<typeof ClientProgress>
  | (ComponentProps<typeof ClientSteps> & { warning: string });
export type ReportStatus = (path: string, status: VideoStatus) => void;

function VideoIndicator({ guest, status }: { guest: string; status?: VideoStatus }) {
  if (!status || "loading" in status) return <span className="ps-mini" role="img" aria-label={guest + " · Loading"} data-pepper-tooltip={guest + " · Loading"}><LoaderCircle className="spin"/></span>;
  if ("kind" in status) return <ClientProgress {...status} guest={guest}/>;
  if (status.warning) {
    const label = guest + " · " + status.warning;
    return <span className="ps-mini mini-warning" role="img" aria-label={label} data-pepper-tooltip={label}><TriangleAlert size={15}/></span>;
  }
  return <ClientSteps {...status} guest={guest}/>;
}

type Props = {
  company: string;
  allPublished: boolean;
  videos: ClientInfo[];
  typeNames: Record<string, string>;
  workspaceOpen: boolean;
  activeTransfer: boolean;
  onCollapse: () => void;
  children: (report: ReportStatus) => ReactNode;
};

export function ClientGroup({ company, allPublished, videos, typeNames, workspaceOpen, activeTransfer, onCollapse, children }: Props) {
  const [open, setOpen] = useState(false);
  const [states, setStates] = useState<Record<string, VideoStatus>>({});
  const report = useCallback<ReportStatus>((path, status) => {
    setStates(previous => previous[path] === status ? previous : { ...previous, [path]: status });
  }, []);
  // Keep the guests visible when a workspace opened from Board closes.
  useEffect(() => { if (workspaceOpen) setOpen(true); }, [workspaceOpen]);
  const expanded = open || workspaceOpen || activeTransfer;
  const preview = videos.slice(0, 5);
  const latest = videos.reduce<ClientInfo["activity"]>((best, video) =>
    (video.activity?.at ?? 0) > (best?.at ?? 0) ? video.activity : best, undefined);
  const types = [...new Set(videos.map(video => {
    const type = video.client_type?.trim() || parseClientLabel(video.name).type;
    return type ? compactTypeName(type, typeNames) : "";
  }).filter(Boolean))].join(" · ");
  return <section className="client-group" aria-label={company}>
    <button type="button" className="client-group-toggle" data-published={allPublished} aria-expanded={expanded}
      disabled={activeTransfer} onClick={() => {
        if (workspaceOpen) onCollapse();
        setOpen(!expanded);
      }}>
      <span className="group-heading">
        <span className="group-name"><ChevronRight size={14}/><strong>{company}</strong>
          <small>{videos.length}</small>
          {videos.some(video => video.pinned) && <Pin size={12} aria-label="Pinned"/>}
        </span>
        <span className="group-types" title={types}>{types}</span>
      </span>
      <span className="group-status">
        {latest && <ActivityTime activity={latest}/>}
        {preview.map((video, index) => (
          <VideoIndicator key={video.path} status={states[video.path]}
            guest={videoLabel(video.identity, video.displayNumber || index + 1)}/>
        ))}
        {videos.length > preview.length && <span className="group-more">+{videos.length - preview.length}</span>}
      </span>
    </button>
    {/* Preserve per-video approval checks and workspace state while collapsed. */}
    <div className="group-videos" hidden={!expanded}>{children(report)}</div>
  </section>;
}
