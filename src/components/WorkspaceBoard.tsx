import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Check } from "lucide-react";
import type { ClientInfo, ClientScanProgress, PublishProgress } from "../App";
import { projectTitle, type Project } from "./ProjectSwitcher";
import { companyLabel } from "./clientIdentity";
import { parseClientLabel } from "./ClientLabel";
import { approvalCandidate } from "./approvalCandidate";
import { usePublishApproval } from "./usePublishApproval";
import { approvalCopyProgress, approvalWaitReason } from "./approvalCopyProgress";

type Props = {
  active: boolean;
  query: string;
  workspace: string;
  projects: Project[];
  manual: Record<string, boolean>;
  published: (client: ClientInfo) => boolean;
  publishing: string | null;
  progress: PublishProgress | null;
  pool: Parameters<typeof approvalWaitReason>[2];
  review: (client: ClientInfo, copy: ClientInfo["export_status"]["approval_versions"][number]) => {
    latestFrameIoBusy: boolean; latestFrameIoState?: string | null; approvalProgressPercent: number;
  };
  onClientMenu?: (event: MouseEvent, client: ClientInfo, label: string) => void;
  visit: (project: Project, client: ClientInfo) => void;
};
type Snapshot = { scanId: number; clients: ClientInfo[] };
type Row = { project: Project; client: ClientInfo; label: string; version: number | null; percent: number | null; detail: string };
const columns = [
  ["Editing", ["Exporting", "In edit"]],
  ["Review", ["Needs attention", "Send for review", "Waiting for worker", "In progress", "With client"]],
  ["Delivery", ["Ready to publish", "Publishing"]],
] as const;
const BOARD_REFRESH_INTERVAL = 60_000;
const BOARD_REOPEN_CACHE_AGE = 15_000;
const BOARD_BATCH_INTERVAL = 120;
// Separate IDs keep these read-only scans out of the selected project's state.
let nextBoardScan = Date.now();

async function scanBoardProject(projectRoot: string, showBatch?: (snapshot: Snapshot) => void): Promise<Snapshot> {
  const scanId = ++nextBoardScan;
  const pending = new Map<string, ClientInfo[]>();
  const clients: ClientInfo[] = [];
  let batchTimer: number | undefined;
  let completionTimer: number | undefined;
  let complete = () => {};
  const receivedCompletion = new Promise<void>(resolve => { complete = resolve; });
  const release = await listen<ClientScanProgress>("clients-scan-progress", ({payload}) => {
    if (payload.scan_id !== scanId || payload.project_root !== projectRoot) return;
    if (payload.phase === "clients") {
      for (const client of payload.clients) {
        if (client.status === "Not a client") continue;
        const sameName = pending.get(client.name) ?? [];
        sameName.push(client);
        pending.set(client.name, sameName);
      }
    } else if (payload.phase === "exports") {
      for (const update of payload.export_updates) {
        const client = pending.get(update.name)?.shift();
        if (client) clients.push({...client, export_status: update.export_status});
      }
      if (showBatch && batchTimer === undefined) {
        batchTimer = window.setTimeout(() => {
          batchTimer = undefined;
          showBatch({scanId, clients: [...clients]});
        }, BOARD_BATCH_INTERVAL);
      }
    } else if (payload.phase === "complete") complete();
  });
  try {
    await invoke("scan_project_root", {projectRoot, scanId, replaceExisting: false, clientNames: null});
    await Promise.race([receivedCompletion, new Promise<never>((_, reject) => {
      completionTimer = window.setTimeout(() => reject(Error("Missing scan completion")), 5000);
    })]);
    return {scanId, clients};
  } finally {
    clearTimeout(batchTimer);
    clearTimeout(completionTimer);
    release();
  }
}

function useBoardScan(projects: Project[], enabled: boolean) {
  // Project discovery may return a new array for the same set of roots.
  const roots = JSON.stringify(projects.map(({name,path}) => ({name,path})));
  const [snapshots, setSnapshots] = useState<Record<string, Snapshot>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [settledRoots, setSettledRoots] = useState<string>();
  const lastCompleted = useRef(new Map<string, number>());
  const running = useRef(Promise.resolve());
  useEffect(() => {
    if (!enabled) return;
    const targets: Pick<Project, "name" | "path">[] = JSON.parse(roots);
    let stopped = false;
    let timer: number;
    function save(path: string, snapshot: Snapshot) {
      setSnapshots(previous => ({...previous, [path]: snapshot}));
    }
    async function run() {
      const failures: string[] = [];
      for (const {name, path} of targets) {
        if (stopped) return;
        const lastScan = lastCompleted.current.get(path);
        if (lastScan !== undefined && Date.now() - lastScan < BOARD_REOPEN_CACHE_AGE) continue;
        try {
          // Keep complete results visible during refresh. On first load, reveal rows
          // once their export status is known so they enter the correct column.
          const snapshot = await scanBoardProject(path, lastScan === undefined ? batch => save(path, batch) : undefined);
          lastCompleted.current.set(path, Date.now());
          save(path, snapshot);
        } catch {
          failures.push(projectTitle(name));
        }
      }
      if (stopped) return;
      setErrors(failures);
      setSettledRoots(roots);
      timer = window.setTimeout(schedule, BOARD_REFRESH_INTERVAL);
    }
    function schedule() {
      // A native project scan already in progress can finish after closing the Board.
      running.current = running.current.then(run);
    }
    timer = window.setTimeout(schedule, 0);
    return () => { stopped = true; clearTimeout(timer); };
  }, [enabled, roots]);
  return { snapshots, errors, loaded: settledRoots === roots };
}

