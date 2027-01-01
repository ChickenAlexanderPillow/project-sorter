import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDraftTimes } from "./draftTimes";
import { useEditTimes } from "./useEditTimes";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArrowUpRight, Check, ChevronDown, Clapperboard, CloudUpload, Film, HardDriveUpload, History, Link, LoaderCircle, Pause, Scissors, Send, TriangleAlert } from "lucide-react";
import type { ClientInfo, ClientScanProgress, PublishProgress } from "../App";
import { projectTitle, type Project } from "./projectTitle";
import { companyLabel } from "./clientIdentity";
import { compactTypeName } from "./clientTypes";
import { parseClientLabel, videoLabel, withVideoNumbers } from "./ClientLabel";
import { PublishMotion } from "./PublishMotion";
import { ActivityTime } from "./ClientStatus";
import { compareActivity, latestActivity, manualPublication, oldestFirst, type Activity, type BoardOrder } from "./activity";
import { useApprovalTimes } from "./approvalTimes";
import { approvalCandidate } from "./approvalCandidate";
import { usePublishApproval } from "./usePublishApproval";
import { approvalCopyProgress, approvalWaitReason } from "./approvalCopyProgress";
import { approvalsEnabled } from "./workspaceRecipes";
import { localApprovalBoardDetail, localApprovalBoardGroup } from "../localApproval";
import { findProjectProfile, findWorkspaceProject } from "./projectProfileMatch";
import type { WorkspaceConfig } from "./workspaceTypes";

type Props = {
  order?: BoardOrder;
  active: boolean;
  opening?: string;
  typeNames: Record<string, string>;
  workspaceConfig?: WorkspaceConfig | null;
  currentRoot: string;
  currentClients?: ClientInfo[];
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
  frameIoEnabled?: boolean;
  localApproval?: boolean;
  onClientMenu?: (event: MouseEvent, client: ClientInfo, label: string) => void;
  visit: (project: Project, client: ClientInfo) => void;
};
type Snapshot = { scanId: number; clients: ClientInfo[] };
type Row = { project: Project; client: ClientInfo; label: string; metadata: string; version: number | null; percent: number | null; detail: string; activity?: Activity; sortTime?: Activity };
const columns = [
  ["Editing", ["Editing", "Exporting"]],
  ["Approval", ["Needs attention", "Send for review", "Waiting for worker", "Rendering", "Uploading", "Checking approval", "Local review", "With client"]],
  ["Delivery", ["Ready to publish", "Publishing"]],
] as const;
const groupIcons: Record<string, typeof Film | undefined> = {
  Exporting: Film, "Needs attention": TriangleAlert, "Waiting for worker": Pause,
  Rendering: Clapperboard, Uploading: CloudUpload, "Checking approval": LoaderCircle, "Local review": Send,
  "With client": Link, Publishing: HardDriveUpload,
};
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

function useBoardScan(projects: Project[], enabled: boolean, seededRoot: string) {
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
      const clients = withVideoNumbers(snapshot.clients);
      setSnapshots(previous => ({...previous, [path]: {...snapshot, clients}}));
    }
    async function run() {
      const failures: string[] = [];
      // Share the queue between two readers. Leave the already visible project until last.
      const queue = targets.slice().sort((a,b) => Number(a.path === seededRoot) - Number(b.path === seededRoot));
      const queueIterator = queue.values();
      async function readNext() {
        for (const {name, path} of queueIterator) {
          if (stopped) return;
          const lastScan = lastCompleted.current.get(path);
          if (lastScan !== undefined && Date.now() - lastScan < BOARD_REOPEN_CACHE_AGE) continue;
          try {
            // Keep complete results visible during refresh. On first load, reveal rows
            // once their export status is known so they enter the correct column.
            const snapshot = await scanBoardProject(path, lastScan === undefined && path !== seededRoot ? batch => save(path, batch) : undefined);
            lastCompleted.current.set(path, Date.now());
            save(path, snapshot);
          } catch {
            failures.push(projectTitle(name));
          }
        }
      }
      await Promise.all([readNext(), readNext()]);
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
  }, [enabled, roots, seededRoot]);
  return { snapshots, errors, loaded: settledRoots === roots };
}

// Reuse the same per-cut approval check and serialized helper queue as Clients.
function Decision({client, report, eligible}: {client: ClientInfo; report:(key:string,value:string)=>void; eligible: boolean}) {
  const pair = approvalCandidate(client.path, client.export_status);
  const result = usePublishApproval(client.path, pair, false, false, eligible);
  const key = pair?.key;
  const value = result.error ? "error" : result.approved ? "approved" : result.canApprove ? "review" : "";
  useEffect(() => { if (key && value) report(key, value); }, [key,value,report]);
  return null;
}