// Reuse the same per-cut approval check and serialized helper queue as Clients.
function Decision({client, report}: {client: ClientInfo; report:(key:string,value:string)=>void}) {
  const pair = approvalCandidate(client.path, client.export_status);
  const result = usePublishApproval(client.path, pair, false, false);
  const key = pair?.key;
  const value = result.error ? "error" : result.approved ? "approved" : result.canApprove ? "review" : "";
  useEffect(() => { if (key && value) report(key, value); }, [key,value,report]);
  return null;
}

export function WorkspaceBoard({active, query, workspace, projects, manual, published, publishing, progress, pool, review, onClientMenu, visit}: Props) {
  const {snapshots, errors, loaded} = useBoardScan(projects, active);
  const [decisions, setDecisions] = useState<Record<string,string>>({});
  const report = useCallback((key:string, value:string) => {
    setDecisions(prev => prev[key] === value ? prev : {...prev,[key]:value});
  }, []);
  const term = query.trim().toLowerCase();
  const groups = new Map<string,Row[]>();
  const checks = [];
  for (const project of projects) {
    for (const client of snapshots[project.path]?.clients ?? []) {
      const path = client.path;
      const status = client.export_status;
      const pair = approvalCandidate(path,status);
      const done = manual[path] || (!status.publish_failed && published(client));
      if (pair && !done) checks.push(<Decision key={snapshots[project.path].scanId + pair.key} client={client} report={report}/>);
      if (!active) continue;
      const name = companyLabel(client.identity) || parseClientLabel(client.name).name;
      const label = client.video_number && client.video_number > 1 ? name + " #" + client.video_number : name;
      if (term && ![label, client.name, projectTitle(project.name), client.season].join(" ").toLowerCase().includes(term)) continue;
      const version = status.approval_progress_version ?? status.latest_version ?? status.final_version;
      let percent = approvalCopyProgress(workspace,path,pool);
      let group = "In edit";
      let detail = "";
      if (publishing === path) {
        group = "Publishing";
        percent = progress?.client_path === path && progress.total ? Math.floor(100 * progress.completed / progress.total) : null;
      } else if (manual[path]) {
        group = "Published";
        detail = "Marked as published";
        percent = null;
      } else if (status.approval_in_progress || percent !== null) {
        const waiting = status.approval_progress_phase === "Waiting for approval" && percent === null;
        const reason = waiting ? approvalWaitReason(workspace,path,pool) : null;
        group = status.approval_progress_phase === "Clean export in progress" ? "Exporting"
          : reason === "Needs attention" ? "Needs attention" : reason ? "Waiting for worker" : "In progress";
        detail = reason ?? status.approval_progress_phase ?? "";
      } else if (status.issue || status.publish_failed) {
        group = "Needs attention";
        detail = status.issue || "Publish failed";
      } else if (done) group = "Published";
      else if (pair) {
        const decision = decisions[pair.key];
        const upload = review(client, pair.copy);
        group = upload.latestFrameIoBusy ? "In progress" : decision === "approved" ? "Ready to publish"
          : decision === "error" ? "Needs attention"
          : upload.latestFrameIoState === "ready" ? "With client"
          : decision ? "Send for review" : "In progress";
        if (upload.latestFrameIoBusy) {
          percent = upload.approvalProgressPercent;
          detail = "Uploading";
        } else if (!decision) detail = "Checking approval";
      } else if (status.approval_versions.length) group = "Needs attention";
      const target = groups.get(group) ?? [];
      target.push({project,client,label,version,percent,detail:detail || group});
      groups.set(group,target);
    }
  }
  function section(group: string) {
    const rows = groups.get(group);
    if (!rows?.length) return null;
    const archive = group === "Published";
    const Heading = archive ? "h3" : "h4";
    return <div key={group} className={archive ? "wb-archive" : "wb-group"} data-group={group}>
      <Heading className="wb-group-heading">
        {archive && <Check size={15} aria-hidden="true"/>}{group}<small>{rows.length}</small>
      </Heading>
      <div className="wb-items">{rows.map(({project,client,label,version,percent,detail}) =>
        <button key={client.path} className="wb-entry" onClick={() => visit(project,client)}
          onContextMenu={onClientMenu && group !== "Publishing" && (!archive || manual[client.path])
            ? event => onClientMenu(event, client, [label, projectTitle(project.name)].join(" / "))
            : undefined}
          title={[label,projectTitle(project.name),client.season,detail,percent===null ? "" : percent+"%"].filter(Boolean).join("\n")}>
          <span><strong>{label}</strong><small>{projectTitle(project.name)}{client.season && " / " + client.season}</small></span>
          {["In progress","Exporting","Publishing"].includes(group)
            ? <span className="ps-meter" data-moving={percent===null}><i style={{width:(percent??32)+"%"}}/></span>
            : version !== null && <small>V{version}</small>}
        </button>)}</div>
    </div>;
  }
  return <>
    {checks}
    {active && <div className="wb">
      {errors.length > 0 && <div role="alert">Could not refresh {errors.join(", ")}. Previous results may be stale.</div>}
      {!groups.size && (loaded
        ? <div className="wb-empty">{term ? "No matching clients or projects" : "No clients"}</div>
        : <div className="wb-empty" role="status">Loading board&hellip;</div>)}
      {[...groups.keys()].some(group => group !== "Published") && <div className="wb-columns">
        {columns.map(([name, sections]) => {
          const total = sections.reduce((sum, group) => sum + (groups.get(group)?.length ?? 0), 0);
          if (!total) return null;
          return <section key={name}><h3>{name}<small>{total}</small></h3>
            {sections.map(section)}
          </section>;
        })}
      </div>}
      {section("Published")}
    </div>}
  </>;
}