export function WorkspaceBoard({order = "priority", active, opening, typeNames, workspaceConfig = null, currentRoot, currentClients, query, workspace, projects, manual, published, publishing, progress, pool, review, frameIoEnabled = false, localApproval = false, onClientMenu, visit}: Props) {
  const approvalTimes = useApprovalTimes();
  const {snapshots, errors, loaded} = useBoardScan(projects, active, currentClients?.length ? currentRoot : "");
  const legacyRows = useMemo(() => import.meta.env.DEV && active
    ? Object.values(snapshots).flatMap(snapshot => snapshot.clients) : [], [active, snapshots]);
  const draftTime = useDraftTimes();
  const editTimes = useEditTimes(legacyRows);
  const [expanded, setExpanded] = useState(false);
  const searching = !!query.trim();
  useEffect(() => setExpanded(searching), [searching]);
  const [decisions, setDecisions] = useState<Record<string,string>>({});
  const report = useCallback((key:string, value:string) => {
    setDecisions(prev => prev[key] === value ? prev : {...prev,[key]:value});
  }, []);
  if (!active) return null;
  const term = query.trim().toLowerCase();
  const groups = new Map<string,Row[]>();
  const checks = [];
  for (const project of projects) {
    const snapshot = snapshots[project.path];
    const rows = snapshot?.clients ?? (project.path === currentRoot ? currentClients : undefined);
    for (const client of rows ?? []) {
      if (client.status === "Not a client" || client.exportStatusLoading) continue;
      const path = client.path;
      const status = client.export_status;
      const pair = approvalCandidate(path,status);
      const projectProfile = findProjectProfile(workspaceConfig, findWorkspaceProject(workspaceConfig, workspace, project.path));
      const approvalOn = approvalsEnabled(workspaceConfig, projectProfile, client.client_type, client.name);
      const done = manual[path] || (!status.publish_failed && published(client));
      if (approvalOn && pair && !done) checks.push(<Decision key={(snapshot?.scanId ?? 0) + pair.key} client={client} report={report} eligible={approvalOn}/>);
      const parsed = parseClientLabel(client.name);
      const type = client.client_type?.trim() || parsed.type;
      const name = companyLabel(client.identity) || parsed.name;
      const guest = videoLabel(client.identity, client.displayNumber);
      const label = [name, guest].filter(Boolean).join(" · ");
      const season = client.season?.replace(/^SEASON\s+(\d+)$/i, "S$1");
      const metadata = [projectTitle(project.name), season, type && compactTypeName(type, typeNames)].filter(Boolean).join(" · ");
      if (term) {
        const people = client.identity?.people.map(person => person.name + " " + person.title) ?? [];
        const fields = [label, metadata, client.name, client.season, videoLabel(null, client.displayNumber), ...people];
        if (!fields.join(" ").toLowerCase().includes(term)) continue;
      }
      const version = manual[path] ? null : done ? status.final_version
        : status.approval_progress_version ?? status.latest_version ?? status.final_version;
      let percent = approvalOn ? approvalCopyProgress(workspace,path,pool) : null;
      let group = "Editing";
      let detail = "";
      if (publishing === path) {
        group = "Publishing";
        percent = progress?.client_path === path && progress.total ? Math.floor(100 * progress.completed / progress.total) : null;
      } else if (manual[path]) {
        group = "Published";
        detail = "Published manually";
        percent = null;
      } else if (approvalOn && (status.approval_in_progress || percent !== null)) {
        const waiting = status.approval_progress_phase === "Waiting for approval" && percent === null;
        const reason = waiting ? approvalWaitReason(workspace,path,pool, localApproval) : null;
        group = status.approval_progress_phase === "Clean export in progress" ? "Exporting"
          : reason === "Needs attention" ? "Needs attention" : reason ? "Waiting for worker" : "Rendering";
        detail = reason ?? status.approval_progress_phase ?? "";
      } else if (status.issue || status.publish_failed) {
        group = approvalOn ? "Needs attention" : (status.latest_filename || pair ? "Ready to publish" : "Editing");
        detail = status.issue || "Publish failed";
      } else if (done) group = "Published";
      else if (!approvalOn && (status.latest_filename || pair || status.approval_in_progress)) {
        group = "Ready to publish";
      } else if (approvalOn && pair) {
        const decision = decisions[pair.key];
        const upload = review(client, pair.copy);
        group = frameIoEnabled && upload.latestFrameIoBusy ? "Uploading" : decision === "approved" ? "Ready to publish"
          : decision === "error" ? "Needs attention"
          : frameIoEnabled && upload.latestFrameIoState === "ready" ? "With client"
          : decision ? (frameIoEnabled ? "Send for review" : "Local review") : localApprovalBoardGroup(frameIoEnabled);
        if (frameIoEnabled && upload.latestFrameIoBusy) {
          percent = upload.approvalProgressPercent;
          detail = "Uploading";
        } else if (!decision) detail = localApprovalBoardDetail(frameIoEnabled) ?? "Checking approval";
      } else if (approvalOn && status.approval_versions.length) group = "Needs attention";
      const target = groups.get(group) ?? [];
      const timed = {...status, ...(status.edit_ms === undefined && editTimes.get(path)), draft_ms: draftTime(path, status.draft_ms)};
      const approved = pair && approvalTimes.get(pair.key);
      const mark = manual[path] ? manualPublication(path) : undefined;
      const activity = latestActivity(timed, approved, "", mark) ?? client.activity;
      const sortTime = order === "priority" ? mark ?? latestActivity(timed, approved, group) : activity;
      target.push({project,client,label,metadata,version,percent,detail:detail || group, activity, sortTime});
      groups.set(group,target);
    }
  }
  const publishedCount = groups.get("Published")?.length ?? 0;

  function section(group: string) {
    const rows = groups.get(group);
    if (!rows?.length) return null;
    const Icon = groupIcons[group];
    const archive = group === "Published";
    const oldest = order === "priority" && oldestFirst(group);
    rows.sort((a,b) => (order === "name" ? 0 : compareActivity(a.sortTime,b.sortTime,oldest))
      || a.label.localeCompare(b.label, undefined, {numeric:true}) || a.client.path.localeCompare(b.client.path));
    const hint = order === "name" ? "A–Z" : !oldest ? "Newest first"
      : group === "Ready to publish" ? "Oldest approval first" : "Longest waiting first";
    return <div key={group} className={archive ? "wb-archive" : "wb-group"} data-group={group}>
      {archive ? (
        <button className="wb-disclosure client-section-heading" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>
          Published <small>{publishedCount}</small><span className="wb-order">{hint}</span>
          <ChevronDown size={16} aria-hidden="true"/>
        </button>
      ) : group !== "Editing" && <h4 className="wb-group-heading">
        {Icon && <Icon size={14} aria-hidden="true"/>}{group}<span className="wb-order">{hint}</span><small>{rows.length}</small></h4>}
      {(!archive || expanded) &&
      <div className="wb-items">{rows.map(({project,client,label,metadata,version,percent,detail,activity}) =>
        <button key={client.path} className="wb-entry" data-publish-path={client.path} aria-busy={opening === client.path} disabled={!!opening} onClick={() => visit(project,client)}
          onContextMenu={onClientMenu && group !== "Publishing" && (!archive || manual[client.path])
            ? event => onClientMenu(event, client, [label, projectTitle(project.name)].join(" / "))
            : undefined}
          title={[label,metadata,detail,activity && activity.event + " · " + new Date(activity.at).toLocaleString(),percent===null ? "" : percent+"%"].filter(Boolean).join("\n")}>
          <span><strong>{label}</strong><small>{metadata}</small></span>
          {activity && <span className="wb-activity"><History size={13} aria-hidden="true"/><span>{activity.event}</span><ActivityTime activity={activity}/></span>}
          {opening === client.path ? <LoaderCircle className="spin" size={15} aria-label="Opening client"/>
            : ["Rendering","Uploading","Exporting","Publishing","Checking approval","Local review"].includes(group)
            ? <span className="ps-meter" data-moving={percent===null}><i style={{width:(percent??32)+"%"}}/></span>
            : archive ? <small className="wb-published-status" aria-label={version == null ? detail : "Published V" + version}>
                <Check size={16} aria-hidden="true"/>
                <span>{manual[client.path] ? "Manual" : version != null ? "V" + version : "Published"}</span>
              </small>
            : version !== null && <small>V{version}</small>}
        </button>)}</div>}
    </div>;
  }
  return <>
    {checks}
    <PublishMotion className="wb" enabled published={new Set(groups.get("Published")?.map(row => row.client.path))}>
      {errors.length > 0 && <div role="alert">Could not refresh {errors.join(", ")}. Previous results may be stale.</div>}
      <div className="wb-columns">
        {columns.map(([name, sections]) => {
          const total = sections.reduce((sum, group) => sum + (groups.get(group)?.length ?? 0), 0);
          const Icon = { Editing: Scissors, Approval: Send, Delivery: ArrowUpRight }[name];
          if (name === "Approval" && total === 0) return null;
          return <section key={name}>
            <h3><Icon size={15} aria-hidden="true"/>{name}<small>{total}</small>
              {name === "Editing" && <span className="wb-order">{order === "name" ? "A–Z" : "Newest first"}</span>}
            </h3>
            {sections.map(section)}
            {!total && <div className="wb-empty">{!loaded ? "Loading…" : term ? "No matches" : "No clients"}</div>}
          </section>;
        })}
      </div>
      {section("Published")}
    </PublishMotion>
  </>;
}
