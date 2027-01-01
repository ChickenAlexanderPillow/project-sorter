import { Help, HelpLink } from "./components/Help";
import { compareActivity, latestActivity, manualPublication, type Activity, type BoardOrder } from "./components/activity";
import { useApprovalTimes } from "./components/approvalTimes";
import { useDraftTimes } from "./components/draftTimes";
import { useEditTimes } from "./components/useEditTimes";
import { ClientIdentityEditor } from "./components/ClientIdentityEditor";
import { approvalCompanyLabel, companyLabel, identityFromName, identityError, type ClientIdentity } from "./components/clientIdentity";
import type {CopySession} from "./components/ingestSources";
import {ComputerNamesSettings,useComputerNames} from "./components/ComputerNamesSettings";
import {ingestActivityLabel,currentFilePercent,overallCopiedPercent} from "./components/ingestProgress";
import {ingestStatus} from "./components/ingestStatus";
import { NotificationActivities } from "./components/NotificationActivities";
import { activityPercent, type NotificationActivity } from "./components/notificationActivity";
import { useBackgroundActivities } from "./components/useBackgroundActivities";
import { usePreventSpaceScroll } from "./components/usePreventSpaceScroll";
import { Jobs } from "./components/Jobs";
import { AudioSetup } from "./components/AudioTools";
import { audioBusy } from "./components/audioQueue";
import { createCloseRequestHandler } from "./components/closeRequest";
import { ClientDropConfirm, type DropPreview, type DropChoices } from "./components/ClientDropConfirm";
import { ClientIssuesDialog, type ClientIssue } from "./components/ClientIssuesDialog";
import { ClientRowTransfer } from "./components/ClientRowTransfer";
import { ClientMediaDrop } from "./components/ClientMediaDrop";
import { mediaDropTarget } from "./components/clientMediaDropTarget";
import { clientTypeLabel, isHuddleClientType } from "./components/clientTypes";
import { NewClientForm } from "./components/NewClientForm";
import { type HuddleTemplate } from "./components/InterviewTypeSelect";
import { memo, Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, MouseEvent, RefObject, Dispatch, SetStateAction } from "react";
import { createPortal } from "react-dom";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { LazyStore } from "@tauri-apps/plugin-store";
import { cursorPosition, getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { confirm } from "@tauri-apps/plugin-dialog";
import { type DragDropEvent } from "@tauri-apps/api/webview";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import { prepareUpdate } from "./components/prepareUpdate";
import { check } from "@tauri-apps/plugin-updater";
import type { PepperUpdate } from "./components/updateProgress";
import { UpdateDialog } from "./components/UpdateDialog";
import { InlineVideoPlayer } from "./components/InlineVideoPlayer";
import { Video as VideoIcon, type LucideIcon, Pencil, BadgeCheck, BadgeMinus, Undo2, Eye, EyeOff, CircleCheck, CircleMinus, RotateCw, HardDrive } from "lucide-react";
import { ArrowUpDown, ArrowUpRight, Bell, Columns3, List, Clapperboard, CloudUpload, Copy, Import, FolderOpen, Link2, LoaderCircle, Minus, Pin, Plus, RefreshCw, Search, Settings, Square, Trash2, TriangleAlert, X } from "lucide-react";
import { useProjectSeasons } from "./components/MariyaSeasonSelect";
import { IngestWorkspace } from "./components/IngestWorkspace";
import { isNativeFileDragActive } from "./components/nativeFileDrag";
import { approvalCandidate } from "./components/approvalCandidate";
import { usePublishApproval } from "./components/usePublishApproval";
import { ClientWorkspace } from "./components/ClientWorkspace";
import { createStudioSession, type StudioSession } from "./components/studioSessions";
import { ClientScrollArea } from "./components/ClientScrollArea";
import { ClientDetails } from "./components/ClientDetails";
import { useClientScrollPosition } from "./components/useClientScrollPosition";
import { CopyReviewLinkButton } from "./components/CopyReviewLinkButton";
import type { ClientClip } from "./components/useClientClips";
import { ClipReviewList } from "./components/ClipReviewList";
import { VersionHistory } from "./components/VersionHistory";
import { type Booking, bookingLabel, ClientLabel, companyKey, parseClientLabel, videoLabel, withVideoNumbers } from "./components/ClientLabel";
import pepperIcon from "../src-tauri/icons/128x128.png";
import "./App.css";
import { PublishHeading, PublishDestination } from "./components/PublishReview";
import "./components/ClientStatus.css";
import { NewProjectForm } from "./components/NewProjectForm";
import { ProjectSwitcher } from "./components/ProjectSwitcher";
import { projectTitle } from "./components/projectTitle";
import { WorkspaceBoard } from "./components/WorkspaceBoard";
import { frameIoConfigured as isFrameIoConfigured, frameIoCredentialsConfigured } from "./frameIoConfig";
import "./components/WorkspaceBoard.css";
import "./components/ClientCompact.css";
import { PublishMotion } from "./components/PublishMotion";
import { clientSections } from "./components/clientSections";
import { ClientGroup, type ReportStatus } from "./components/ClientGroup";
import { ActivityTime, ClientSteps, ClientProgress, ExportStatusTooltip } from "./components/ClientStatus";
import { IntegrationBrand } from "./components/IntegrationBrand";
import { ApprovalWorker, useApprovalPool } from "./components/ApprovalWorker";
import { approvalCopyProgress, approvalWaitReason } from "./components/approvalCopyProgress";
import { SettingsDialog, type SettingsSection } from "./components/SettingsDialog";
import { StudioMailPeopleSettings, StudioMailSettings } from "./components/StudioMailSettings";
import { WorkspaceSettings } from "./components/WorkspaceSettings";
import type { WorkspaceConfig, WorkspaceDiscovery } from "./components/workspaceTypes";

type ClientStatus = "OK" | "Missing folders" | "Not a client";
type ClientSort = { column: "recent" | "name" | "status"; direction: "asc" | "desc" };
const clientOrders = { recent: "Recent activity", name: "A–Z", status: "Status" };
const boardOrders = { priority: "Workflow priority", recent: "Recent activity", name: "A–Z" };
function savedOrder<T extends string>(key: string, options: Record<T,string>, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    if (value && Object.prototype.hasOwnProperty.call(options, value)) return value as T;
  } catch { /* Storage unavailable. */ }
  return fallback;
}
type PromotionClip = { name:string; path:string; size:number; modified_ms:number; sha256:string; published:boolean; current:boolean };
type IngestProgress = { project_root:string; phase:string; source:string; completed:number; total:number; bytes_copied:number; file_size:number; completed_sources:string[] };
type NasStorage = { network: boolean; total_bytes: number; used_bytes: number; available_bytes: number };
const activeIngestPhases=["collecting","inventorying","filing","metadata","verifying"];
type PepperMenuItem = { icon?: LucideIcon; section?: string; danger?: boolean; label: string; action: () => void; disabled?: boolean; separatorBefore?: boolean };
type PepperContextMenu = { x: number; y: number; title: string; items: PepperMenuItem[] };

export type ClientInfo = {
  activity?: Activity;
  stageOrder?: number;
  video_number?: number | null;
  displayNumber?: number;
  identity?: ClientIdentity | null;
  name: string;
  path: string;
  client_type?: string | null;
  huddle_template?: string | null;
  sponsored?: boolean;
  pinned?: boolean;
  season?: string | null;
  status: ClientStatus;
  cachePublished?: boolean;
  cachePublishedDividerBefore?: boolean;
  cacheOrder?: number;
  missing: string[];
  export_status: ExportStatus;
  exportStatusLoading?: boolean;
};
type CachedClientRow = Pick<ClientInfo, "name" | "path" | "season" | "sponsored" | "pinned" | "identity" | "video_number" | "client_type"> & {
  activity?: Activity;
  stageOrder?: number;
  status?: ClientStatus;
  published?: boolean;
  publishedDividerBefore?: boolean;
};

function compareVideoRows(left: CachedClientRow, right: CachedClientRow, sort: ClientSort,
  leftPublished = !!left.published, rightPublished = !!right.published) {
  const completion = Number(leftPublished) - Number(rightPublished);
  const pins = Number(!!right.pinned) - Number(!!left.pinned);
  if (pins) return pins;
  const direction = sort.direction === "asc" ? 1 : -1;
  if (completion) return sort.column === "status" ? completion * direction : completion;
  if (!leftPublished && !left.pinned) {
    const season = (row: CachedClientRow) => Number(row.season?.match(/\d+/)?.[0] ?? 0);
    const difference = season(right) - season(left);
    if (difference) return difference;
  }
  if (sort.column === "recent") {
    const difference = compareActivity(left.activity, right.activity);
    if (difference) return difference;
  }
  if (sort.column === "status") {
    const difference = (left.stageOrder ?? 0) - (right.stageOrder ?? 0);
    if (difference) return difference * direction;
  }
  const name = (row: CachedClientRow) => companyLabel(row.identity) || parseClientLabel(row.name).name;
  return name(left).localeCompare(name(right), undefined, { sensitivity: "base" }) * (sort.column === "name" ? direction : 1)
    || (left.video_number ?? 1) - (right.video_number ?? 1)
    || left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
}

export type ClientScanProgress = {
  project_root: string;
  scan_id: number;
  phase: "clients" | "exports" | "complete";
  clients: ClientInfo[];
  export_updates: { name: string; export_status: ExportStatus }[];
  completed: number;
  total: number;
  reset: boolean;
  client_names: string[];
  partial: boolean;
  removed_names: string[];
};

type ClientsChanged = { project_root: string; client_names: string[]; all_clients: boolean };
type ApprovalProgressStatus = { client_name: string; phase: string | null; pending_version: number | null };

type ExportVersion = {
  size?: number | null;
  version: number;
  filename: string;
  relative_path: string;
  added_at: string;
  frameio: FrameIoRecord | null;
};

type FrameIoRecord = { state: string; file_id: string | null; share_url: string | null; last_error: string | null; updated_at: string; destination_account_id: string; destination_project_id: string };
type FrameIoProgress = { approval_path: string; state: string; uploaded: number; total: number; message: string | null; share_url: string | null };
export type PublishProgress = { client_path: string; stage: "main" | "clips"; completed: number; total: number };
type FrameIoOption = { id: string; name: string; workspace_name: string | null };
type FrameIoStorage = { usedBytes: number; limitBytes: number };
type FrameIoStorageSnapshot = FrameIoStorage & { accountId: string; clientId: string };
type NotificationEntry = { id: string; message: string; tone: "info" | "success" | "error"; createdAt: number; unread: boolean };

type ExportStatus = {
  edit_ms?: number | null;
  project_added_ms?: number | null;
  draft_ms?: number | null;
  details_ms?: number | null;
  import_ms?: number | null;
  publish_attempt_ms?: number | null;
  versions: ExportVersion[];
  approval_versions: ExportVersion[];
  latest_version: number | null;
  latest_filename: string | null;
  approval_company?: string | null;
  approval_ready: boolean;
  approval_in_progress: boolean;
  approval_progress_phase: string | null;
  approval_progress_version: number | null;
  final_version: number | null;
  final_filename: string | null;
  final_published_at: string | null;
  final_current: boolean;
  publish_failed: boolean;
  issue: string | null;
};

const EMPTY_EXPORT_STATUS: ExportStatus = {
  versions: [],
  approval_versions: [],
  latest_version: null,
  latest_filename: null,
  approval_ready: false,
  approval_in_progress: false,
  approval_progress_phase: null,
  approval_progress_version: null,
  final_version: null,
  final_filename: null,
  final_published_at: null,
  final_current: false,
  publish_failed: false,
  issue: null,
};

type ProjectRootOption = { name: string; path: string; number: number };
type ProjectShowCatalog = { path: string; shows: { name: string }[] };
const alphabetizeProjectShows = (shows: ProjectShowCatalog["shows"]) =>
  [...shows].sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));

type SortEntry = {
  timestamp: string;
  username: string;
  mode: string;
  client: string;
  operation: string;
  source_path: string;
  dest_path: string;
  result: string;
  error_message: string;
};

type SortResult = {
  processed: number;
  failed: number;
  skipped: number;
  entries: SortEntry[];
  log_path: string;
};

type UndoEntry = {
  source_path: string;
  dest_path: string;
  operation: string;
};

type UndoResult = {
  processed: number;
  failed: number;
  entries: { source_path: string; dest_path: string; result: string; error_message: string }[];
};

type SortProgress = {
  bytes_done: number;
  bytes_total: number;
  processed: number;
  total: number;
  current: string;
  result: string;
};

const CONFIG_STORE = new LazyStore("config.json", {
  autoSave: true,
  defaults: {},
});
const clientCacheKey = (root: string) => `client-list-cache:${root}`;
const clientLocalCacheKey = (root: string) => `pepper.clientListCache.v1:${root}`;
const NOTIFICATION_STORE_KEY = "pepper.notificationHistory.v1";

const readNotificationHistory = (): NotificationEntry[] => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(NOTIFICATION_STORE_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is NotificationEntry =>
      Boolean(item && typeof item === "object" && typeof item.id === "string" && typeof item.message === "string" &&
        (item.tone === "info" || item.tone === "success" || item.tone === "error") && typeof item.createdAt === "number" && Number.isFinite(item.createdAt) && typeof item.unread === "boolean")
    ).slice(0, 100);
  } catch { return []; }
};
const formatStorage = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unavailable";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: unit > 1 ? 1 : 0 })} ${units[unit]}`;
};

const CURSOR_Y_OFFSET = -20;
const DEBUG_ENABLED = false;

const normalizeClientInput = (value: string) =>
  value.trim().replace(/\s+/g, "_");

const formatProjectName = (name: string) => {
  const match = name.match(/^(\d+)[_\s-]+(.+)$/);
  return match ? `${match[1]} · ${match[2].replace(/_/g, " ")}` : name.replace(/_/g, " ");
};

function reviewStatus(client: ClientInfo, latestApprovalVersion: ExportVersion | undefined | null,
  frameIoProgress: Record<string, FrameIoProgress>, frameIoBusyPath: string | null,
  frameIoConfig: {accountId: string; projectId: string}, frameIoEnabled = false) {
  const latestApprovalPath = latestApprovalVersion
    ? `${client.path.replace(/[\\/]+$/, "")}\\03_EXPORTS\\${latestApprovalVersion.relative_path.replace(/[\\/]+/g, "\\")}`
    : null;
  if (!frameIoEnabled) {
    return { latestApprovalPath, latestFrameIoProgress: undefined, latestFrameIoRecord: undefined,
      latestFrameIoRecordMatchesDestination: false, latestFrameIoState: undefined, latestFrameIoBusy: false,
      uploadPercent: null, approvalProgressPercent: 0 };
  }
  const latestFrameIoProgress = latestApprovalPath ? frameIoProgress[latestApprovalPath] : undefined;
  const latestFrameIoRecord = latestApprovalVersion?.frameio;
  const latestFrameIoRecordMatchesDestination = latestFrameIoRecord?.destination_account_id === frameIoConfig.accountId
    && latestFrameIoRecord?.destination_project_id === frameIoConfig.projectId;
  const latestFrameIoState = latestFrameIoProgress?.state ?? (latestFrameIoRecordMatchesDestination ? latestFrameIoRecord?.state : undefined);
  const latestFrameIoBusy = latestApprovalPath !== null && frameIoBusyPath === latestApprovalPath;
  const uploadPercent = latestFrameIoProgress && latestFrameIoProgress.total > 0
    ? Math.max(0, Math.min(100, Math.floor(latestFrameIoProgress.uploaded / latestFrameIoProgress.total * 100)))
    : null;
  const approvalProgressPercent = latestFrameIoState === "uploading" && uploadPercent !== null
    ? Math.floor(uploadPercent * 0.8)
    : latestFrameIoState === "finalizing_review" ? 84
      : latestFrameIoState === "creating_version_stack" ? 88
        : latestFrameIoState === "updating_share" || latestFrameIoState === "share_asset_added" ? 92
          : latestFrameIoState === "creating_share" ? 96
            : latestFrameIoState === "ready" ? 100 : 0;
  return { latestApprovalPath, latestFrameIoProgress, latestFrameIoRecord, latestFrameIoRecordMatchesDestination,
    latestFrameIoState, latestFrameIoBusy, uploadPercent, approvalProgressPercent };
}

const isFinalised = (client: ClientInfo) =>
  !client.export_status.issue && Boolean(
    client.export_status.final_current ||
    (client.export_status.final_filename && !client.export_status.latest_filename)
  );

function publishedStatusItem(client: ClientInfo, marked: boolean, toggle: (client: ClientInfo) => Promise<void>): PepperMenuItem {
  return {
    icon: marked ? CircleMinus : CircleCheck,
    label: marked ? "Undo mark as published" : "Mark as published",
    disabled: !marked && isFinalised(client),
    action: () => void toggle(client),
  };
}

const formatAverageDuration = (milliseconds: number | null) => {
  if (milliseconds === null) return "—";
  const totalMinutes = Math.round(milliseconds / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (totalMinutes >= 60) return `${(totalMinutes / 60).toFixed(1)}h`;
  return `${totalMinutes}m`;
};

const formatUiDateTime = (value: Date | string | number) =>
  new Date(value).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

type PendingClientDrop = { id: string; client: ClientInfo; projectRoot: string; paths: string[]; folder: string; preview: DropPreview | null; error: string | null; choices: DropChoices };

type ClientRowActions = {
  confirmClientDrop: (clientPath: string, choices: DropChoices) => void;
  updateClientDropChoices: (clientPath: string, choices: DropChoices) => void;
  cancelClientDrop: (clientPath: string) => void;
  toggleClientExpanded: (name: string) => void;
  editClientIdentity: (client:ClientInfo, namesOnly?:boolean) => void;
  addAnotherVideo: (client:ClientInfo) => void;
  onIdentitySaved: (path:string, identity:ClientIdentity) => void;
  openPepperContextMenu: (event: MouseEvent, title: string, items: PepperMenuItem[]) => void;
  handleOpenFolder: (path: string) => Promise<void>;
  copyFromContextMenu: (value: string, description: string) => void;
  handleQuickCreateSession: (client: ClientInfo) => Promise<void>;
  refreshClients: (rootOverride?: string | undefined, showLoading?: boolean, force?: boolean, replaceExisting?: boolean, clientNames?: string[] | undefined) => Promise<void>;
  handleUnpublish: (client: ClientInfo) => Promise<void>;
  toggleClientSponsored: (client: ClientInfo) => Promise<void>;
  toggleClientPinned: (client: ClientInfo) => Promise<void>;
  handlePublishClip: (client: ClientInfo, clip: ClientClip) => Promise<void>;
  notify: (message: string, tone?: "info" | "success" | "error") => void;
  toggleManualPublished: (client: ClientInfo) => Promise<void>;
  toggleStatusWarnings: (client: ClientInfo) => Promise<void>;
  handleSortDragOver: (event: DragEvent<HTMLDivElement>) => Promise<void>;
  setDragTarget: Dispatch<SetStateAction<string | null>>;
  handleDropEvent: (event: DragEvent<HTMLDivElement>, client: ClientInfo) => void;
  setPendingPromotion: Dispatch<SetStateAction<ClientInfo | null>>;
  handleFixClient: (client: ClientInfo) => Promise<void>;
  handleOpenFinal: (client: ClientInfo) => Promise<void>;
  handleOpenFileLocation: (path: string) => Promise<void>;
  setSelectedVersionByClient: Dispatch<SetStateAction<Record<string, string>>>;
  setPendingFrameIoUpload: Dispatch<SetStateAction<{ path: string; clientKey: string; version: number; projectName: string; projectPath: string; } | null>>;
  uploadApprovalToFrameIo: (path: string, clientKey: string, productionProjectName: string, productionProjectPath: string) => Promise<void>;
  copyFrameIoShareLink: (url: string) => Promise<boolean>;
  removeFrameIoUpload: (path: string, clientKey: string, productionProjectPath: string, version: number) => void;
};

// Keep event handlers stable across menu/poll updates, while calling the latest
// committed implementation so actions never use stale project or status state.
function useClientRowActions(actions: ClientRowActions): ClientRowActions {
  const latest = useRef(actions);
  useLayoutEffect(() => { latest.current = actions; });
  const [stable] = useState(() => Object.fromEntries(
    Object.keys(actions).map((key) => [key, (...args: never[]) => {
      const action = latest.current[key as keyof ClientRowActions] as (...values: never[]) => unknown;
      return action(...args);
    }]),
  ) as ClientRowActions);
  return stable;
}

type ClientListRowProps = {
  reportStatus?: ReportStatus;
  onFilterType: (type: string) => void;
  onFilterBooking: (booking: Booking) => void;
  client: ClientInfo;
  index: number;
  screen: "sort" | "home";
  frameIoProgress: Record<string, FrameIoProgress>;
  frameIoConfig: { accountId: string; projectId: string };
  frameIoBusyPath: string | null;
  busy: boolean;
  projectRoot: string;
  advancedMode: boolean;
  publishingClientPath: string | null;
  clipPublishStates: Record<string, "Queued" | "Publishing">;
  publishProgress: PublishProgress | null;
  copyPercent: number | null;
  waitReason: string | null;
  hoverClientRef: RefObject<string | null>;
  workspaceTypeNames: Record<string, string>;
  frameIoConfigured: boolean;
  activeProject: ProjectRootOption | undefined;
  clientIsCached: boolean;
  expanded: boolean;
  pinned: boolean;
  pinSaving: boolean;
  manuallyPublished: boolean;
  warningsSuppressed: boolean;
  publishFailedOverride: boolean;
  selectedVersion: string | undefined;
  dragOver: boolean;
  dragKinds: string[] | null;
  transferProgress: SortProgress | null;
  pendingDrop: PendingClientDrop | null;
  creatingStudio: boolean;
  studioRequest: number;
  projectTemplates?: Record<string, string>;
  actions: ClientRowActions;
};

const ClientListRow = memo(function ClientListRow({
  client, index, reportStatus, onFilterType, onFilterBooking, screen, frameIoProgress, frameIoConfig, frameIoBusyPath, busy, projectRoot, advancedMode, publishingClientPath, clipPublishStates, publishProgress, copyPercent, waitReason, hoverClientRef, workspaceTypeNames, frameIoConfigured, activeProject, clientIsCached, expanded, pinned, pinSaving, manuallyPublished, warningsSuppressed, publishFailedOverride, selectedVersion, dragOver, dragKinds, transferProgress, pendingDrop, creatingStudio, studioRequest, projectTemplates, actions,
}: ClientListRowProps) {
  const { editClientIdentity, confirmClientDrop, updateClientDropChoices, cancelClientDrop, toggleClientExpanded, openPepperContextMenu, handleOpenFolder, copyFromContextMenu, handleQuickCreateSession, refreshClients, handleUnpublish, toggleClientSponsored, toggleClientPinned, handlePublishClip, notify, toggleManualPublished, toggleStatusWarnings, handleSortDragOver, setDragTarget, handleDropEvent, setPendingPromotion, handleFixClient, handleOpenFinal, handleOpenFileLocation, setSelectedVersionByClient, setPendingFrameIoUpload, uploadApprovalToFrameIo, copyFrameIoShareLink, removeFrameIoUpload } = actions;

  const [showIssues, setShowIssues] = useState(false);
  const [thumbnailRequest, requestThumbnail] = useState(0);
  const [retryingDelivery, setRetryingDelivery] = useState(false);
  const [driveRequest, requestDrive] = useState(0);
  useEffect(() => {
    if (!expanded) {
      requestDrive(0);
      requestThumbnail(0);
    }
  }, [expanded]);
  function openDelivery(failed: boolean) {
    if (!approval.approved) return;
    if (approval.native) {
      requestThumbnail(value=>value+1);
      if (!expanded) toggleClientExpanded(client.name);
      return;
    }
    setPendingPromotion({...client,export_status:{...exports,publish_failed:failed}});
  }
  const label = parseClientLabel(client.name);
  const fallbackIdentity = useMemo(() => identityFromName(label.name), [label.name]);

  const droppable = screen === "sort" && client.status !== "Not a client" && !clientIsCached && !pendingDrop && !transferProgress;
  const exports = client.export_status;
  const version = exports.latest_version ?? exports.final_version;
  const sortedApprovalVersions = useMemo(() => [...exports.approval_versions].sort((left, right) => {
    const leftSuperseded = left.relative_path.split(/[\\/]/).some((part) => part.toLowerCase() === "superseded");
    const rightSuperseded = right.relative_path.split(/[\\/]/).some((part) => part.toLowerCase() === "superseded");
    return right.version - left.version
      || Number(leftSuperseded) - Number(rightSuperseded)
      || Date.parse(right.added_at) - Date.parse(left.added_at)
      || right.filename.localeCompare(left.filename);
  }), [exports.approval_versions]);
  const candidate = clientIsCached || client.exportStatusLoading || client.status === "Not a client"
    ? undefined : approvalCandidate(client.path, exports);
  const latestApprovalVersion = candidate?.copy ?? sortedApprovalVersions[0];
  const approvalMismatch = !exports.approval_in_progress && !!exports.approval_company
    && !!client.identity && exports.approval_company !== approvalCompanyLabel(client.identity);
  const refreshApproval = () => {
    void invoke("request_approval_identity_refresh", { clientPath: client.path })
      .then(() => notify("Approval refresh requested", "success"))
      .catch(e => notify(String(e), "error"));
  };
  const creatingApprovalVersion = exports.approval_in_progress
    && exports.approval_progress_version !== null
    && !sortedApprovalVersions.some((approval) => approval.version === exports.approval_progress_version);
  const latestApprovalIsRendering = exports.approval_in_progress
    && exports.approval_progress_version !== null
    && latestApprovalVersion?.version === exports.approval_progress_version;
  const { latestApprovalPath, latestFrameIoProgress, latestFrameIoRecord, latestFrameIoRecordMatchesDestination,
    latestFrameIoState, latestFrameIoBusy, uploadPercent, approvalProgressPercent } =
    reviewStatus(client, latestApprovalVersion, frameIoProgress, frameIoBusyPath, frameIoConfig, frameIoConfigured);
  const latestFrameIoShareUrl = latestFrameIoProgress?.state === "ready" && latestFrameIoProgress.share_url
    ? latestFrameIoProgress.share_url
    : latestFrameIoBusy || latestFrameIoState !== "ready" ? null : latestFrameIoProgress?.share_url ?? (latestFrameIoRecordMatchesDestination ? latestFrameIoRecord?.share_url : null);
  const latestFrameIoShareRetryAvailable = latestFrameIoState === "share_needs_reconciliation"
    || latestFrameIoState === "creating_share"
    || latestFrameIoState === "updating_share"
    || latestFrameIoState === "share_asset_added"
    || (latestFrameIoState === "ready" && latestFrameIoRecordMatchesDestination && !latestFrameIoRecord?.share_url);
  const latestFrameIoHasUnfinishedJob = Boolean(latestFrameIoState && !["ready", "removed", "updating_share", "share_asset_added"].includes(latestFrameIoState)
    && !latestFrameIoBusy && !latestFrameIoShareRetryAvailable);
  const publishingThisClient = publishingClientPath === client.path;
  const publishingProgressPercent = publishingThisClient && publishProgress?.client_path === client.path && publishProgress.total > 0
    ? Math.max(0, Math.min(100, Math.floor(publishProgress.completed / publishProgress.total * 100)))
    : null;
  const operationProgressActive = publishingThisClient || latestFrameIoBusy || copyPercent !== null || exports.approval_in_progress;
  const frameIoUploadLabel = latestFrameIoState === "uploading"
    ? uploadPercent !== null ? `Uploading ${uploadPercent}%` : "Uploading…"
    : latestFrameIoState === "processing" ? "Processing on Frame.io…"
      : latestFrameIoState === "creating_version_stack" ? "Adding version…"
        : latestFrameIoState === "updating_share" ? "Updating share link…"
          : latestFrameIoState === "creating_share" ? "Creating share link…"
            : latestFrameIoState === "finalizing_review" ? "Preparing review link…"
              : latestFrameIoState === "preparing" ? "Preparing upload…" : "Sending for review…";
  const latestApprovalShared = latestApprovalVersion?.version === exports.latest_version
    && (latestFrameIoState === "ready" || Boolean(latestFrameIoShareUrl));

  const published = manuallyPublished || isFinalised(client);
  const publishFailed = exports.publish_failed || publishFailedOverride;
  const approval = usePublishApproval(client.path, candidate, expanded, published && !publishFailed);
  const workflowStage = exports.approval_in_progress ? "Approval" : published ? "Published" : approval.approved ? "Delivery" :
    latestApprovalVersion ? "Approval" : "Editing";
  const cleanExportInProgress = exports.approval_progress_phase === "Clean export in progress";
  const beforeRender = exports.approval_progress_phase === "Waiting for approval" && copyPercent === null;
  const pausedReason = beforeRender && !publishingThisClient && !latestFrameIoBusy ? waitReason : null;
  const exportProgressLabel = cleanExportInProgress ? "Clean export in progress"
    : pausedReason ? "Waiting for approval" : "Creating approval copy";
  const versionProgress = cleanExportInProgress ? "Exporting" : pausedReason ? "Waiting" : "Rendering";
  const exportLabel = manuallyPublished
    ? "FINAL"
    : client.exportStatusLoading
    ? "Loading exports…"
    : exports.approval_in_progress
      ? exportProgressLabel
    : exports.issue
    ? "Check exports"
    : published
      ? "FINAL"
      : exports.latest_filename
        ? exports.final_filename
          ? exports.final_version !== null && exports.latest_version !== null && exports.final_version < exports.latest_version
            ? "FINAL outdated" : "FINAL unverified"
          : latestApprovalShared ? "Shared"
            : exports.approval_ready ? "Approval ready" : "Export ready"
        : "Awaiting export";
  const exportNeedsAttention = Boolean(
    exports.issue || exportLabel === "FINAL outdated" || exportLabel === "FINAL unverified"
  );
  const issues: ClientIssue[] = [];
  if (client.status === "Missing folders") issues.push({
    id: "folders", title: "Missing folders", details: client.missing,
    actionLabel: "Create missing folders", action: () => handleFixClient(client), disabled: busy,
  });
  if (exports.issue) issues.push({
    id: "exports", title: "Check exports", details: [exports.issue],
    actionLabel: "Open exports folder", action: () => handleOpenFolder(`${client.path}/03_EXPORTS`),
  });
  if (!exports.issue && !publishFailed && (exportLabel === "FINAL outdated" || exportLabel === "FINAL unverified")) issues.push({
    id: "final", title: exportLabel,
    details: [exportLabel === "FINAL outdated" ? "A newer export is available to publish." : "The final file could not be matched to the latest export."],
    actionLabel: approval.approved ? "Review publish" : undefined, disabled: Boolean(busy || publishingClientPath || !exports.latest_filename),
    action: () => { setShowIssues(false); void openDelivery(publishFailed); },
  });
  if (publishFailed) issues.push({
    id: "publish", title: "Publish failed", details: ["The last publish did not complete."],
    actionLabel: approval.approved ? "Retry publish" : undefined, disabled: Boolean(busy || publishingClientPath || !exports.latest_filename || exports.issue),
    action: () => { setShowIssues(false); void openDelivery(true); },
  });
  const exportDisplayVersion = exports.approval_in_progress
    ? exports.approval_progress_version ?? version
    : latestApprovalVersion?.version ?? version;
  const visibleVersion = workflowStage === "Published"
    ? manuallyPublished ? null : exports.final_version ?? null
    : exportLabel === "Awaiting export" ? null : exportDisplayVersion;
  const progressKind = publishingThisClient ? "Publishing" : latestFrameIoBusy ? "Uploading" : cleanExportInProgress ? "Exporting" : "Rendering";
  const progressPercent = publishingThisClient ? publishingProgressPercent : latestFrameIoBusy ? approvalProgressPercent : copyPercent;
  const progressVersion = publishingThisClient || latestFrameIoBusy ? version : exportDisplayVersion;
  const shared = exportLabel === "Shared";
  const warning = publishFailed ? "Publish failed" : issues.length && !warningsSuppressed ? "Needs attention" : "";
  useEffect(() => {
    if (!reportStatus) return;
    if (operationProgressActive) {
      reportStatus(client.path, { kind: progressKind, percent: progressPercent, paused: pausedReason, version: progressVersion });
    } else if (clientIsCached || client.exportStatusLoading) {
      reportStatus(client.path, { loading: true });
    } else {
      reportStatus(client.path, { stage: workflowStage, shared, version: visibleVersion, manuallyPublished, warning });
    }
  }, [reportStatus, client.path, operationProgressActive, progressKind, progressPercent, pausedReason, progressVersion,
    clientIsCached, client.exportStatusLoading, workflowStage, shared, visibleVersion, manuallyPublished, warning]);
  const lastApprovalVersion = latestApprovalVersion;
  const pendingVersion = exports.approval_progress_version;
  const playableApprovalVersions = sortedApprovalVersions.filter((approval) =>
    !exports.approval_in_progress || approval.version !== pendingVersion,
  );
  const selectedApprovalVersion = playableApprovalVersions.find(
    (item) => item.relative_path === selectedVersion,
  ) ?? candidate?.copy ?? playableApprovalVersions[0];
  const selectedApprovalPath = selectedApprovalVersion
    ? `${client.path.replace(/[\\/]+$/, "")}\\03_EXPORTS\\${selectedApprovalVersion.relative_path.replace(/[\\/]+/g, "\\")}`
    : null;
  const pendingApprovalEntry = creatingApprovalVersion && exports.approval_progress_version !== null
    ? (
      <div
        className="version-entry version-pending"
        aria-label={`V${exports.approval_progress_version} ${exportProgressLabel.toLowerCase()}`}
        title={exportProgressLabel}
      >
        <div className="version-option" aria-disabled="true">
          <span className="version-option-heading">
            <span className="version-option-number version-label">V{exports.approval_progress_version}</span>
          </span>
          <span className="version-state">{versionProgress}</span>
        </div>
      </div>
    )
    : null;
  return (
    <Fragment key={client.path}>
    <div
      className={`table-row client-row ${pendingDrop ? "client-drop-confirm-active" : ""} ${transferProgress ? "client-row-transfer-active" : ""} ${clientIsCached ? "cached-client-row" : ""} ${droppable ? "droppable-row" : ""} ${
        dragOver ? "drag-over media-drop-hover" : ""
      } ${published ? "published-row" : ""} ${expanded ? "expanded-row" : ""}`}
      style={{ animationDelay: `${Math.min(index * 18, 180)}ms` }}
      data-client-name={client.name}
      data-publish-path={client.path}
      data-loading={client.exportStatusLoading || undefined}
      data-client={droppable ? client.name : undefined}
      onClick={() => { if (!dragOver && !pendingDrop) toggleClientExpanded(client.name); }}
      onContextMenu={(event) => {
        const isClient = client.status !== "Not a client";
        const videoCall = client.huddle_template === "VIDEO_CALL";
        const items: PepperMenuItem[] = [
          { icon: Pencil, label: "Edit details", action: () => editClientIdentity(client), disabled: clientIsCached || busy },
          { icon: FolderOpen, label: "Open client folder", action: () => void handleOpenFolder(client.path) },
        ];
        if (exports.final_filename && !exports.issue) {
          items.push({ icon: FolderOpen, label: "Open FINAL folder", action: () => void handleOpenFinal(client) });
        }
        if (isClient) {
          items.push(
            { icon: Plus, label: "Add another video", action: () => actions.addAnotherVideo(client), disabled: clientIsCached || busy },
            { icon: client.sponsored ? BadgeMinus : BadgeCheck, label: client.sponsored ? "Remove sponsorship" : "Mark as sponsored", action: () => void toggleClientSponsored(client), disabled: clientIsCached || busy || Boolean(publishingClientPath), separatorBefore: true },
          );
          if (isHuddleClientType(client.client_type) && videoCall) {
            items.push({ icon: VideoIcon, label: creatingStudio ? "Creating session\u2026" : "Create session", action: () => void handleQuickCreateSession(client), disabled: creatingStudio || clientIsCached || busy });
          }
        }
        if (approvalMismatch && !published) {
          items.push({
            icon: RotateCw, label: "Regenerate approval with current companies",
            disabled: busy || exports.approval_in_progress,
            action: refreshApproval,
          });
        }
        if (advancedMode && isClient) {
          items.push({
            section: "Advanced", icon: Pencil, label: "Override company name",
            disabled: clientIsCached || busy || Boolean(publishingClientPath),
            action: () => editClientIdentity(client, true),
          });
          items.push({
            icon: HardDrive, label: "Drive transfers", disabled: clientIsCached,
            action: () => {
              requestDrive(value => value + 1);
              if (!expanded) toggleClientExpanded(client.name);
            },
          });
          items.push({
            icon: warningsSuppressed ? Eye : EyeOff,
            label: warningsSuppressed ? "Show status warnings" : "Hide status warnings",
            action: () => void toggleStatusWarnings(client),
          });
          if (label.type === "HUDDLE") {
            items.push({
              icon: Clapperboard, label: videoCall ? "Interview type: Video Call" : "Set interview type to Video Call",
              disabled: videoCall,
              action: () => { void invoke("set_client_huddle_template", { clientPath: client.path, huddleTemplate: "VIDEO_CALL" }).then(() => { notify("Huddle interview type saved as Video Call.", "success"); void refreshClients(projectRoot, true, true, true); }).catch(error => notify(`Could not save interview type: ${String(error)}`, "error")); },
            });
          }
          items.push(publishedStatusItem(client, manuallyPublished, toggleManualPublished));
          if (published) {
            items.push({ icon: Undo2, label: "Unpublish and return to pending", danger: true,
              action: () => void handleUnpublish(client), disabled: Boolean(busy || publishingClientPath) });
          }
        }
        openPepperContextMenu(event, [companyLabel(client.identity) || label.name, videoLabel(client.identity,client.displayNumber)].filter(Boolean).join(" \u00b7 "), items);
      }}
      onDragOver={
        droppable
          ? (event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              handleSortDragOver(event);
              mediaDropTarget(event.clientX, event.clientY);
              hoverClientRef.current = client.name;
              setDragTarget(client.name);
            }
          : undefined
      }
      onDragEnter={
        droppable
          ? (event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              hoverClientRef.current = client.name;
              setDragTarget(client.name);
            }
          : undefined
      }
      onDragLeave={
        droppable
          ? (event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
              const bounds = event.currentTarget.getBoundingClientRect();
              if (event.clientX >= bounds.left && event.clientX < bounds.right
                && event.clientY >= bounds.top && event.clientY < bounds.bottom) return;
              if (hoverClientRef.current === client.name) {
                hoverClientRef.current = null;
              }
              setDragTarget((current) =>
                current === client.name ? null : current
              );
            }
          : undefined
      }
      onDrop={droppable ? (event) => handleDropEvent(event, client) : undefined}
    >
      {pendingDrop && <ClientDropConfirm folder={pendingDrop.folder} clientName={label.name} preview={pendingDrop.preview} error={pendingDrop.error} disabled={busy} choices={pendingDrop.choices} onChoicesChange={choices => updateClientDropChoices(client.path, choices)} onConfirm={choices => confirmClientDrop(client.path, choices)} onCancel={() => cancelClientDrop(client.path)} />}
      {transferProgress && <ClientRowTransfer progress={transferProgress} />}
      {droppable && <ClientMediaDrop key={client.path} clientPath={client.path} kinds={dragKinds} active={dragOver} />}
      {client.status !== "Not a client" && <button
        type="button"
        className={`client-pin ${pinned ? "is-pinned" : ""}`}
        aria-label={`${pinned ? "Unpin" : "Pin"} ${label.name}${pinned ? "" : " to top"}`}
        aria-pressed={pinned}
        title={pinned ? "Unpin client" : "Pin client to top"}
        disabled={pinSaving}
        onClick={(event) => { event.stopPropagation(); void toggleClientPinned(client); }}
      ><Pin size={13} aria-hidden="true" /></button>}
      <button
        type="button"
        className="client-row-disclosure"
        aria-expanded={expanded}
        aria-label={`${expanded ? "Collapse" : "Expand"} ${label.name} client workspace`}
      />
      <div>
        <div className="client-title">
          <span className="client-expand-icon" aria-hidden="true">
            <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor">
              <path d="M1 0 7 4 1 8Z" />
            </svg>
          </span>
          <ClientLabel stacked grouped={!!reportStatus} onFilterType={onFilterType} onFilterBooking={onFilterBooking} videoNumber={client.displayNumber} identity={client.identity} name={client.name} type={client.client_type} typeNames={workspaceTypeNames} season={client.season} sponsored={client.status === "Not a client" ? undefined : client.sponsored}/>
        </div>
      </div>
      <div className={`client-statuses ${clientIsCached ? "" : !client.exportStatusLoading ? "client-status-enter" : ""}`}>
        {client.activity && <ActivityTime activity={client.activity}/>}
        {operationProgressActive ? (
          <ClientProgress kind={progressKind} version={progressVersion} percent={progressPercent} paused={pausedReason} />
        ) : <>
        {!clientIsCached && client.status === "Not a client" && <span className="badge not-a-client">Not a client</span>}
        {!clientIsCached && client.status !== "Not a client" && (!exportNeedsAttention || exports.approval_in_progress) && (
          <>
            {client.exportStatusLoading ? (
              <span className="client-status-space" aria-hidden="true" />
            ) : (
              <ClientSteps stage={workflowStage}
                shared={shared} version={visibleVersion} manuallyPublished={manuallyPublished} />
            )}
          </>
        )}
        {!clientIsCached && issues.length > 0 && !warningsSuppressed && (
          <ExportStatusTooltip id={`client-issues-tooltip-${index}`}
            details={[`${issues.length} ${issues.length === 1 ? "issue" : "issues"}`]}>
            <button type="button" className="client-status-warning"
              aria-label={`${issues.length} ${issues.length === 1 ? "issue" : "issues"} for ${label.name}`}
              aria-haspopup="dialog"
              onClick={event => { event.stopPropagation(); setShowIssues(true); }}>
              <TriangleAlert size={17} aria-hidden="true" />
            </button>
          </ExportStatusTooltip>
        )}
        </>}
        {approval.approved && (!published || publishFailed) && !operationProgressActive && (
          <button type="button" className="ps-publish"
            aria-label={`${publishFailed ? "Retry publish" : "Publish"} ${label.name}`}
            disabled={Boolean(busy || publishingClientPath || !exports.latest_filename || exports.issue)}
            onClick={event => { event.stopPropagation(); void openDelivery(publishFailed); }}>
            <ArrowUpRight size={17} strokeWidth={1.85} aria-hidden="true" />
          </button>
        )}
      </div>
  </div>
  <ClientDetails open={expanded && !client.exportStatusLoading} keepMounted={retryingDelivery}>{expansion => (
      <ClientWorkspace
        approval={approval}
        expansion={expansion}
        onRetryingChange={setRetryingDelivery}
        latestSelected={!!latestApprovalVersion && selectedApprovalPath === latestApprovalPath}
        driveRequest={driveRequest} projectTemplates={projectTemplates} sponsored={client.sponsored} clean={candidate?.clean} thumbnailRequest={thumbnailRequest} onDelivered={()=>void refreshClients(projectRoot,false,true,false,[client.name]).catch(e=>notify(String(e),"error"))} onIdentitySaved={actions.onIdentitySaved} identity={client.identity ?? (client.status !== "Not a client" ? fallbackIdentity : null)} studioRequest={studioRequest} key={client.path} projectRoot={projectRoot} clientPath={client.path} clientType={client.client_type} huddleTemplate={client.huddle_template} advancedMode={advancedMode && client.status !== "Not a client"} onContextMenu={openPepperContextMenu} exporting={exports.approval_in_progress} reviewDefault={sortedApprovalVersions.length>0||published} hasApprovals={sortedApprovalVersions.length>0} clipPublishStates={clipPublishStates} publishDisabled={Boolean(busy || (publishingClientPath && !Object.keys(clipPublishStates).length))} onPublishClip={clip=>handlePublishClip(client,clip)} mainPublished={Boolean(exports.final_filename)} finalPath={published&&exports.final_filename?`${client.path.replace(/[\\/]+$/, "")}\\04_FINAL\\${exports.final_filename}`:null}>
      {approvalAction => !selectedApprovalVersion || !selectedApprovalPath ? (
        <div className="version-browser">
          <div className="export-preview approval-placeholder" aria-label="No playable approval version" />
          <VersionHistory label={`${label.name} approval versions`}>
            {pendingApprovalEntry || <div className="version-entry approval-placeholder-card">
              {exports.approval_in_progress ? exportProgressLabel : "No version yet"}
            </div>}
          </VersionHistory>
        </div>
      ) : (
        <div className="version-browser">
          <article className="export-preview" aria-label={`V${selectedApprovalVersion.version} preview: ${selectedApprovalVersion.filename}`}>
            <InlineVideoPlayer
              className="approval-video-player"
              src={convertFileSrc(selectedApprovalPath)}
              onContextMenu={(event) => {
                const player = event.currentTarget.querySelector("video");
                const video = ((event.target as HTMLElement).closest("video") ?? player) as HTMLVideoElement | null;
                const currentSeconds = video?.currentTime ?? 0;
                const wholeSeconds = Math.floor(currentSeconds);
                const hours = Math.floor(wholeSeconds / 3600);
                const minutes = Math.floor((wholeSeconds % 3600) / 60);
                const seconds = wholeSeconds % 60;
                const milliseconds = Math.floor((currentSeconds - wholeSeconds) * 1000);
                const playbackTime = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(milliseconds).padStart(3, "0")}`;
                openPepperContextMenu(event, `V${selectedApprovalVersion.version} video`, [
                  { label: video?.paused ? "Play" : "Pause", action: () => video?.paused ? void video.play() : video?.pause() },
                  { label: video?.muted ? "Unmute" : "Mute", action: () => { if (video) video.muted = !video.muted; } },
                  { label: `Copy timecode  ${playbackTime}`, action: () => copyFromContextMenu(playbackTime, "Timecode"), separatorBefore: true },
                  { label: "Copy file name", action: () => copyFromContextMenu(selectedApprovalVersion.filename, "File name") },
                  { label: "Copy video path", action: () => copyFromContextMenu(selectedApprovalPath, "Video path") },
                  { label: "Open containing folder", action: () => void handleOpenFileLocation(selectedApprovalPath) },
                ]);
              }}
            />
          </article>
          <VersionHistory label={`${label.name} approval versions`}>
            {pendingApprovalEntry}
            {sortedApprovalVersions.map((approvalVersion) => {
              const approvalIsBeingRendered = exports.approval_in_progress
                && approvalVersion.version === exports.approval_progress_version;
              const isLatest = approvalVersion.relative_path === lastApprovalVersion?.relative_path;
              const versionRecord = frameIoConfigured
                && approvalVersion.frameio?.state === "ready"
                && approvalVersion.frameio?.file_id
                && approvalVersion.frameio?.destination_account_id === frameIoConfig.accountId
                && approvalVersion.frameio?.destination_project_id === frameIoConfig.projectId
                ? approvalVersion.frameio : null;
              const versionShareUrl = approvalIsBeingRendered ? null : isLatest ? latestFrameIoShareUrl : versionRecord?.share_url;
              const versionLinkDuplicatesLatest = !isLatest
                && Boolean(versionShareUrl && latestFrameIoShareUrl && versionShareUrl === latestFrameIoShareUrl);
              const hasEarlierApproval = isLatest && sortedApprovalVersions.some((version) => version.version < approvalVersion.version);
              const hasEarlierReviewLinkForDestination = frameIoConfigured && hasEarlierApproval && sortedApprovalVersions.some((version) =>
                version.version < approvalVersion.version
                && version.frameio?.state === "ready"
                && Boolean(version.frameio.share_url)
                && version.frameio.destination_account_id === frameIoConfig.accountId
                && version.frameio.destination_project_id === frameIoConfig.projectId);
              const versionBusy = isLatest && latestFrameIoBusy;
              const versionError = versionRecord?.last_error
                ?? (isLatest && /fail|error/.test(latestFrameIoState ?? "") ? latestFrameIoProgress?.message : null);
              const versionFailed = !approvalIsBeingRendered && !versionBusy && !versionShareUrl
                && Boolean(versionError || /fail|error/.test(versionRecord?.state ?? ""));
              const versionStatus = approvalIsBeingRendered ? versionProgress
                : !frameIoConfigured ? null
                  : versionBusy ? frameIoUploadLabel
                    : versionFailed ? "Failed"
                      : versionShareUrl && !versionLinkDuplicatesLatest ? "Shared"
                        : isLatest && latestFrameIoShareRetryAvailable ? "Link needed"
                          : isLatest && latestFrameIoHasUnfinishedJob ? "Needs attention" : null;
              const selected = !approvalIsBeingRendered
                && approvalVersion.relative_path === selectedApprovalVersion?.relative_path;
              return (
                <div
                  className={`version-entry ${selected ? "selected" : ""} ${isLatest && !approvalIsBeingRendered ? "latest-version" : ""} ${approvalIsBeingRendered ? "version-pending" : ""}`}
                  key={approvalVersion.relative_path}
                  onContextMenu={(event) => openPepperContextMenu(event, `V${approvalVersion.version}`, approvalIsBeingRendered ? [
                    { label: "Creating approval copy", action: () => undefined, disabled: true },
                  ] : [
                    { label: "Select version", action: () => setSelectedVersionByClient((current) => ({ ...current, [client.name]: approvalVersion.relative_path })) },
                    ...(frameIoConfigured && versionRecord && activeProject ? [{
                      label: "Remove from Frame.io",
                      separatorBefore: true,
                      action: () => removeFrameIoUpload(`${client.path.replace(/[\\/]+$/, "")}\\03_EXPORTS\\${approvalVersion.relative_path.replace(/[\\/]+/g, "\\")}`, client.name, activeProject.path, approvalVersion.version),
                    }] : []),
                    { label: "Copy version name", action: () => copyFromContextMenu(`V${approvalVersion.version}`, "Version name") },
                    { label: "Copy file name", action: () => copyFromContextMenu(approvalVersion.filename, "File name") },
                    { label: "Copy file path", action: () => copyFromContextMenu(`${client.path.replace(/[\\/]+$/, "")}\\03_EXPORTS\\${approvalVersion.relative_path.replace(/[\\/]+/g, "\\")}`, "File path") },
                    { label: "Open file location", action: () => void handleOpenFileLocation(`${client.path.replace(/[\\/]+$/, "")}\\03_EXPORTS\\${approvalVersion.relative_path.replace(/[\\/]+/g, "\\")}`) },
                  ])}
                >
                  <button
                    type="button"
                    aria-pressed={selected}
                    aria-label={`Preview V${approvalVersion.version}${isLatest ? ", latest version" : ""}`}
                    aria-disabled={approvalIsBeingRendered}
                    title={approvalVersion.filename}
                    className={`version-option ${approvalIsBeingRendered ? "version-option-rendering" : ""}`}
                    disabled={approvalIsBeingRendered}
                    onClick={() => setSelectedVersionByClient((current) => ({
                      ...current,
                      [client.name]: approvalVersion.relative_path,
                    }))}
                  >
                    <span className="version-option-heading">
                      <span className="version-option-number version-label">V{approvalVersion.version}</span>
                      {approvalVersion.relative_path.includes("IDENTITY-")&&<span className="version-latest">Earlier details</span>}
                      {!approvalIsBeingRendered && isLatest && <span className="version-latest">Latest</span>}
                    </span>
                    {!approvalIsBeingRendered && <time dateTime={approvalVersion.added_at} title={formatUiDateTime(approvalVersion.added_at)}>
                      {new Date(approvalVersion.added_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    </time>}
                    {versionStatus && <span className={`version-state ${versionFailed ? "failed" : ""}`} title={versionError ?? undefined}>{versionStatus}</span>}
                  </button>
                  {isLatest && latestApprovalPath && !approvalIsBeingRendered && ((approvalMismatch && !published) || frameIoConfigured) && (
                    <div className="frameio-inline-row">
                      {approvalMismatch && !published && (
                        <button
                          type="button"
                          className="frameio-icon-button approval-refresh"
                          title={`Regenerate approval with current names (currently shows ${exports.approval_company})`}
                          aria-label="Regenerate approval with current names"
                          disabled={busy}
                          onClick={refreshApproval}
                        >
                          <RotateCw size={14} aria-hidden="true" />
                        </button>
                      )}
                      {frameIoConfigured && latestFrameIoShareUrl ? (
                        <button
                          type="button"
                          className="frameio-icon-button"
                          title="Open review"
                          aria-label={`Open V${approvalVersion.version} review`}
                          onClick={() => void invoke("frameio_open_external_url", { url: latestFrameIoShareUrl }).catch((err) => notify(String(err), "error"))}
                        >
                          <Link2 size={15} aria-hidden="true" />
                        </button>
                      ) : latestFrameIoHasUnfinishedJob || !frameIoConfigured ? null : (
                        <button
                          type="button"
                          className="frameio-icon-button"
                          title={latestApprovalIsRendering
                            ? "Wait until this approval version has finished rendering"
                            : latestFrameIoBusy ? frameIoUploadLabel : "Send for review"}
                          aria-label={latestApprovalIsRendering
                            ? exportProgressLabel
                            : latestFrameIoBusy ? frameIoUploadLabel : "Send for review"}
                          disabled={client.exportStatusLoading || !activeProject || frameIoBusyPath === latestApprovalPath || latestApprovalIsRendering}
                          onClick={() => {
                            if (!activeProject) return;
                            if (hasEarlierApproval && !hasEarlierReviewLinkForDestination) {
                              setPendingFrameIoUpload({ path: latestApprovalPath, clientKey: client.name, version: approvalVersion.version, projectName: activeProject.name, projectPath: activeProject.path });
                            } else {
                              void uploadApprovalToFrameIo(latestApprovalPath, client.name, activeProject.name, activeProject.path);
                            }
                          }}
                        >
                          {frameIoBusyPath === latestApprovalPath
                            ? <LoaderCircle className="approval-progress-spinner" size={16} aria-hidden="true" />
                            : <CloudUpload size={16} aria-hidden="true" />}
                        </button>
                      )}
                      {frameIoConfigured && latestFrameIoShareUrl ? (
                        <CopyReviewLinkButton url={latestFrameIoShareUrl} version={approvalVersion.version} onCopy={copyFrameIoShareLink} />
                      ) : null}
                    </div>
                  )}
                  {isLatest && selected && approvalAction}
                  {frameIoConfigured && !isLatest && versionShareUrl && !versionLinkDuplicatesLatest && <div className="frameio-inline-row">
                    <button type="button" className="frameio-icon-button" title="Open review" aria-label={`Open V${approvalVersion.version} review`}
                      onClick={() => void invoke("frameio_open_external_url", { url: versionShareUrl }).catch((err) => notify(String(err), "error"))}>
                      <Link2 size={15} aria-hidden="true" />
                    </button>
                    <CopyReviewLinkButton url={versionShareUrl} version={approvalVersion.version} onCopy={copyFrameIoShareLink} />
                  </div>}
                  {frameIoConfigured && versionFailed && versionError && <span className="version-delivery-message" title={versionError}>{versionError}</span>}
                </div>
              );
            })}
          </VersionHistory>
        </div>
      )}
      </ClientWorkspace>
  )}</ClientDetails>
  {showIssues && <ClientIssuesDialog clientName={label.name} issues={issues}
    onRefresh={() => refreshClients(projectRoot, true, true, true)} onClose={() => setShowIssues(false)} />}
  </Fragment>
              );
});

export default function App() {
  usePreventSpaceScroll();
  const backgroundActivities = useBackgroundActivities();
  const [screen] = useState<"home" | "sort">("sort");
  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestJobs,setIngestJobs]=useState(()=>new Map<string,NotificationActivity>());
  const ingestOperationBusy=ingestJobs.size>0;
  const trackIngest=useCallback((root:string,activity:NotificationActivity|null)=>{
    setIngestJobs(current=>{
      if(!activity&&!current.has(root))return current;
      const next=new Map(current);
      if(activity)next.set(root,activity);
      else next.delete(root);
      return next;
    });
  },[]);
  const [ingestProgress,setIngestProgress]=useState<IngestProgress|null>(null);
  const [ingestCopySession,setIngestCopySession]=useState<CopySession|null>(null);
  const [localIngestActive,setLocalIngestActive]=useState(false);
  const [sharedIngestActive,setSharedIngestActive]=useState(false);
  const [projectRoot, setProjectRoot] = useState<string>("");
  const [workspaceRoot, setWorkspaceRoot] = useState<string>("");
  const approvalPool = useApprovalPool(workspaceRoot);
  const computerNames=useComputerNames(workspaceRoot);
  const workspaceRootRef = useRef(workspaceRoot);
  const [workspaceDiscovery, setWorkspaceDiscovery] = useState<WorkspaceDiscovery | null>(null);
  const [workspaceConfig, setWorkspaceConfig] = useState<WorkspaceConfig | null>(null);
  const [workspaceSetupRequired, setWorkspaceSetupRequired] = useState(false);
  const [workspaceLocalMappings, setWorkspaceLocalMappings] = useState<Record<string, string>>({});
  const ingestOpenRef=useRef(ingestOpen);ingestOpenRef.current=ingestOpen;
  useEffect(() => {
    setIngestProgress(null);
    setIngestCopySession(null);
    setLocalIngestActive(false);
    setSharedIngestActive(false);
    if (!projectRoot) return;
    let leaseExpiry: number | undefined;
    const stop = ingestStatus.watch(projectRoot, (next, lease, session) => {
      setIngestCopySession(previous=>JSON.stringify(previous)===JSON.stringify(session)?previous:session);
      window.clearTimeout(leaseExpiry);
      setLocalIngestActive(Boolean(lease.locked&&lease.own&&!lease.stale));
      setSharedIngestActive(lease.locked&&!lease.stale);
      leaseExpiry=window.setTimeout(()=>{setLocalIngestActive(false);setSharedIngestActive(false);},180_000);
      setIngestProgress(current =>
        current?.project_root === next?.project_root && current?.phase === next?.phase
          && current?.source === next?.source && current?.completed === next?.completed
          && current?.total === next?.total && current?.bytes_copied===next?.bytes_copied && current?.file_size===next?.file_size ? current : next);
    });
    return () => { stop(); window.clearTimeout(leaseExpiry); };
  }, [projectRoot]);

  const [projectRoots, setProjectRoots] = useState<ProjectRootOption[]>([]);
  const [showProjectMenu, setShowProjectMenu] = useState(false);
  const [boardQuery, setBoardQuery] = useState("");
  const [videoTypeFilter, setVideoTypeFilter] = useState("");
  const [bookingFilter, setBookingFilter] = useState<Booking | null>(null);
  useEffect(() => {
    setVideoTypeFilter("");
    setBookingFilter(null);
  }, [projectRoot]);
  const [boardOpen, setBoardOpen] = useState(false);
  const [boardTarget, setBoardTarget] = useState<{root:string;path:string} | null>(null);
  const [showProjectCreate, setShowProjectCreate] = useState(false);
  const [projectShowCatalog, setProjectShowCatalog] = useState<ProjectShowCatalog | null>(null);
  const [projectCreateBusy, setProjectCreateBusy] = useState(false);
  const [projectCreateError, setProjectCreateError] = useState("");
  const [clientRows, setClients] = useState<ClientInfo[]>([]);
  const clients = useMemo(() => withVideoNumbers(clientRows), [clientRows]);
  const [pepperContextMenu, setPepperContextMenu] = useState<PepperContextMenu | null>(null);
  const [studioRequests, setStudioRequests] = useState<Record<string, number>>({});
  const [creatingStudioClients, setCreatingStudioClients] = useState<Set<string>>(() => new Set());
  const creatingStudioClientsRef = useRef(new Set<string>());
  const [expandedClients, setExpandedClients] = useState<Set<string>>(() => new Set());
  const [selectedVersionByClient, setSelectedVersionByClient] = useState<Record<string, string>>({});
  const [frameIoConfig, setFrameIoConfig] = useState({
    clientId: import.meta.env.VITE_FRAMEIO_CLIENT_ID ?? "",
    scopes: import.meta.env.VITE_FRAMEIO_SCOPES ?? "",
    accountId: import.meta.env.VITE_FRAMEIO_ACCOUNT_ID ?? "",
    projectId: import.meta.env.VITE_FRAMEIO_PROJECT_ID ?? "",
  });
  const frameIoReady = isFrameIoConfigured(frameIoConfig);
  const frameIoCredentialsReady = frameIoCredentialsConfigured(frameIoConfig);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [frameIoStorageSnapshot, setFrameIoStorageSnapshot] = useState<FrameIoStorageSnapshot | null>(null);
  const frameIoStorage = frameIoReady && frameIoStorageSnapshot?.accountId === frameIoConfig.accountId && frameIoStorageSnapshot?.clientId === frameIoConfig.clientId ? frameIoStorageSnapshot : null;
  const frameIoStorageRequestRef = useRef(0);
  const [frameIoStorageLoading, setFrameIoStorageLoading] = useState(false);
  const [frameIoStorageError, setFrameIoStorageError] = useState<string | null>(null);
  const [nasStorage, setNasStorage] = useState<NasStorage | null>(null);
  const [nasStoragePath, setNasStoragePath] = useState("");
  const [nasStorageLoading, setNasStorageLoading] = useState(false);
  const [nasStorageError, setNasStorageError] = useState<string | null>(null);
  const [frameIoAccounts, setFrameIoAccounts] = useState<FrameIoOption[]>([]);
  const [frameIoProjects, setFrameIoProjects] = useState<FrameIoOption[]>([]);
  const [frameIoLoadingChoices, setFrameIoLoadingChoices] = useState(false);
  const [frameIoSetupError, setFrameIoSetupError] = useState<string | null>(null);
  const [frameIoAuthBusy, setFrameIoAuthBusy] = useState(false);
  const [restreamStatus, setRestreamStatus] = useState<"connected"|"disconnected">("disconnected");
  const [restreamBusy, setRestreamBusy] = useState(false);
  const [restreamError, setRestreamError] = useState("");
  const [frameIoProgress, setFrameIoProgress] = useState<Record<string, FrameIoProgress>>({});
  const [frameIoBusyPath, setFrameIoBusyPath] = useState<string | null>(null);
  const [publishProgress, setPublishProgress] = useState<PublishProgress | null>(null);
  const [pendingFrameIoUpload, setPendingFrameIoUpload] = useState<{ path: string; clientKey: string; version: number; projectName: string; projectPath: string } | null>(null);
  const [pendingFrameIoRemoval, setPendingFrameIoRemoval] = useState<{ path: string; clientKey: string; productionProjectPath: string; version: number } | null>(null);
  const pendingFrameIoVersion = pendingFrameIoUpload?.version
    ?? pendingFrameIoUpload?.path.match(/_V(\d+)(?=[_.\s-]|$)/i)?.[1];
  const frameIoUploadDialogRef = useRef<HTMLDialogElement | null>(null);
  const frameIoRemoveDialogRef = useRef<HTMLDialogElement | null>(null);
  const approvalTimes = useApprovalTimes();
  const [clientSort, setClientSort] = useState<ClientSort>(() => ({
    column: savedOrder("pepper.clientSort", clientOrders, "recent"),
    direction: savedOrder<ClientSort["direction"]>("pepper.clientDirection", { asc: "", desc: "" }, "asc"),
  }));
  const [boardSort, setBoardSort] = useState<BoardOrder>(() => savedOrder("pepper.boardSort", boardOrders, "priority"));
  useEffect(() => {
    try {
      localStorage.setItem("pepper.clientSort", clientSort.column);
      localStorage.setItem("pepper.clientDirection", clientSort.direction);
      localStorage.setItem("pepper.boardSort", boardSort);
    } catch { /* Sorting still works for this session. */ }
  }, [clientSort, boardSort]);
  const [activePublishingClientPath, setPublishingClientPath] = useState<string | null>(null);
  const [clipPublishQueue, setClipPublishQueue] = useState<{clientPath:string;clip:ClientClip}[]>([]);
  const queuedClipPaths = useRef(new Set<string>());
  const processingClip = useRef(false);
  const publishingClientPath = activePublishingClientPath ?? clipPublishQueue[0]?.clientPath ?? null;
  const clipPublishStates = useMemo(() => Object.fromEntries(clipPublishQueue.map((job,index) =>
    [job.clip.path, index === 0 && activePublishingClientPath === job.clientPath ? "Publishing" : "Queued"]
  )) as Record<string, "Queued" | "Publishing">, [clipPublishQueue, activePublishingClientPath]);
  const [publishFailedClientPaths, setPublishFailedClientPaths] = useState<Set<string>>(new Set());
  const [pendingPromotion, setPendingPromotion] = useState<ClientInfo | null>(null);
  const [promotionClips, setPromotionClips] = useState<PromotionClip[]>([]);
  const [promotionClipSelection, setPromotionClipSelection] = useState<Set<string>>(new Set());
  const [promotionClipPreview, setPromotionClipPreview] = useState<string | null>(null);
  const [loadingClips, setLoadingClips] = useState(false);
  const [promotionError, setPromotionError] = useState("");
  const promotionDialogRef = useRef<HTMLDialogElement | null>(null);
  const pepperContextMenuRef = useRef<HTMLDivElement | null>(null);
  const openPepperContextMenu = (event: MouseEvent, title: string, items: PepperMenuItem[]) => {
    event.preventDefault();
    event.stopPropagation();
    setPepperContextMenu({ x: event.clientX, y: event.clientY, title, items });
  };
  useLayoutEffect(() => {
    const menu = pepperContextMenuRef.current;
    if (!pepperContextMenu || !menu) return;
    const position = () => {
      const { x, y } = pepperContextMenu;
      menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
    };
    position();
    menu.scrollTop = 0;
    menu.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [pepperContextMenu]);
  const copyFromContextMenu = (value: string, description: string) => {
    void writeText(value).then(() => notify(`${description} copied to clipboard.`, "success"))
      .catch((error) => notify(`Could not copy ${description.toLowerCase()}: ${String(error)}`, "error"));
  };
  useEffect(() => {
    if (!pepperContextMenu) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (!pepperContextMenuRef.current?.contains(event.target as Node)) setPepperContextMenu(null);
    };
    const closeOnKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPepperContextMenu(null);
    };
    window.addEventListener("pointerdown", closeOnPointerDown);
    window.addEventListener("keydown", closeOnKeyDown);
      return () => {
      window.removeEventListener("pointerdown", closeOnPointerDown);
      window.removeEventListener("keydown", closeOnKeyDown);
    };
  }, [pepperContextMenu]);
  useEffect(() => {
    if (!pendingPromotion) return;
    const live = clients.find(row => row.path === pendingPromotion.path);
    const original = approvalCandidate(pendingPromotion.path, pendingPromotion.export_status);
    if (!original || !live || approvalCandidate(live.path, live.export_status)?.key !== original.key) {
      setPendingPromotion(null);
      return;
    }
    if (!promotionDialogRef.current?.open) promotionDialogRef.current?.showModal();
  }, [pendingPromotion, clients]);
  useEffect(() => {
    if (!pendingPromotion) { setPromotionClips([]); setPromotionClipSelection(new Set()); setPromotionClipPreview(null);  setPromotionError(""); return; }
    let active=true;
    setLoadingClips(true);
    void invoke<PromotionClip[]>("list_client_clips",{clientPath:pendingPromotion.path}).then((clips)=>{
      if(!active)return; setPromotionClips(clips); setPromotionClipSelection(new Set(clips.map(clip=>clip.name))); setPromotionClipPreview(null);
    }).catch(()=>{if(active){setPromotionClips([]);setPromotionClipSelection(new Set());setPromotionClipPreview(null);}}).finally(()=>{if(active)setLoadingClips(false);});
    return()=>{active=false;};
  },[pendingPromotion?.path]);
  useEffect(() => {
    if (pendingFrameIoUpload && !frameIoUploadDialogRef.current?.open) {
      frameIoUploadDialogRef.current?.showModal();
    }
  }, [pendingFrameIoUpload]);
  useEffect(() => {
    if (pendingFrameIoRemoval && !frameIoRemoveDialogRef.current?.open) {
      frameIoRemoveDialogRef.current?.showModal();
    }
  }, [pendingFrameIoRemoval]);
  const [loading, setLoading] = useState(false);
  const [clientCacheLoadedRoot, setClientCacheLoadedRoot] = useState<string | null>(null);
  const [clientListRevealedRoot, setClientListRevealedRoot] = useState<string | null>(null);
  const [cachedClientNames, setCachedClientNames] = useState<Set<string>>(new Set());
  const [clientRefreshFailedRoot, setClientRefreshFailedRoot] = useState<string | null>(null);
  const [statsRefreshing, setStatsRefreshing] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ phase: "clients" | "exports"; completed: number; total: number } | null>(null);
  const [lastClientsCheckedAt, setLastClientsCheckedAt] = useState<Date | null>(null);
  const [search, setSearch] = useState("");
  const clientSearch = useRef<HTMLInputElement>(null);
  const [showNonClients, setShowNonClients] = useState(false);
  const [showProjectStats, setShowProjectStats] = useState(false);
  const [mode] = useState<string>("AUTO");
  const [progress, setProgress] = useState<SortProgress | null>(null);
  const [sortingClientPath, setSortingClientPath] = useState<string | null>(null);
  const [pendingClientDrops, setPendingClientDrops] = useState<Record<string, PendingClientDrop>>({});
  const pendingClientDropsRef = useRef<Record<string, PendingClientDrop>>({});
  const [busy, setBusy] = useState(false);
  const [lastSummary, setLastSummary] = useState<string>("");
  const [lastBatch, setLastBatch] = useState<UndoEntry[]>([]);
  const [showUndoConfirm, setShowUndoConfirm] = useState(false);
  const [showAdvancedMenu, setShowAdvancedMenu] = useState(false);
  const [advancedMode, setAdvancedMode] = useState(import.meta.env.DEV);
  const [advancedModeRequested, setAdvancedModeRequested] = useState(false);
  const [advancedPassword, setAdvancedPassword] = useState("");
  const [advancedPasswordError, setAdvancedPasswordError] = useState("");
  const [pinSaving, setPinSaving] = useState(false);
  const pinSavePendingRef = useRef(false);
  const [manualPublishedPaths, setManualPublishedPaths] = useState<Record<string, boolean>>({});
  const [suppressedStatusPaths, setSuppressedStatusPaths] = useState<Record<string, boolean>>({});
  const [newIdentity, setNewIdentity] = useState(() => identityFromName(""));
  const newClientName = companyLabel(newIdentity);
  const [identityClient,setIdentityClient]=useState<ClientInfo|null>(null);
  const [identityDraft,setIdentityDraft]=useState<ClientIdentity>(identityFromName(""));
  const [identitySaving,setIdentitySaving]=useState(false);
  const [identitySaveError,setIdentitySaveError]=useState("");
  const [namesOnly,setNamesOnly]=useState(false);
  const editClientIdentity=(client:ClientInfo, override=false)=>{setNamesOnly(override);setIdentityDraft(client.identity??identityFromName(parseClientLabel(client.name).name));setIdentityClient(client);setIdentitySaveError("");};
  const saveIdentity=async()=>{
    const issue=identityError(identityDraft);if(issue){setIdentitySaveError(issue);return;}
    if(!identityClient||identitySaving)return;setIdentitySaving(true);setIdentitySaveError("");
    try{await invoke(namesOnly ? "override_company_name" : "set_client_identity",{clientPath:identityClient.path,identity:identityDraft});await refreshClients(undefined,false);setIdentityClient(null);}
    catch(e){setIdentitySaveError(String(e));}finally{setIdentitySaving(false);}
  };
  const [newClientSponsored, setNewClientSponsored] = useState<boolean | null>(null);
  const [showNewClientForm, setShowNewClientForm] = useState(false);
  const [newClientType, setNewClientType] = useState<string>("exhibitor");
  const [creatingClient, setCreatingClient] = useState(false);
  const closeOperationActiveRef = useRef(false);
  const updateInProgressRef = useRef(false);
  closeOperationActiveRef.current = Boolean(approvalPool?.workers.some(w => w.status.workerId === approvalPool.workerId && w.status.jobId) || busy || publishingClientPath || frameIoBusyPath || creatingClient || ingestOperationBusy || localIngestActive || backgroundActivities.length > 0);
  useEffect(() => {
    let active = true;
    const handler = createCloseRequestHandler({
      shouldWarn: () => audioBusy() || closeOperationActiveRef.current || updateInProgressRef.current,
      confirmClose: async () => {
        const shouldClose = await confirm("An operation is still running. Closing Pepper may interrupt it. Close Pepper anyway?", { title: "Pepper is busy", kind: "warning" });
        return active && shouldClose;
      },
      onError: error => notify(`Could not confirm closing Pepper: ${String(error)}`, "error"),
    });
    const unlistenPromise = getCurrentWindow().onCloseRequested(handler);
    void unlistenPromise.catch(error => console.error("Could not register Pepper close handler", error));
    return () => { active = false; void unlistenPromise.then(unlisten => unlisten()).catch(() => {}); };
  }, []);

  useEffect(() => {
    const pending = listen<PublishProgress>("publish-progress", (event) => setPublishProgress(event.payload));
    return () => { pending.then((unlisten) => unlisten()).catch(() => undefined); };
  }, []);
  const [huddleTemplate, setHuddleTemplate] = useState<HuddleTemplate>("VIDEO_CALL");
  const projectRootRef = useRef(projectRoot);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  useClientScrollPosition(tableScrollRef, expandedClients.values().next().value as string | undefined, JSON.stringify([videoTypeFilter, bookingFilter]), boardOpen);
  const [dragTarget, setDragTarget] = useState<string | null>(null);
  const [dragKinds, setDragKinds] = useState<string[] | null>(null);
  const dragSessionRef = useRef(0);
  const nativeDragEventRef = useRef(0);
  const hoverClientRef = useRef<string | null>(null);
  const clientsRef = useRef<ClientInfo[]>([]);
  clientsRef.current = clients;
  const cachedClientNamesRef = useRef(new Set<string>());
  const clientCacheSaveTimerRef = useRef<number | null>(null);
  const sortableClientsRef = useRef<ClientInfo[]>([]);
  const busyRef = useRef(false);
  const pendingRefreshRef = useRef(false);
  const clientsScansInFlightRef = useRef(0);
  const clientsScanSequenceRef = useRef(0);
  const approvalProgressPollInFlightRef = useRef(false);
  const approvalProgressActiveRef = useRef(new Set<string>());
  const approvalProgressRefreshPendingRef = useRef(new Set<string>());
  const approvalProgressCompletionPendingRef = useRef(new Set<string>());
  const scanProgressVisibleRef = useRef(false);
  const watcherRefreshTimerRef = useRef<number | null>(null);
  const watcherRefreshPendingRef = useRef(false);
  const watcherRefreshAllRef = useRef(false);
  const watcherChangedClientsRef = useRef(new Set<string>());
  const lastWatcherRefreshAtRef = useRef(0);
  const [debugPoint, setDebugPoint] = useState<{ x: number; y: number } | null>(null);
  const [debugInfo, setDebugInfo] = useState<{
    physical: { x: number; y: number };
    logical: { x: number; y: number };
    client: { x: number; y: number } | null;
  } | null>(null);
  const [{ history: notificationHistory, open: showNotificationMenu, preview }, setNotifications] = useState(() => ({
    history: readNotificationHistory(), open: false, preview: null as NotificationEntry | null,
  }));
  const unreadNotificationCount = notificationHistory.filter((entry) => entry.unread).length;
  const localWorkspace = nasStoragePath === workspaceRoot && nasStorage?.network === false;
  const networkWorkspace = nasStoragePath === workspaceRoot && nasStorage?.network === true;
  const lowStorageWarnings = [
    networkWorkspace && nasStorage.available_bytes <= 1024 ** 4
      ? `NAS storage is low: ${formatStorage(nasStorage.available_bytes)} free (warning threshold: 1 TB).`
      : null,
    frameIoReady && frameIoStorage && frameIoStorage.limitBytes - frameIoStorage.usedBytes <= 10 * 1024 ** 3
      ? `Frame.io storage is low: ${formatStorage(Math.max(0, frameIoStorage.limitBytes - frameIoStorage.usedBytes))} free (warning threshold: 10 GB).`
      : null,
  ].filter((warning): warning is string => Boolean(warning));
  const notificationCenterRef = useRef<HTMLDivElement | null>(null);

  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [copiedDebug, setCopiedDebug] = useState(false);
  const debugHideTimeoutRef = useRef<number | null>(null);
  const initialUpdateCheckRef = useRef(false);
  const lastDebugRef = useRef<{
    physical: { x: number; y: number };
    logical: { x: number; y: number };
    client: { x: number; y: number } | null;
  } | null>(null);
  const lastCursorRef = useRef<{ x: number; y: number } | null>(null);
  const lastLogTsRef = useRef(0);
  const [dragActive, setDragActive] = useState(false);
  const [checkingForUpdates, setCheckingForUpdates] = useState(false);
  const [settingsUpdateStatus, setSettingsUpdateStatus] = useState("");
  const [pendingUpdate, setPendingUpdate] = useState<PepperUpdate | null>(null);

  const dismissUpdate = () => {
    if (updateInProgressRef.current) return;
    void pendingUpdate?.close().catch(err => console.warn("Could not release update", err));
    setPendingUpdate(null);
  };

  const checkForUpdates = async (showResult = true) => {
    if (checkingForUpdates || pendingUpdate || updateInProgressRef.current) return;
    setCheckingForUpdates(true);
    if (showResult) setSettingsUpdateStatus("");
    try {
      const update = import.meta.env.DEV
        ? (await import("./components/devUpdate")).createDevUpdate()
        : prepareUpdate(await check());
      if (!update) {
        if (showResult) {
          setSettingsUpdateStatus("Pepper is up to date.");
          notify("Pepper is up to date.", "info");
        }
        return;
      }

      setShowAdvancedMenu(false);
      setPendingUpdate(update);
    } catch (err) {
      // Update failures should never prevent Pepper from opening or working offline.
      const errorMessage = err instanceof Error ? err.message : String(err);
      const noReleasePublished = /404|not found/i.test(errorMessage);
      if (noReleasePublished) {
        console.info("No GitHub release has been published yet.");
      } else {
        console.warn("Update check failed", err);
      }
      if (showResult) {
        setSettingsUpdateStatus(noReleasePublished ? "No Pepper release has been published yet." : "Could not check for updates. Try again.");
        notify(
          noReleasePublished
            ? "No Pepper release has been published yet."
            : "Could not check for updates.",
          noReleasePublished ? "info" : "error",
        );
      }
    } finally {
      setCheckingForUpdates(false);
    }
  };

  useEffect(() => {
    if (initialUpdateCheckRef.current) return;
    initialUpdateCheckRef.current = true;
    void checkForUpdates(false);
  }, []);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    const applySize = async () => {
      try {
        if (screen === "sort") {
          await appWindow.setSize(new LogicalSize(560, 520));
          await appWindow.setMinSize(new LogicalSize(520, 480));
        } else {
          await appWindow.setSize(new LogicalSize(1024, 700));
          await appWindow.setMinSize(new LogicalSize(900, 600));
        }
      } catch (err) {
        console.error(err);
      }
    };
    applySize();
  }, [screen]);

  useEffect(() => {
    const loadConfig = async () => {
      void invoke<ProjectShowCatalog>("get_project_show_catalog")
        .then((catalog) => {
          const sortedCatalog = { ...catalog, shows: alphabetizeProjectShows(catalog.shows) };
          setProjectShowCatalog(sortedCatalog);
        })
        .catch((err) => setProjectCreateError(`Could not load the local show list: ${String(err)}`));
      await CONFIG_STORE.init();
      const savedRoot = await CONFIG_STORE.get<string>("projectRoot");
      const savedWorkspaceRoot = await CONFIG_STORE.get<string>("workspaceRoot");
      const savedShowNonClients = await CONFIG_STORE.get<boolean>("showNonClients");
      const savedShowProjectStats = await CONFIG_STORE.get<boolean>("showProjectStats");
      const savedMode = await CONFIG_STORE.get<string>("lastMode");
      const savedAlwaysOnTop = await CONFIG_STORE.get<boolean>("alwaysOnTop");
      const savedFrameIo = await CONFIG_STORE.get<typeof frameIoConfig>("frameIoConfig");
      const savedPins = await CONFIG_STORE.get<Record<string, boolean>>("pinnedClients");
      if (savedPins && typeof savedPins === "object" && !Array.isArray(savedPins)) {
        const remainingPins: Record<string, boolean> = {};
        for (const [clientPath, pinned] of Object.entries(savedPins)) {
          if (pinned !== true) continue;
          try {
            await invoke("set_client_pinned", { clientPath, pinned: true, onlyIfUnset: true });
          } catch (error) {
            remainingPins[clientPath] = true;
            console.warn("Could not migrate local client pin", error);
          }
        }
        await saveConfigValue("pinnedClients", remainingPins);
      }
      const savedManualPublished = await CONFIG_STORE.get<Record<string, boolean>>("manualPublishedClients");
      if (savedManualPublished && typeof savedManualPublished === "object") setManualPublishedPaths(savedManualPublished);
      const savedSuppressedStatus = await CONFIG_STORE.get<Record<string, boolean>>("suppressedClientStatusWarnings");
      if (savedSuppressedStatus && typeof savedSuppressedStatus === "object") setSuppressedStatusPaths(savedSuppressedStatus);
      if (savedFrameIo) setFrameIoConfig({
        clientId: savedFrameIo.clientId ?? import.meta.env.VITE_FRAMEIO_CLIENT_ID ?? "",
        scopes: savedFrameIo.scopes ?? import.meta.env.VITE_FRAMEIO_SCOPES ?? "",
        accountId: savedFrameIo.accountId ?? import.meta.env.VITE_FRAMEIO_ACCOUNT_ID ?? "",
        projectId: savedFrameIo.projectId ?? import.meta.env.VITE_FRAMEIO_PROJECT_ID ?? "",
      });
      const savedFrameIoClientId = savedFrameIo?.clientId ?? import.meta.env.VITE_FRAMEIO_CLIENT_ID ?? "";
      const savedFrameIoAccountId = savedFrameIo?.accountId ?? import.meta.env.VITE_FRAMEIO_ACCOUNT_ID ?? "";
      const savedFrameIoStartupConfig = {
        clientId: savedFrameIoClientId,
        scopes: savedFrameIo?.scopes ?? import.meta.env.VITE_FRAMEIO_SCOPES ?? "",
        accountId: savedFrameIoAccountId,
        projectId: savedFrameIo?.projectId ?? import.meta.env.VITE_FRAMEIO_PROJECT_ID ?? "",
      };
      const savedStorage = await CONFIG_STORE.get<FrameIoStorageSnapshot>("frameIoStorageSnapshot").catch(() => null);
      if (isFrameIoConfigured(savedFrameIoStartupConfig)
        && savedStorage?.accountId === savedFrameIoAccountId && savedStorage?.clientId === savedFrameIoClientId
        && Number.isFinite(savedStorage.usedBytes) && savedStorage.usedBytes >= 0
        && Number.isFinite(savedStorage.limitBytes) && savedStorage.limitBytes >= 0) {
        setFrameIoStorageSnapshot(savedStorage);
      }
      if (isFrameIoConfigured(savedFrameIoStartupConfig)) {
        void invoke<FrameIoOption[]>("frameio_list_accounts", { clientId: savedFrameIoClientId })
          .then((accounts) => {
            setFrameIoAccounts(accounts);
            return invoke<FrameIoOption[]>("frameio_list_projects", { clientId: savedFrameIoClientId, accountId: savedFrameIoAccountId });
          })
          .then((projects) => setFrameIoProjects(projects))
          .catch((err) => console.warn("Frame.io destination verification is unavailable", err));
      }
      const migratedRoots = (await CONFIG_STORE.get<string[]>("legacyFinalMigrationRoots")) ?? [];
      const defaultWorkspaceRoot = await invoke<string>("default_workspace_root").catch(() => "");
      const legacyParent = typeof savedRoot === "string" ? savedRoot.replace(/[\\/][^\\/]+$/, "") : "";
      const workspaceRootValue = typeof savedWorkspaceRoot === "string" && savedWorkspaceRoot
        ? savedWorkspaceRoot
        : legacyParent || defaultWorkspaceRoot;
      setWorkspaceRoot(workspaceRootValue);
      workspaceRootRef.current = workspaceRootValue;
      if (workspaceRootValue && workspaceRootValue !== savedWorkspaceRoot) {
        await CONFIG_STORE.set("workspaceRoot", workspaceRootValue);
        await CONFIG_STORE.save();
      }
      const projectRootsPromise = invoke<ProjectRootOption[]>("list_project_roots", { workspaceRoot: workspaceRootValue })
        .then((roots) => { setProjectRoots(roots); return roots; })
        .catch((err) => {
          console.error("Unable to load project folders", err);
          notifyError(`Unable to load project folders: ${String(err)}`);
          return null;
        });
      const workspaceStatePromise = invoke<WorkspaceDiscovery>("workspace_discover", { root: workspaceRootValue })
        .catch((err) => ({ status: "unavailable", root: workspaceRootValue, config: null, writable: false, message: String(err), lock: null } as WorkspaceDiscovery));
      const [discovery, cachedWorkspace] = await Promise.all([
        workspaceStatePromise,
        CONFIG_STORE.get<WorkspaceConfig>(`workspaceCache:${workspaceRootValue.toLowerCase()}`).catch(() => null),
      ]);
      setWorkspaceDiscovery(discovery);
      if (discovery.status === "valid" && discovery.config) {
        setWorkspaceConfig(discovery.config);
        setProjectShowCatalog({ path: "Shared workspace", shows: discovery.config.projectShowNames.map((name) => ({ name })) });
        setWorkspaceSetupRequired(false);
        await CONFIG_STORE.set(`workspaceCache:${workspaceRootValue.toLowerCase()}`, discovery.config);
        const mappings = await CONFIG_STORE.get<Record<string, string>>(`workspaceResourceMappings:${discovery.config.workspaceId}`).catch(() => ({}));
        setWorkspaceLocalMappings(mappings ?? {});
      } else if (discovery.status === "absent") {
        setWorkspaceConfig(null);
        setWorkspaceSetupRequired(true);
        setShowAdvancedMenu(true);
        setSettingsSection("workspace");
      } else {
        setWorkspaceConfig(cachedWorkspace ?? null);
        setWorkspaceSetupRequired(false);
        if (cachedWorkspace) {
          const mappings = await CONFIG_STORE.get<Record<string, string>>(`workspaceResourceMappings:${cachedWorkspace.workspaceId}`).catch(() => ({}));
          setWorkspaceLocalMappings(mappings ?? {});
        }
        notifyError(discovery.message ?? "Workspace settings are unavailable.");
      }
      const roots = await projectRootsPromise;
      const savedRootValue = typeof savedRoot === "string" ? savedRoot : "";
      const savedRootPath = savedRootValue.replace(/[\\/]+$/, "").toLowerCase();
      const savedRootParts = savedRootValue.split(/[\\/]/).filter(Boolean);
      const savedProjectName = savedRootParts[savedRootParts.length - 1]?.toLowerCase();
      const matchingRoot = roots?.find((project) => project.path.replace(/[\\/]+$/, "").toLowerCase() === savedRootPath)
        ?? roots?.find((project) => project.name.toLowerCase() === savedProjectName);
      // Preserve a saved selection if it is absent from enumeration. It may be
      // temporarily unavailable or renamed, and choosing another project
      // silently could expose the wrong project as the active workspace.
      const startupRoot = roots === null
        ? savedRootValue
        : matchingRoot?.path ?? (savedRootValue.startsWith(workspaceRootValue) ? savedRootValue : roots[0]?.path || "");
      if (roots !== null && savedRootValue && !matchingRoot) {
        notifyError("The saved project folder is unavailable. Pepper kept the saved selection; reconnect it or choose another project.");
      }
      if (roots !== null && startupRoot !== savedRoot) {
        await saveConfigValue("projectRoot", startupRoot);
      }

      if (startupRoot) {
        setProjectRoot(startupRoot);
        projectRootRef.current = startupRoot;
        setLoading(true);
        setScanProgress({ phase: "clients", completed: 0, total: 0 });
        scanProgressVisibleRef.current = true;
        await loadClientCache(startupRoot);
      }
      if (typeof savedShowNonClients === "boolean") {
        setShowNonClients(savedShowNonClients);
      }
      setShowProjectStats(savedShowProjectStats === true);
      if (typeof savedMode === "string" && savedMode !== "AUTO") {
        await CONFIG_STORE.set("lastMode", "AUTO");
      }
      if (typeof savedAlwaysOnTop === "boolean") {
        setAlwaysOnTop(savedAlwaysOnTop);
        getCurrentWindow()
          .setAlwaysOnTop(savedAlwaysOnTop)
          .catch(() => undefined);
      }

      if (startupRoot) {
        await unlistenClientScanPromise;
        if (!migratedRoots.includes(startupRoot)) {
          try {
            const count = await invoke<number>("migrate_project_finals", { projectRoot: startupRoot });
            await CONFIG_STORE.set("legacyFinalMigrationRoots", [...migratedRoots, startupRoot]);
            if (count > 0) console.info(`Marked ${count} existing FINAL files as published.`);
          } catch (error) {
            console.error("Could not migrate existing FINAL status", error);
          }
        }
        await refreshClients(startupRoot);
      }
    };

    const unlistenPromise = listen<SortProgress>("sort-progress", (event) => {
      setProgress(event.payload);
    });
    const unlistenClientScanPromise = listen<ClientScanProgress>("clients-scan-progress", (event) => {
      const scan = event.payload;
      if (scan.scan_id !== clientsScanSequenceRef.current || scan.project_root !== projectRootRef.current) return;

      if (scan.phase === "clients") {
        if (scanProgressVisibleRef.current) {
          setScanProgress({ phase: "clients", completed: scan.completed, total: scan.total });
        }
        const confirmedNonClients = new Set(scan.clients
          .filter((client) => client.status === "Not a client")
          .map((client) => client.name));
        if (confirmedNonClients.size) {
          const remainingCachedNames = new Set(cachedClientNamesRef.current);
          confirmedNonClients.forEach((name) => remainingCachedNames.delete(name));
          cachedClientNamesRef.current = remainingCachedNames;
          setCachedClientNames(remainingCachedNames);
        }
        const preserveCacheDuringReset = scan.reset && cachedClientNamesRef.current.size > 0;
        setClients((current) => {
          const existing = new Map(current.map((client) => [client.name, client]));
          const incoming = scan.clients.map((client) => {
            const prior = existing.get(client.name);
            const isCached = cachedClientNamesRef.current.has(client.name);
            return {
              ...(prior ?? {}),
              ...client,
              cachePublished: prior?.cachePublished ?? (prior ? isFinalised(prior) : isFinalised(client)),
              export_status: isCached ? client.export_status : prior?.export_status ?? client.export_status,
              exportStatusLoading: isCached || scan.reset || !prior
                ? client.status !== "Not a client"
                : prior.exportStatusLoading ?? false,
            };
          });
          if (scan.reset && !preserveCacheDuringReset) return incoming;
          const received = new Set(incoming.map((client) => client.name));
          return [...current.filter((client) => !received.has(client.name)), ...incoming];
        });
      } else if (scan.phase === "exports") {
        setClientListRevealedRoot(scan.project_root);
        for (const update of scan.export_updates) {
          if (!approvalProgressCompletionPendingRef.current.has(update.name)) continue;
          const latestSourceStem = update.export_status.latest_filename?.replace(/\.[^.]+$/, "");
          const expectedApprovalFilename = latestSourceStem
            ? `${latestSourceStem}_APPROVAL_1080p_WM_TC.mp4`.toLowerCase()
            : null;
          const completedApproval = expectedApprovalFilename
            ? update.export_status.approval_versions.find(
              (version) => version.filename.toLowerCase() === expectedApprovalFilename,
            )
            : undefined;
          if (update.export_status.approval_ready && completedApproval) {
            setSelectedVersionByClient((current) => ({
              ...current,
              [update.name]: completedApproval.relative_path,
            }));
          }
          approvalProgressCompletionPendingRef.current.delete(update.name);
        }
        const refreshedNames = new Set(scan.export_updates.map((item) => item.name));
        if (refreshedNames.size) {
          const remainingCachedNames = new Set(cachedClientNamesRef.current);
          refreshedNames.forEach((name) => remainingCachedNames.delete(name));
          cachedClientNamesRef.current = remainingCachedNames;
          setCachedClientNames(remainingCachedNames);
        }
        if (scanProgressVisibleRef.current) {
          setScanProgress({ phase: "exports", completed: scan.completed, total: scan.total });
        }
        setClients((current) => {
          let changed = false;
          const next = current.map((client) => {
          const update = scan.export_updates.find((item) => item.name === client.name);
          if (!update) return client;
          const keepProgress = approvalProgressActiveRef.current.has(client.name);
          const exportStatus = keepProgress
            ? {
              ...update.export_status,
              approval_in_progress: true,
              approval_progress_phase: client.export_status.approval_progress_phase
                ?? update.export_status.approval_progress_phase
                ?? "Waiting for approval",
              approval_progress_version: client.export_status.approval_progress_version
                ?? update.export_status.approval_progress_version,
            }
            : update.export_status;
          const unchanged = JSON.stringify(client.export_status) === JSON.stringify(exportStatus);
          if (unchanged && !client.exportStatusLoading) return client;
          changed = true;
          return { ...client, export_status: exportStatus, exportStatusLoading: false };
          });
          return changed ? next : current;
        });
      } else {
        setClientListRevealedRoot(scan.project_root);
        cachedClientNamesRef.current = new Set();
        setCachedClientNames(new Set());
        const currentNames = new Set(scan.client_names);
        if (scan.partial) {
          if (scan.removed_names.length) {
            const removedNames = new Set(scan.removed_names);
            setClients((current) => current
              .filter((client) => !removedNames.has(client.name))
              .map(({ cachePublished: _cachePublished, cachePublishedDividerBefore: _divider, cacheOrder: _order, ...client }) => client));
          } else {
            setClients((current) => current.map(({ cachePublished: _cachePublished, cachePublishedDividerBefore: _divider, cacheOrder: _order, ...client }) => client));
          }
        } else {
          setClients((current) => current
            .filter((client) => currentNames.has(client.name))
            .map(({ cachePublished: _cachePublished, cachePublishedDividerBefore: _divider, cacheOrder: _order, ...client }) => client));
        }
        setScanProgress(null);
        scanProgressVisibleRef.current = false;
      }
    });
    const unlistenClientsPromise = listen<ClientsChanged>("clients-changed", (event) => {
      const root = projectRootRef.current;
      if (!root || event.payload.project_root !== root) return;
      if (event.payload.all_clients) {
        watcherRefreshAllRef.current = true;
        watcherChangedClientsRef.current.clear();
      } else if (!watcherRefreshAllRef.current) {
        event.payload.client_names.forEach((name) => watcherChangedClientsRef.current.add(name));
      }
      if (!watcherRefreshAllRef.current && watcherChangedClientsRef.current.size === 0) return;
      if (busyRef.current) {
        pendingRefreshRef.current = true;
        return;
      }
      if (watcherRefreshTimerRef.current !== null) {
        window.clearTimeout(watcherRefreshTimerRef.current);
      }
      const elapsed = Date.now() - lastWatcherRefreshAtRef.current;
      const delay = Math.max(1_000, 5_000 - elapsed);
      watcherRefreshTimerRef.current = window.setTimeout(() => {
        watcherRefreshTimerRef.current = null;
        if (root !== projectRootRef.current) return;
        if (busyRef.current) {
          pendingRefreshRef.current = true;
          return;
        }
        if (clientsScansInFlightRef.current > 0) {
          watcherRefreshPendingRef.current = true;
          return;
        }
        lastWatcherRefreshAtRef.current = Date.now();
        const clientNames = watcherRefreshAllRef.current
          ? undefined
          : Array.from(watcherChangedClientsRef.current);
        watcherRefreshAllRef.current = false;
        watcherChangedClientsRef.current.clear();
        refreshClients(root, false, false, false, clientNames).catch(console.error);
      }, delay);
    });

    loadConfig().catch(console.error);

    return () => {
      unlistenPromise.then((unlisten) => unlisten()).catch(() => undefined);
      unlistenClientScanPromise.then((unlisten) => unlisten()).catch(() => undefined);
      unlistenClientsPromise.then((unlisten) => unlisten()).catch(() => undefined);
      if (watcherRefreshTimerRef.current !== null) {
        window.clearTimeout(watcherRefreshTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const pending = listen<FrameIoProgress>("frameio-upload-progress", (event) => {
      setFrameIoProgress((current) => ({ ...current, [event.payload.approval_path]: event.payload }));
    });
    return () => { pending.then((unlisten) => unlisten()).catch(() => undefined); };
  }, []);

  const saveFrameIoConfig = async (next: typeof frameIoConfig) => {
    if (next.accountId !== frameIoConfig.accountId || next.projectId !== frameIoConfig.projectId) {
      setFrameIoProgress({});
    }
    setFrameIoConfig(next);
    await CONFIG_STORE.set("frameIoConfig", next);
    await CONFIG_STORE.save();
  };

  const loadFrameIoStorage = async (accountId = frameIoConfig.accountId) => {
    const request = ++frameIoStorageRequestRef.current;
    if (!accountId || !frameIoConfig.clientId) {
      setFrameIoStorageError(null);
      setFrameIoStorageLoading(false);
      return;
    }
    if (!frameIoCredentialsConfigured(frameIoConfig)) {
      setFrameIoStorageError(null);
      setFrameIoStorageLoading(false);
      return;
    }
    setFrameIoStorageLoading(true);
    setFrameIoStorageError(null);
    try {
      const storage = await invoke<FrameIoStorage>("frameio_get_storage", { clientId: frameIoConfig.clientId, accountId });
      if (request !== frameIoStorageRequestRef.current) return;
      const snapshot = { ...storage, accountId, clientId: frameIoConfig.clientId };
      setFrameIoStorageSnapshot(snapshot);
      // Cache failures must not discard a successful refresh.
      void CONFIG_STORE.set("frameIoStorageSnapshot", snapshot).then(() => CONFIG_STORE.save()).catch(() => undefined);
    } catch (err) {
      if (request === frameIoStorageRequestRef.current) setFrameIoStorageError(String(err));
    } finally {
      if (request === frameIoStorageRequestRef.current) setFrameIoStorageLoading(false);
    }
  };

  const loadFrameIoChoices = async () => {
    if (!frameIoCredentialsConfigured(frameIoConfig)) {
      setFrameIoAccounts([]);
      setFrameIoProjects([]);
      setFrameIoSetupError(null);
      setFrameIoLoadingChoices(false);
      return;
    }
    setFrameIoLoadingChoices(true);
    setFrameIoSetupError(null);
    try {
      const accounts = await invoke<FrameIoOption[]>("frameio_list_accounts", { clientId: frameIoConfig.clientId });
      setFrameIoAccounts(accounts);
      if (frameIoConfig.accountId) {
        const [projects] = await Promise.all([
          invoke<FrameIoOption[]>("frameio_list_projects", { clientId: frameIoConfig.clientId, accountId: frameIoConfig.accountId }),
          loadFrameIoStorage(frameIoConfig.accountId),
        ]);
        setFrameIoProjects(projects);
      } else {
        setFrameIoProjects([]);
      }
    } catch (err) {
      setFrameIoSetupError(String(err));
      throw err;
    } finally {
      setFrameIoLoadingChoices(false);
    }
  };

  const selectFrameIoAccount = async (accountId: string) => {
    setFrameIoProjects([]);
    await saveFrameIoConfig({ ...frameIoConfig, accountId, projectId: "" });
    if (!accountId || !frameIoCredentialsConfigured(frameIoConfig)) return;
    setFrameIoLoadingChoices(true);
    setFrameIoSetupError(null);
    try {
      const projects = await invoke<FrameIoOption[]>("frameio_list_projects", { clientId: frameIoConfig.clientId, accountId });
      setFrameIoProjects(projects);
      await loadFrameIoStorage(accountId);
    } catch (err) {
      setFrameIoSetupError(String(err));
    } finally {
      setFrameIoLoadingChoices(false);
    }
  };

  const loadNasStorage = async (path = workspaceRoot) => {
    if (!path) {
      setNasStorage(null);
      setNasStoragePath("");
      setNasStorageError("Choose a workspace to check storage.");
      return;
    }
    setNasStorageLoading(true);
    setNasStorageError(null);
    try {
      const storage = await invoke<NasStorage>("nas_get_storage", { path });
      if (workspaceRootRef.current !== path) return;
      setNasStorage(storage);
      setNasStoragePath(path);
    } catch (error) {
      if (workspaceRootRef.current !== path) return;
      setNasStorage(null);
      setNasStoragePath(path);
      setNasStorageError(`Workspace storage is unavailable: ${String(error)}`);
    } finally {
      if (workspaceRootRef.current === path) setNasStorageLoading(false);
    }
  };

  useEffect(() => {
    if (workspaceRoot) void loadNasStorage(workspaceRoot);
    if (frameIoReady) void loadFrameIoStorage(frameIoConfig.accountId);
    const timer = window.setInterval(() => {
      if (workspaceRoot) void loadNasStorage(workspaceRoot);
      if (frameIoReady) void loadFrameIoStorage(frameIoConfig.accountId);
    }, 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [workspaceRoot, frameIoReady, frameIoConfig.accountId]);

  const openFrameIoSettings = () => {
    setSettingsSection("integrations");
    setShowAdvancedMenu(true);
    void loadNasStorage();
    void invoke<"connected"|"disconnected">("restream_connection_status").then(setRestreamStatus).catch(()=>{});
    if (frameIoCredentialsReady) void loadFrameIoChoices().catch(() => undefined);
  };
  useEffect(() => {
    const open = () => openFrameIoSettings();
    window.addEventListener('pepper-open-restream-settings', open);
    return () => window.removeEventListener('pepper-open-restream-settings', open);
  }, [frameIoCredentialsReady]);

  const connectRestream = async () => {
    setRestreamBusy(true); setRestreamError("");
    try {
      const url = await invoke<string>("restream_start_auth");
      await openUrl(url);
      await invoke("restream_finish_auth");
      setRestreamStatus("connected");
      notify("Restream connected on this computer.", "success");
    } catch (error) { await invoke("restream_cancel_auth").catch(()=>undefined); setRestreamError(String(error)); }
    finally { setRestreamBusy(false); }
  };

  const connectFrameIo = async () => {
    if (!frameIoCredentialsConfigured(frameIoConfig)) return;
    setFrameIoAuthBusy(true);
    try {
      const authUrl = await invoke<string>("frameio_start_auth", { clientId: frameIoConfig.clientId, scopes: frameIoConfig.scopes });
      await invoke("frameio_open_external_url", { url: authUrl });
      notify("Complete Adobe sign-in in your browser. Pepper will wait for the callback.", "info");
      await invoke("frameio_finish_auth");
      await loadFrameIoChoices();
      notify("Adobe connected for Frame.io uploads.", "success");
    } catch (err) {
      await invoke("frameio_cancel_auth").catch(() => undefined);
      if (!String(err).toLowerCase().includes("cancelled")) notify(String(err), "error");
    } finally { setFrameIoAuthBusy(false); }
  };

  const cancelFrameIoAuth = async () => {
    await invoke("frameio_cancel_auth").catch(() => undefined);
    notify("Adobe sign-in cancelled.", "info");
  };

  const uploadApprovalToFrameIo = async (path: string, clientKey: string, productionProjectName: string, productionProjectPath: string) => {
    if (!isFrameIoConfigured(frameIoConfig)) return;
    setFrameIoBusyPath(path);
    setFrameIoProgress((current) => ({ ...current, [path]: { approval_path: path, state: "preparing", uploaded: 0, total: 0, message: null, share_url: null } }));
    try {
      const result = await invoke<FrameIoRecord & { share_url: string | null }>("frameio_upload", {
        approvalPath: path, clientId: frameIoConfig.clientId, accountId: frameIoConfig.accountId,
        projectId: frameIoConfig.projectId,
        productionProjectPath, productionProjectName, clientKey,
      });
      setFrameIoProgress((current) => ({ ...current, [path]: { approval_path: path, state: result.state, uploaded: 1, total: 1, message: null, share_url: result.share_url } }));
      notify("Frame.io share link saved beside the approval copy on the NAS. Downloads are enabled on this plan.", "success");
    } catch (err) {
      const message = String(err);
      const uploadCompletedPrefix = "FRAMEIO_VIDEO_UPLOADED_SHARE_FAILED:";
      if (message.includes(uploadCompletedPrefix)) {
        const detail = message.slice(message.indexOf(uploadCompletedPrefix) + uploadCompletedPrefix.length).trim();
        setFrameIoProgress((current) => ({ ...current, [path]: { approval_path: path, state: "share_needs_reconciliation", uploaded: 1, total: 1, message: `Video uploaded; share link needs retry. ${detail}`, share_url: null } }));
        notify(`Video uploaded; the review link still needs verification. Use Send for review again to retry without uploading the video again. ${detail}`, "error");
      } else {
        notify(message, "error");
      }
    }
    finally {
      setFrameIoBusyPath(null);
      // The link is already saved and visible; NAS reconciliation must not
      // keep the upload spinner running or scan unrelated client folders.
      if (projectRootRef.current === productionProjectPath) {
        void refreshClients(productionProjectPath, false, false, false, [clientKey]).catch(console.error);
      }
    }
  };

  const copyFrameIoShareLink = async (url: string) => {
    try {
      await writeText(url);
      return true;
    } catch (err) {
      notify(`Could not copy Frame.io share link: ${String(err)}`, "error");
      return false;
    }
  };

  const removeFrameIoUpload = (path: string, clientKey: string, productionProjectPath: string, version: number) => {
    if (frameIoBusyPath === path) return;
    setPendingFrameIoRemoval({ path, clientKey, productionProjectPath, version });
  };

  const confirmRemoveFrameIoUpload = async () => {
    const removal = pendingFrameIoRemoval;
    if (!removal || frameIoBusyPath === removal.path) return;
    if (!isFrameIoConfigured(frameIoConfig)) {
      setPendingFrameIoRemoval(null);
      return;
    }
    setPendingFrameIoRemoval(null);
    const { path, clientKey, productionProjectPath } = removal;
    setFrameIoBusyPath(path);
    try {
      await invoke("frameio_remove_upload", {
        approvalPath: path,
        clientId: frameIoConfig.clientId,
        accountId: frameIoConfig.accountId,
        projectId: frameIoConfig.projectId,
        productionProjectPath,
      });
      setFrameIoProgress((current) => ({ ...current, [path]: { approval_path: path, state: "removed", uploaded: 0, total: 0, message: null, share_url: null } }));
      notify("Uploaded version removed from Frame.io. The local approval copy is unchanged.", "success");
    } catch (error) {
      notify(String(error), "error");
    } finally {
      setFrameIoBusyPath(null);
      if (projectRootRef.current === productionProjectPath) {
        void refreshClients(productionProjectPath, false, false, false, [clientKey]).catch(console.error);
      }
    }
  };

  function notify(message: string, tone: NotificationEntry["tone"] = "info") {
    const id = crypto.randomUUID();
    const createdAt = Date.now();
    setNotifications(current => {
      const entry = { id, createdAt, message, tone, unread: !current.open };
      return { ...current, history: [entry, ...current.history].slice(0, 100), preview: current.open ? null : entry };
    });
  }

  function notifyError(message: string) {
    notify(message, "error");
  }

  function setShowNotificationMenu(open: boolean) {
    setNotifications(current => ({
      open, preview: null,
      history: open ? current.history.map(entry => ({ ...entry, unread: false })) : current.history,
    }));
  }

  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(() => {
      setNotifications(current => current.preview === preview ? { ...current, preview: null } : current);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [preview]);

  const activeNotifications: NotificationActivity[] = [...backgroundActivities];
  const clientContext = (path: string) => parseClientLabel(path.split(/[\\/]/).filter(Boolean).pop() || path).name;
  const fileContext = (path: string) => path.split(/[\\/]/).pop() || path;
  if (sortingClientPath) activeNotifications.unshift({
    id: `copy:${sortingClientPath}`, kind: 'copy', title: 'Copying files', context: clientContext(sortingClientPath),
    detail: progress?.current ? `${progress.processed} / ${progress.total} files \u00b7 ${fileContext(progress.current)}` : 'Preparing files\u2026',
    percent: activityPercent(progress?.bytes_done, progress?.bytes_total),
  });
  if (publishingClientPath) {
    const current = publishProgress?.client_path === publishingClientPath ? publishProgress : null;
    activeNotifications.push({ id:`publish:${publishingClientPath}`,kind:'publish',title:'Publishing final',context:clientContext(publishingClientPath),
      detail:current?.stage === 'clips' ? 'Copying and verifying clips' : 'Copying and verifying video',percent:activityPercent(current?.completed,current?.total) });
  }
  const reviewStates: Record<string,string> = {preparing:'Preparing upload',uploading:'Uploading approval',processing:'Processing on Frame.io',creating_version_stack:'Adding version',updating_share:'Updating review link',creating_share:'Creating review link',finalizing_review:'Preparing review link'};
  const reviewPaths = new Set(Object.entries(frameIoProgress).filter(([,value])=>Boolean(reviewStates[value.state])).map(([path])=>path));
  if (frameIoBusyPath) reviewPaths.add(frameIoBusyPath);
  reviewPaths.forEach(path => {
    const current=frameIoProgress[path];
    const client=clients.find(client=>path.replace(/\\/g,'/').toLowerCase().startsWith(`${client.path.replace(/\\/g,'/').toLowerCase()}/`));
    activeNotifications.push({id:`review:${path}`,kind:'review',title:reviewStates[current?.state] || 'Updating Frame.io',context:client ? clientContext(client.path) : 'Frame.io',detail:fileContext(path),percent:current?.state==='uploading'?activityPercent(current.uploaded,current.total):null});
  });
  const ingestOverallPercent=overallCopiedPercent(ingestProgress,ingestCopySession?.sources||[]);
  const importing = sharedIngestActive&&activeIngestPhases.includes(ingestProgress?.phase || '');
  const currentIngest=ingestJobs.get(projectRoot);
  const ingestActivity = currentIngest && (!importing || currentIngest.title !== "Importing media")
    ? { label: [currentIngest.title, currentIngest.detail].filter(Boolean).join(" "), percent: currentIngest.percent }
    : importing && ingestProgress?.project_root === projectRoot
      ? { label: ingestActivityLabel(ingestProgress), percent: ingestOverallPercent }
      : null;

  activeNotifications.push(...ingestJobs.values());
  if (importing && !currentIngest) activeNotifications.push({id:'import',kind:'import',title:ingestProgress?.phase==='inventorying'?'Finding media':ingestProgress?.phase==='filing'?'Organising media':'Importing media',context:ingestProgress?.project_root ? fileContext(ingestProgress.project_root) : '',detail:ingestProgress?.source ? fileContext(ingestProgress.source) : 'Preparing media\u2026',percent:importing?(ingestProgress?.total?activityPercent(ingestProgress?.completed,ingestProgress?.total):currentFilePercent(ingestProgress)):null});
  if (busy && !sortingClientPath) activeNotifications.push({id:'undo',kind:'other',title:'Undoing transfer',context:'',detail:'Restoring the previous file operation',percent:null});
  if (creatingClient) activeNotifications.push({id:'create-client',kind:'other',title:'Creating client',context:newClientName,detail:'Preparing client folders',percent:null});

  useEffect(() => {
    projectRootRef.current = projectRoot;
  }, [projectRoot]);
  useEffect(() => { workspaceRootRef.current = workspaceRoot; }, [workspaceRoot]);

  useEffect(() => {
    try { localStorage.setItem(NOTIFICATION_STORE_KEY, JSON.stringify(notificationHistory)); }
    catch (err) { console.warn("Could not save Pepper notification history", err); }
  }, [notificationHistory]);

  useEffect(() => {
    if (!showNotificationMenu) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!notificationCenterRef.current?.contains(event.target as Node)) setShowNotificationMenu(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setShowNotificationMenu(false); };
    window.addEventListener("pointerdown", closeOnOutsideClick);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutsideClick);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [showNotificationMenu]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    const setWatcher = async () => {
      try {
        await invoke("set_watch_root", { projectRoot });
      } catch (err) {
        if (projectRoot) {
          notifyError(String(err));
        }
      }
    };
    setWatcher();
  }, [projectRoot]);

  useEffect(() => {
    return () => {
      if (debugHideTimeoutRef.current) {
        window.clearTimeout(debugHideTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k" || ingestOpen
        || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      event.preventDefault();
      setBoardTarget(null);
      setBoardOpen(false);
      setShowProjectMenu(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ingestOpen]);

  const availableProjectRoots = useMemo(() => {
    const roots = [...projectRoots];
    if (projectRoot && !roots.some((project) => project.path === projectRoot)) {
      const projectPathParts = projectRoot.split(/[\\/]/).filter(Boolean);
      roots.push({ name: projectPathParts[projectPathParts.length - 1] ?? projectRoot, path: projectRoot, number: Number.MAX_SAFE_INTEGER });
    }
    return roots.sort((left, right) => left.number - right.number || left.name.localeCompare(right.name));
  }, [projectRoot, projectRoots]);

  const activeProject = availableProjectRoots.find((project) => project.path === projectRoot);
  const ingestHint = [ingestActivity?.label ?? "Import media", activeProject && projectTitle(activeProject.name)].filter(Boolean).join("\n");
  const frameIoIssues = frameIoCredentialsReady
    ? [...new Set([frameIoSetupError, frameIoStorageError].filter((issue): issue is string => Boolean(issue)))]
    : [];
  const frameIoConfigured = frameIoReady;

  const draftTime = useDraftTimes();
  const editTimes = useEditTimes(clients);
  const sortedClients = useMemo(() => {
    const filtered = clients.filter((client) => showNonClients || client.status !== "Not a client");
    const timed = filtered.map(client => {
      if (client.exportStatusLoading || client.cacheOrder != null) return client;
      const key = approvalCandidate(client.path, client.export_status)?.key;
      const status = client.export_status;
      const activity = latestActivity({
        ...status, ...(status.edit_ms === undefined && editTimes.get(client.path)),
        draft_ms: draftTime(client.path, status.draft_ms),
      }, key ? approvalTimes.get(key) : undefined, "",
        manualPublishedPaths[client.path] ? manualPublication(client.path) : undefined);
      const stageOrder = key && approvalTimes.has(key) ? 3 : status.approval_versions.some(v =>
        v.version === status.latest_version && v.frameio?.state === "ready") ? 2
        : status.approval_versions.length || status.approval_in_progress ? 1 : 0;
      return { ...client, activity, stageOrder };
    });
    return timed.sort((left, right) => {
      const pinOrder = Number(Boolean(right.pinned)) - Number(Boolean(left.pinned));
      if (pinOrder) return pinOrder;
      const leftCachedOrder = left.cacheOrder ?? Number.MAX_SAFE_INTEGER;
      const rightCachedOrder = right.cacheOrder ?? Number.MAX_SAFE_INTEGER;
      if (leftCachedOrder !== rightCachedOrder) return leftCachedOrder - rightCachedOrder;
      const leftPublished = left.cachePublished ?? (isFinalised(left) || Boolean(manualPublishedPaths[left.path]));
      const rightPublished = right.cachePublished ?? (isFinalised(right) || Boolean(manualPublishedPaths[right.path]));
      return compareVideoRows(left, right, clientSort, leftPublished, rightPublished);
    });
  }, [clients, showNonClients, clientSort, manualPublishedPaths, approvalTimes, editTimes, draftTime]);

  const viewSearch = boardOpen ? boardQuery : search;
  const setViewSearch = boardOpen ? setBoardQuery : setSearch;
  const searchPrompt = boardOpen ? "Search clients and projects" : "Find a client or guest";
  const typeFilter = !boardOpen && !boardTarget ? videoTypeFilter : "";
  const booking = !boardOpen && !boardTarget ? bookingFilter : null;
  const visibleClients = useMemo(() => {
    const query = search.toLowerCase();
    return sortedClients.filter(client => {
      if (typeFilter || booking) {
        const type = client.client_type?.trim() || parseClientLabel(client.name).type;
        if (typeFilter && type?.toLowerCase() !== typeFilter.toLowerCase()) return false;
        if (booking && (client.status === "Not a client" || bookingLabel(type, client.sponsored) !== booking)) return false;
      }
      return [client.name,companyLabel(client.identity),client.displayNumber ? `#${String(client.displayNumber).padStart(2,"0")}` : "",...(client.identity?.people.map(p=>`${p.name} ${p.title}`)??[])].join(" ").toLowerCase().includes(query);
    });
  }, [sortedClients, search, typeFilter, booking]);

  const clientListReady = clientCacheLoadedRoot === projectRoot
    && (!loading || clientListRevealedRoot === projectRoot || clients.length > 0 || scanProgress?.phase !== "clients");

  useEffect(() => {
    if (!boardTarget || projectRoot !== boardTarget.root || !clientListReady || loading) return;
    const match = visibleClients.find(client => client.path === boardTarget.path);
    if (match && !cachedClientNames.has(match.name) && !match.exportStatusLoading) {
      setExpandedClients(new Set([match.name]));
      setBoardOpen(false);
      setBoardTarget(null);
    } else if (!statsRefreshing && (!match || clientRefreshFailedRoot === projectRoot)) {
      if (!match) notifyError("This client is no longer available in the selected project.");
      setBoardOpen(false);
      setBoardTarget(null);
    }
  }, [boardTarget, projectRoot, clientListReady, visibleClients, cachedClientNames, loading, statsRefreshing, clientRefreshFailedRoot]);

  const normalizeProjectPath = (path: string) => path.replace(/^\\\\\?\\/, "").replace(/[\\/]+/g, "\\").replace(/\\+$/, "").toLowerCase();
  const normalizedWorkspacePath = normalizeProjectPath(workspaceRoot);
  const normalizedProjectPath = normalizeProjectPath(projectRoot);
  const projectPathPrefix = normalizedWorkspacePath ? `${normalizedWorkspacePath}\\` : "";
  const currentProjectRelativePath = projectPathPrefix && normalizedProjectPath.startsWith(projectPathPrefix)
    ? normalizedProjectPath.slice(projectPathPrefix.length).replace(/\\/g, "/")
    : normalizedProjectPath.split("\\").pop() ?? "";
  const currentProjectFolderName = normalizedProjectPath.split("\\").pop() ?? "";
  const currentWorkspaceProject = workspaceConfig?.projects.find((item) => item.relativePath.replace(/[\\/]+/g, "/").toLowerCase() === currentProjectRelativePath)
    ?? workspaceConfig?.projects.find((item) => item.name.toLowerCase() === currentProjectFolderName);
  const projectProfile = workspaceConfig?.profiles.find((profile) => currentWorkspaceProject && profile.projectIds.some((id) => id.toLowerCase() === currentWorkspaceProject.id.toLowerCase()));
  const profileClientTypes = projectProfile?.allowedClientTypeIds.map((id) => workspaceConfig?.clientTypes.find((type) => type.id.toLowerCase() === id.toLowerCase())).filter((type): type is NonNullable<typeof type> => Boolean(type)) ?? [];
  const projectClientTypes = projectProfile ? profileClientTypes : [];
  const defaultProjectClientType = projectClientTypes.find((type) => type.id.toLowerCase() === projectProfile?.defaultClientTypeId.toLowerCase())?.id ?? "";
  const selectedWorkspaceClientType = projectClientTypes.find((type) => type.id.toLowerCase() === newClientType.toLowerCase());
  const workspaceTypeNames = useMemo(() => Object.fromEntries((workspaceConfig?.clientTypes ?? []).map((type) => [type.id.toLowerCase(), type.name])), [workspaceConfig?.clientTypes]);
  const publishedRows = useMemo(() => new Set(visibleClients
    .filter(client => client.cachePublished ?? (isFinalised(client) || manualPublishedPaths[client.path]))
    .map(client => client.path)), [visibleClients, manualPublishedPaths]);
  const clientGroups = useMemo(() => {
    const groups = new Map<string, { key: string; company: string; start: number; videos: ClientInfo[] }>();
    visibleClients.forEach((client, index) => {
      const company = companyLabel(client.identity) || parseClientLabel(client.name).name;
      const key = client.status === "Not a client" ? client.path : companyKey(client);
      const group = groups.get(key);
      if (group) group.videos.push(client);
      else groups.set(key, { key, company, start: index, videos: [client] });
    });
    return clientSections(Array.from(groups.values()), group => group.videos.every(client => publishedRows.has(client.path)));
  }, [visibleClients, publishedRows]);
  useEffect(() => {
    setShowNewClientForm(false);
    setNewIdentity(identityFromName(""));
    setNewClientSponsored(null);
    setNewClientType(defaultProjectClientType);
    setHuddleTemplate("VIDEO_CALL");
  }, [projectRoot, defaultProjectClientType]);
  const needsProjectSeason = Boolean(selectedWorkspaceClientType?.features.includes("seasons"));
  const projectSeasons = useProjectSeasons(projectRoot, showNewClientForm && needsProjectSeason);

  const advancedStats = useMemo(() => {
    if (!advancedMode || !showProjectStats) return null;
    const clientsWithExports = clients.filter((client) =>
      client.status !== "Not a client" && !client.export_status.issue && client.export_status.versions.length > 0
    );
    const totalVersions = clientsWithExports.reduce((sum, client) => sum + client.export_status.versions.length, 0);
    const approvalReadyCount = clientsWithExports.filter((client) => client.export_status.approval_ready).length;
    const finalCurrentCount = clientsWithExports.filter((client) => isFinalised(client)).length;
    const awaitingApprovalCount = clientsWithExports.filter((client) =>
      !client.export_status.approval_ready && !client.export_status.approval_in_progress
    ).length;
    const awaitingFinalCount = clientsWithExports.filter((client) => !isFinalised(client)).length;
    const manualOverrideCount = clients.filter((client) =>
      client.status !== "Not a client" && Boolean(manualPublishedPaths[client.path])
    ).length;
    const approvalToPublishMs = clientsWithExports.flatMap((client) => {
      if (!isFinalised(client) || !client.export_status.final_published_at || client.export_status.approval_versions.length === 0) return [];
      const latestApproval = client.export_status.approval_versions.reduce((latest, version) =>
        version.version > latest.version ? version : latest,
      );
      const approvalTime = Date.parse(latestApproval.added_at);
      const publishedTime = Date.parse(client.export_status.final_published_at);
      return Number.isFinite(approvalTime) && Number.isFinite(publishedTime) && publishedTime >= approvalTime
        ? [publishedTime - approvalTime]
        : [];
    });
    return {
      updating: loading || statsRefreshing || clients.some((client) => client.exportStatusLoading),
      clientCount: clients.filter((client) => client.status !== "Not a client").length,
      exportIssueCount: clients.filter((client) => client.status !== "Not a client" && Boolean(client.export_status.issue)).length,
      exportClientCount: clientsWithExports.length,
      totalVersions,
      averageVersions: clientsWithExports.length ? totalVersions / clientsWithExports.length : null,
      approvalReadyCount,
      finalCurrentCount,
      awaitingApprovalCount,
      awaitingFinalCount,
      manualOverrideCount,
      averageApprovalToPublishMs: approvalToPublishMs.length
        ? approvalToPublishMs.reduce((sum, duration) => sum + duration, 0) / approvalToPublishMs.length
        : null,
      approvalPublishSampleCount: approvalToPublishMs.length,
    };
  }, [advancedMode, showProjectStats, clients, manualPublishedPaths, loading, statsRefreshing]);

  const toggleClientSort = (column: ClientSort["column"]) => {
    setClientSort((current) => ({
      column,
      direction: current.column === column && current.direction === "asc" ? "desc" : "asc",
    }));
  };

  const sortIcon = (column: ClientSort["column"]) => {
    return <ArrowUpDown size={14} strokeWidth={1.8} aria-hidden="true" data-direction={clientSort.column === column ? clientSort.direction : undefined} />;
  };

  const sortableClients = useMemo(
    () => clients.filter((client) => client.status !== "Not a client"),
    [clients]
  );

  useEffect(() => {
    sortableClientsRef.current = sortableClients;
  }, [sortableClients]);

  const sortDropRef = useRef(queueClientDrop);
  useLayoutEffect(() => { sortDropRef.current = queueClientDrop; });

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    const attach = async () => {
      const appWindow = getCurrentWindow();
      const unlistenFn = await appWindow.onDragDropEvent(async (event) => {
        if(isNativeFileDragActive())return;
        const payload = event.payload as DragDropEvent;
        if(ingestOpenRef.current){
          if(payload.type==="drop"&&payload.paths.length)window.dispatchEvent(new CustomEvent("pepper-ingest-drop",{detail:payload.paths}));
          return;
        }
        if (screen !== "sort") return;
        const dragEvent = ++nativeDragEventRef.current;
        if (payload.type === "leave") {
          dragSessionRef.current++;
          setDragKinds(null);
          setDragTarget(null);
          hoverClientRef.current = null;
          setDragActive(false);
          return;
        }

        if (payload.type === "enter") {
          const session = ++dragSessionRef.current;
          setDragKinds(null);
          void invoke<string[]>("media_drop_kinds", { paths: payload.paths }).then(kinds => {
            if (session === dragSessionRef.current) setDragKinds(kinds);
          }).catch(error => {
            if (session === dragSessionRef.current) {
              setDragKinds([]);
              notify(`Could not inspect dropped files: ${String(error)}`, "error");
            }
          });
        }
        setDragActive(true);
        if (DEBUG_ENABLED) {
          setDebugInfo({
            physical: { x: payload.position.x, y: payload.position.y },
            logical: { x: payload.position.x, y: payload.position.y },
            client: lastCursorRef.current,
          });
          lastDebugRef.current = {
            physical: { x: payload.position.x, y: payload.position.y },
            logical: { x: payload.position.x, y: payload.position.y },
            client: lastCursorRef.current,
          };
          setCopiedDebug(false);
          if (debugHideTimeoutRef.current) {
            window.clearTimeout(debugHideTimeoutRef.current);
          }
          debugHideTimeoutRef.current = window.setTimeout(() => {
            setDebugPoint(null);
            setDebugInfo(null);
          }, 8000);
        }

        const scale = await appWindow.scaleFactor();
        if (dragEvent !== nativeDragEventRef.current) return;
        const point = { x: payload.position.x / scale, y: payload.position.y / scale };
        const target = mediaDropTarget(point.x, point.y);
        hoverClientRef.current = target.client ?? null;
        setDragTarget(target.client ?? null);
        if (payload.type === "drop") {
          dragSessionRef.current++;
          setDragTarget(null);
          hoverClientRef.current = null;
          setDragActive(false);
          if (!target.client || (!target.folder && !target.mixed)) {
            notify("Drop files on a media folder.", "info");
            return;
          }
          const client = sortableClientsRef.current.find(entry => entry.name === target.client);
          if (client && payload.paths.length) {
            void sortDropRef.current(client, payload.paths, undefined, target.folder);
          }
        }
      });
      unlisten = unlistenFn;
    };

    attach().catch(console.error);

    return () => {
      if (unlisten) unlisten();
    };
  }, [screen]);

  useEffect(() => {
    if (!dragActive) return;
    let cancelled = false;
    let inFlight = false;
    const poll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const [cursor, innerPos, scale] = await Promise.all([
          cursorPosition(),
          getCurrentWindow().innerPosition(),
          getCurrentWindow().scaleFactor(),
        ]);
        const local = {
          x: (cursor.x - innerPos.x) / scale,
          y: (cursor.y - innerPos.y) / scale,
        };
        if (cancelled) return;
        const adjusted = { x: local.x, y: local.y + CURSOR_Y_OFFSET };
        lastCursorRef.current = local;
        if (DEBUG_ENABLED) {
          setDebugInfo((prev) =>
            prev
              ? { ...prev, client: adjusted }
              : { physical: { x: 0, y: 0 }, logical: { x: 0, y: 0 }, client: adjusted }
          );
          setDebugPoint(adjusted);
          lastDebugRef.current = lastDebugRef.current
            ? { ...lastDebugRef.current, client: adjusted }
            : { physical: { x: 0, y: 0 }, logical: { x: 0, y: 0 }, client: adjusted };
          const now = Date.now();
          if (now - lastLogTsRef.current > 200) {
            const snapshot = lastDebugRef.current;
            if (snapshot) {
              const line = `phys:${Math.round(snapshot.physical.x)},${Math.round(
                snapshot.physical.y
              )} log:${Math.round(snapshot.logical.x)},${Math.round(
                snapshot.logical.y
              )} client:${Math.round(local.x)},${Math.round(local.y)}`;
              invoke("append_debug_log", { message: line }).catch(() => undefined);
              lastLogTsRef.current = now;
            }
          }
          if (debugHideTimeoutRef.current) {
            window.clearTimeout(debugHideTimeoutRef.current);
          }
          debugHideTimeoutRef.current = window.setTimeout(() => {
            setDebugPoint(null);
            setDebugInfo(null);
          }, 8000);
        }
        const drop = mediaDropTarget(local.x, local.y);
        hoverClientRef.current = drop.client ?? null;
        setDragTarget(drop.client ?? null);
      } catch {
        // ignore polling errors
      } finally {
        inFlight = false;
      }
    };
    const id = window.setInterval(poll, 100);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [dragActive]);

  const saveConfigValue = async (key: string, value: unknown) => {
    await CONFIG_STORE.set(key, value);
    await CONFIG_STORE.save();
  };

  const loadClientCache = async (root: string) => {
    let stored: unknown = null;
    try {
      const raw = localStorage.getItem(clientLocalCacheKey(root));
      if (raw) stored = JSON.parse(raw);
    } catch (err) {
      console.warn("Could not read the local client list cache", err);
    }
    if (!Array.isArray(stored)) {
      try {
        stored = await CONFIG_STORE.get<unknown>(clientCacheKey(root));
      } catch (err) {
        console.warn("Could not read cached client list", err);
      }
    }
    let cachedRows: CachedClientRow[] = [];
    try {
      if (Array.isArray(stored)) {
        cachedRows = stored.filter((value): value is CachedClientRow =>
          Boolean(value)
          && typeof value === "object"
          && typeof (value as CachedClientRow).name === "string"
          && typeof (value as CachedClientRow).path === "string"
          && ((value as CachedClientRow).status === undefined
            || ["OK", "Missing folders", "Not a client"].includes((value as CachedClientRow).status as string))
          && ((value as CachedClientRow).published === undefined
            || typeof (value as CachedClientRow).published === "boolean")
          && ((value as CachedClientRow).publishedDividerBefore === undefined
            || typeof (value as CachedClientRow).publishedDividerBefore === "boolean")
        );
      }
    } catch (err) {
      console.warn("Could not read cached client list", err);
    }
    if (projectRootRef.current !== root) return;
    const isMariyaRoot = root.split(/[\\/]/).pop()?.toLowerCase() === "8_mariya meets";
    const orderedCachedRows = [...cachedRows].sort((left, right) => {
      return compareVideoRows(left, right, clientSort);
    });
    const rowsToShow: ClientInfo[] = orderedCachedRows.map((cached, cacheOrder) => {
      const { published, publishedDividerBefore, ...client } = cached;
      const previous = orderedCachedRows[cacheOrder - 1];
      const publishedDivider = Boolean(published) && (!previous
        || (isMariyaRoot && previous.season !== client.season)
        || !previous.published);
      const cachedDividerMatchesOrder = publishedDividerBefore === publishedDivider;
      return {
        ...client,
        status: client.status ?? (client.name.startsWith("XX") ? "Not a client" : "OK"),
        cachePublished: published ?? false,
        cachePublishedDividerBefore: cachedDividerMatchesOrder ? publishedDividerBefore : publishedDivider,
        cacheOrder,
        missing: [],
        export_status: EMPTY_EXPORT_STATUS,
        exportStatusLoading: true,
      };
    });
    const staleNames = new Set(rowsToShow.map((client) => client.name));
    cachedClientNamesRef.current = staleNames;
    setCachedClientNames(staleNames);
    setClients(rowsToShow);
    setClientCacheLoadedRoot(root);
    setClientListRevealedRoot(rowsToShow.length ? root : null);
  };

  useEffect(() => {
    if (!projectRoot || clientCacheLoadedRoot !== projectRoot) return;
    const snapshot: CachedClientRow[] = sortedClients.map((client, index) => {
      const published = client.cachePublished ?? (isFinalised(client) || Boolean(manualPublishedPaths[client.path]));
      const previous = sortedClients[index - 1];
      const previousPublished = previous
        ? previous.cachePublished ?? (isFinalised(previous) || Boolean(manualPublishedPaths[previous.path]))
        : false;
      const publishedDividerBefore = published && (!previous
        || (projectRoot.split(/[\\/]/).pop()?.toLowerCase() === "8_mariya meets" && previous.season !== client.season)
        || !previousPublished);
      return {
        name: client.name,
        path: client.path,
        season: client.season,
        activity: client.activity,
        stageOrder: client.stageOrder,
        status: client.status,
        published,
        publishedDividerBefore,
        sponsored: client.sponsored,
        identity: client.identity,
        video_number: client.video_number,
        client_type: client.client_type,
        pinned: client.pinned,
      };
    });
    try {
      localStorage.setItem(clientLocalCacheKey(projectRoot), JSON.stringify(snapshot));
    } catch (err) {
      console.warn("Could not write the local client list cache", err);
    }
    if (clientCacheSaveTimerRef.current !== null) {
      window.clearTimeout(clientCacheSaveTimerRef.current);
    }
    clientCacheSaveTimerRef.current = window.setTimeout(() => {
      clientCacheSaveTimerRef.current = null;
      void saveConfigValue(clientCacheKey(projectRoot), snapshot).catch((err) => {
        console.warn("Could not save cached client list", err);
      });
    }, 300);
    return () => {
      if (clientCacheSaveTimerRef.current !== null) {
        window.clearTimeout(clientCacheSaveTimerRef.current);
        clientCacheSaveTimerRef.current = null;
      }
    };
  }, [clients, sortedClients, manualPublishedPaths, projectRoot, clientCacheLoadedRoot]);

  const migrateLegacyFinalsOnce = async (root: string) => {
    const migratedRoots = (await CONFIG_STORE.get<string[]>("legacyFinalMigrationRoots")) ?? [];
    if (migratedRoots.includes(root)) return;
    const count = await invoke<number>("migrate_project_finals", { projectRoot: root });
    await CONFIG_STORE.set("legacyFinalMigrationRoots", [...migratedRoots, root]);
    if (count > 0) console.info(`Marked ${count} existing FINAL files as published.`);
  };

  const refreshClients = async (
    rootOverride?: string,
    showLoading = true,
    force = false,
    replaceExisting = false,
    clientNames?: string[]
  ) => {
    window.dispatchEvent(new Event('pepper-refresh-notes'));
    const root = rootOverride ?? projectRoot;
    if (!root || (clientsScansInFlightRef.current > 0 && !force)) return;
    const scanSequence = ++clientsScanSequenceRef.current;
    clientsScansInFlightRef.current += 1;
    setStatsRefreshing(true);
    if (showLoading) {
      setLoading(true);
    }
    scanProgressVisibleRef.current = showLoading;
    if (showLoading) setScanProgress({ phase: "clients", completed: 0, total: 0 });
    try {
      await invoke("scan_project_root", {
        projectRoot: root,
        scanId: scanSequence,
        replaceExisting,
        clientNames: clientNames ?? null,
      });
      if (scanSequence === clientsScanSequenceRef.current && root === projectRootRef.current) {
        setClientRefreshFailedRoot(null);
      }
    } catch (err) {
      if (scanSequence === clientsScanSequenceRef.current && root === projectRootRef.current) {
        setClientRefreshFailedRoot(root);
        notifyError(String(err));
      }
    } finally {
      clientsScansInFlightRef.current = Math.max(0, clientsScansInFlightRef.current - 1);
      setStatsRefreshing(clientsScansInFlightRef.current > 0);
      if (scanSequence === clientsScanSequenceRef.current && root === projectRootRef.current) {
        setLastClientsCheckedAt(new Date());
        if (showLoading) setScanProgress(null);
        scanProgressVisibleRef.current = false;
      }
      if (showLoading && scanSequence === clientsScanSequenceRef.current) {
        setLoading(false);
      }
      if (watcherRefreshPendingRef.current && root === projectRootRef.current && !busyRef.current) {
        watcherRefreshPendingRef.current = false;
        window.setTimeout(() => {
          if (root === projectRootRef.current && clientsScansInFlightRef.current === 0 && !busyRef.current) {
            lastWatcherRefreshAtRef.current = Date.now();
            const clientNames = watcherRefreshAllRef.current
              ? undefined
              : Array.from(watcherChangedClientsRef.current);
            watcherRefreshAllRef.current = false;
            watcherChangedClientsRef.current.clear();
            void refreshClients(root, false, false, false, clientNames).catch(console.error);
          }
        }, 1_000);
      }
    }
  };

  useEffect(() => {
    if (!projectRoot) {
      approvalProgressActiveRef.current.clear();
      approvalProgressRefreshPendingRef.current.clear();
      approvalProgressCompletionPendingRef.current.clear();
      return;
    }
    let cancelled = false;
    const pollApprovalProgress = async () => {
      if (cancelled || approvalProgressPollInFlightRef.current) return;
      const clientNames = clientsRef.current
        .filter((client) => client.status !== "Not a client")
        .map((client) => client.name);
      if (!clientNames.length) return;
      approvalProgressPollInFlightRef.current = true;
      try {
        const activeProgress = await invoke<ApprovalProgressStatus[]>("scan_approval_progress", {
          projectRoot,
          clientNames,
        });
        if (cancelled || projectRootRef.current !== projectRoot) return;
        const byClient = new Map(activeProgress.map((progress) => [progress.client_name, progress]));
        const previouslyActive = new Set(approvalProgressActiveRef.current);
        for (const client of clientsRef.current) {
          if (client.export_status.approval_in_progress
            && !approvalProgressCompletionPendingRef.current.has(client.name)) {
            previouslyActive.add(client.name);
          }
        }
        const nextActive = new Set(byClient.keys());
        // NAS filesystem notifications can be missed. The progress marker is a
        // reliable signal that a new source export has reached the watcher, so
        // refresh its version immediately as well as when rendering completes.
        for (const name of nextActive) {
          if (!previouslyActive.has(name)) approvalProgressRefreshPendingRef.current.add(name);
        }
        for (const name of previouslyActive) {
          if (!nextActive.has(name)) {
            approvalProgressRefreshPendingRef.current.add(name);
            approvalProgressCompletionPendingRef.current.add(name);
          }
        }
        approvalProgressActiveRef.current = nextActive;
        setClients((current) => {
          let changed = false;
          const next = current.map((client) => {
          const progress = byClient.get(client.name);
          const completing = approvalProgressCompletionPendingRef.current.has(client.name);
          const inProgress = Boolean(progress) || completing;
          const phase = progress?.phase ?? (completing
            ? "Finishing approval copy"
            : inProgress ? "Preparing approval copy" : null);
          const pendingVersion = progress?.pending_version
            ?? (completing ? client.export_status.approval_progress_version : null);
          if (client.export_status.approval_in_progress === inProgress
            && client.export_status.approval_progress_phase === phase
            && client.export_status.approval_progress_version === pendingVersion) return client;
          changed = true;
          return {
            ...client,
            export_status: {
              ...client.export_status,
              approval_in_progress: inProgress,
              approval_progress_phase: phase,
              approval_progress_version: pendingVersion,
            },
          };
          });
          return changed ? next : current;
        });
        if (approvalProgressRefreshPendingRef.current.size
          && !busyRef.current && clientsScansInFlightRef.current === 0) {
          const completedClients = Array.from(approvalProgressRefreshPendingRef.current);
          approvalProgressRefreshPendingRef.current.clear();
          void refreshClients(projectRoot, false, false, false, completedClients).catch(console.error);
        }
      } catch {
        // Keep the last known render state when a transient NAS read fails.
      } finally {
        approvalProgressPollInFlightRef.current = false;
      }
    };
    void pollApprovalProgress();
    const interval = window.setInterval(pollApprovalProgress, 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      approvalProgressActiveRef.current.clear();
      approvalProgressRefreshPendingRef.current.clear();
      approvalProgressCompletionPendingRef.current.clear();
    };
  }, [projectRoot]);

  const changeProjectRoot = async (nextRoot: string) => {
    if (nextRoot === projectRootRef.current) return;
    projectRootRef.current = nextRoot;
    if (watcherRefreshTimerRef.current !== null) {
      window.clearTimeout(watcherRefreshTimerRef.current);
      watcherRefreshTimerRef.current = null;
    }
    watcherRefreshAllRef.current = false;
    watcherChangedClientsRef.current.clear();
    watcherRefreshPendingRef.current = false;
    setProjectRoot(nextRoot);
    setClients([]);
    setClientCacheLoadedRoot(null);
    setClientListRevealedRoot(null);
    cachedClientNamesRef.current = new Set();
    setCachedClientNames(new Set());
    setClientRefreshFailedRoot(null);
    setExpandedClients(new Set());
    setSelectedVersionByClient({});
    setLastClientsCheckedAt(null);
    setLoading(Boolean(nextRoot));
    setScanProgress(nextRoot ? { phase: "clients", completed: 0, total: 0 } : null);
    scanProgressVisibleRef.current = Boolean(nextRoot);
    if (!nextRoot) {
      setLoading(false);
      setClientCacheLoadedRoot("");
      try {
        await saveConfigValue("projectRoot", "");
      } catch (err) {
        notifyError(`Could not save project selection: ${String(err)}`);
      }
      return;
    }
    await loadClientCache(nextRoot);
    if (projectRootRef.current !== nextRoot) return;
    try {
      await saveConfigValue("projectRoot", nextRoot);
    } catch (err) {
      notifyError(`Could not save project selection: ${String(err)}`);
    }
    try {
      await migrateLegacyFinalsOnce(nextRoot);
    } catch (err) {
      console.error("Could not migrate existing FINAL status", err);
    }
    await refreshClients(nextRoot, true, true, true);
  };

  const createProject = async (showName: string, year: number) => {
    if (!showName || projectCreateBusy) return;
    setProjectCreateBusy(true);
    setProjectCreateError("");
    try {
      const created = await invoke<ProjectRootOption>("create_project_folder", {
        workspaceRoot,
        showName,
        year,
      });
      if (workspaceConfig) {
        try {
          const updatedConfig = await invoke<WorkspaceConfig>("workspace_register_project", { workspaceRoot, projectPath: created.path, name: created.name });
          await handleWorkspaceSaved(workspaceRoot, updatedConfig);
        } catch (registrationError) {
          notifyError(`Project folder created, but it could not be added to shared workspace settings: ${String(registrationError)}`);
        }
      }
      const roots = await invoke<ProjectRootOption[]>("list_project_roots", { workspaceRoot });
      setProjectRoots(roots);
      setShowProjectCreate(false);
      setShowProjectMenu(false);
      await changeProjectRoot(created.path);
    } catch (err) {
      setProjectCreateError(String(err));
    } finally {
      setProjectCreateBusy(false);
    }
  };

  const handleWorkspaceSaved = async (root: string, config: WorkspaceConfig) => {
    if (root.replace(/[\\/]+$/, "").toLowerCase() !== workspaceRootRef.current.replace(/[\\/]+$/, "").toLowerCase()) return;
    const firstSetup = workspaceSetupRequired;
    setWorkspaceConfig(config);
    setProjectShowCatalog({ path: "Shared workspace", shows: config.projectShowNames.map((name) => ({ name })) });
    setWorkspaceSetupRequired(false);
    setWorkspaceDiscovery({ status: "valid", root, config, writable: workspaceDiscovery?.writable ?? true, message: null, lock: null });
    await CONFIG_STORE.set(`workspaceCache:${root.toLowerCase()}`, config);
    await CONFIG_STORE.set(`workspaceResourceMappings:${config.workspaceId}`, workspaceLocalMappings);
    await CONFIG_STORE.save();
    if (firstSetup) setShowAdvancedMenu(false);
  };

  const handleWorkspaceRootSelected = async (nextRoot: string) => {
    const root = nextRoot.trim().replace(/[\\/]+$/, "");
    if (!root || root.replace(/[\\/]+$/, "").toLowerCase() === workspaceRootRef.current.replace(/[\\/]+$/, "").toLowerCase()) return;
    setWorkspaceRoot(root);
    workspaceRootRef.current = root;
    setWorkspaceDiscovery(null);
    setWorkspaceConfig(null);
    setWorkspaceLocalMappings({});
    await CONFIG_STORE.set("workspaceRoot", root);
    await CONFIG_STORE.save();
    const [discovery, roots] = await Promise.all([
      invoke<WorkspaceDiscovery>("workspace_discover", { root }).catch((cause) => ({ status: "unavailable", root, config: null, writable: false, message: String(cause), lock: null } as WorkspaceDiscovery)),
      invoke<ProjectRootOption[]>("list_project_roots", { workspaceRoot: root }).catch((cause) => { notifyError(`Unable to load projects from this workspace: ${String(cause)}`); return null; }),
    ]);
    setWorkspaceDiscovery(discovery);
    if (discovery.status === "valid" && discovery.config) {
      setWorkspaceConfig(discovery.config);
      setProjectShowCatalog({ path: "Shared workspace", shows: discovery.config.projectShowNames.map((name) => ({ name })) });
      setWorkspaceSetupRequired(false);
      const mappings = await CONFIG_STORE.get<Record<string, string>>(`workspaceResourceMappings:${discovery.config.workspaceId}`).catch(() => ({}));
      setWorkspaceLocalMappings(mappings ?? {});
      await CONFIG_STORE.set(`workspaceCache:${root.toLowerCase()}`, discovery.config);
    } else if (discovery.status === "absent") {
      setWorkspaceSetupRequired(true);
      setSettingsSection("workspace");
      setShowAdvancedMenu(true);
    } else {
      const cached = await CONFIG_STORE.get<WorkspaceConfig>(`workspaceCache:${root.toLowerCase()}`).catch(() => null);
      setWorkspaceConfig(cached ?? null);
      setWorkspaceSetupRequired(false);
      notifyError(discovery.message ?? "Workspace settings could not be loaded.");
    }
    if (roots) {
      setProjectRoots(roots);
      const currentParts = projectRootRef.current.split(/[\\/]/).filter(Boolean);
      const currentName = currentParts[currentParts.length - 1]?.toLowerCase();
      const nextProject = roots.find((item) => item.name.toLowerCase() === currentName)?.path ?? roots[0]?.path ?? "";
      await changeProjectRoot(nextProject);
    }
  };

  useEffect(() => {
    if (!projectRoot || busy) return;
    const id = window.setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        document.hasFocus() &&
        clientsScansInFlightRef.current === 0 &&
        !busyRef.current
      ) {
        void refreshClients(projectRoot, false).catch(console.error);
      }
    }, 120_000);
    return () => window.clearInterval(id);
  }, [projectRoot, busy, lastClientsCheckedAt]);

  // A network share can miss Premiere's replace-on-save notification.
  useEffect(() => {
    if (!projectRoot || !expandedClients.size || boardOpen) return;
    const refreshOpen = () => {
      if (!busyRef.current && !clientsScansInFlightRef.current)
        void refreshClients(projectRoot, false, false, false, [...expandedClients]).catch(console.error);
    };
    window.addEventListener("focus", refreshOpen);
    return () => window.removeEventListener("focus", refreshOpen);
  }, [projectRoot, expandedClients, boardOpen]);

  const toggleClientExpanded = (name: string) => {
    if (!expandedClients.has(name)) {
      setSelectedVersionByClient((current) => {
        if (!(name in current)) return current;
        const next = { ...current };
        delete next[name];
        return next;
      });
    }
    setExpandedClients((current) => {
      return current.has(name) ? new Set() : new Set([name]);
    });
  };

  const handleQuickCreateSession = async (client: ClientInfo) => {
    if (creatingStudioClientsRef.current.has(client.path)) return;
    creatingStudioClientsRef.current.add(client.path);
    setCreatingStudioClients(new Set(creatingStudioClientsRef.current));
    let created: StudioSession;
    try {
      // Check the client folder before creating a remote session.
      await invoke('restream_client_sessions', { clientPath: client.path });
      created = await createStudioSession(parseClientLabel(client.name).name);
    } catch (error) {
      notify(`Could not confirm session creation. Check Studio before retrying. ${String(error)}`, "error");
      creatingStudioClientsRef.current.delete(client.path);
      setCreatingStudioClients(new Set(creatingStudioClientsRef.current));
      return;
    }
    try {
      let saveError = '';
      try { await invoke('restream_associate_session', { clientPath: client.path, session: created }); }
      catch (error) { saveError = String(error); }
      setStudioRequests(current => ({ ...current, [client.path]: (current[client.path] ?? 0) + 1 }));
      if (projectRootRef.current === projectRoot) setExpandedClients(new Set([client.name]));
      let clipboardError = '';
      try { await writeText(created.url); }
      catch (error) { clipboardError = String(error); }
      if (saveError || clipboardError) {
        notify(`Session created.${saveError ? ` Could not save it to the client folder: ${saveError}. Link it from Studio instead of creating another.` : ''}${clipboardError ? ` Could not copy the link: ${clipboardError}.` : ' Link copied to clipboard.'} ${created.url}`, "error");
      } else {
        notify('Session created. Link copied to clipboard.', "success");
      }
    } finally {
      creatingStudioClientsRef.current.delete(client.path);
      setCreatingStudioClients(new Set(creatingStudioClientsRef.current));
    }
  };

  const handleAddClient = async () => {
    if (creatingClient || (isHuddleClientType(newClientType) && newClientSponsored === null)) return;
    if (!projectRoot) {
      notifyError("Choose a Project Root first.");
      return;
    }
    const baseName = newClientName.trim();
    const issue = identityError(newIdentity);
    if (issue) { notifyError(issue); return; }
    if (!workspaceConfig || workspaceDiscovery?.status !== "valid") {
      notifyError("A validated shared workspace configuration is required before creating clients.");
      return;
    }
    if (!currentWorkspaceProject) {
      notifyError(`Project folder "${projectRoot.split(/[\\/]/).filter(Boolean).pop() ?? projectRoot}" is missing from the shared workspace project catalog.`);
      return;
    }
    if (!projectProfile) {
      notifyError(`No workspace profile is assigned to "${currentWorkspaceProject.name}". Assign it in Workspace settings > Project profiles.`);
      return;
    }
    if (!projectClientTypes.length) {
      notifyError(`Workspace profile "${projectProfile.name}" has no valid client types assigned.`);
      return;
    }
    if (!baseName || (needsProjectSeason && (projectSeasons.loading || projectSeasons.creating || !projectSeasons.season))) return;
    const normalized = `${normalizeClientInput(baseName)}_${newClientType.toUpperCase()}`;
    if (!normalized) return;

    setCreatingClient(true);
    try {
      await invoke("create_client", {
        projectRoot,
        clientName: normalized,
        identity: newIdentity,
        clientType: newClientType,
        sponsored: isHuddleClientType(newClientType) && newClientSponsored === true,
        season: needsProjectSeason ? projectSeasons.season : null,
        huddleTemplate: (selectedWorkspaceClientType?.featureOptions.premiere_project?.length ?? 0) > 1 ? huddleTemplate : null,
        resourceMappings: workspaceLocalMappings,
      });
      setNewIdentity(identityFromName(""));
      setNewClientSponsored(null);
      setNewClientType(defaultProjectClientType);
      setHuddleTemplate("VIDEO_CALL");
      setShowNewClientForm(false);
        await refreshClients(undefined, false);
    } catch (err) {
      notifyError(String(err));
    } finally {
      setCreatingClient(false);
    }
  };

  const handleFixClient = async (client: ClientInfo) => {
    await invoke("fix_client", {
      projectRoot,
      clientName: client.name,
    });
    await refreshClients(projectRoot, true, true, true);
  };

  const handlePublishClip = async (client: ClientInfo, clip: ClientClip) => {
    if (busy || (publishingClientPath && !clipPublishQueue.length) || !client.export_status.final_filename || clip.current || queuedClipPaths.current.has(clip.path)) return;
    queuedClipPaths.current.add(clip.path);
    setClipPublishQueue(queue => [...queue, {clientPath:client.path,clip}]);
  };

  useEffect(() => {
    const job = clipPublishQueue[0];
    if (!job || busy || activePublishingClientPath || processingClip.current) return;
    processingClip.current = true;
    setPublishingClientPath(job.clientPath);
    setPublishProgress({ client_path: job.clientPath, stage: "clips", completed: 0, total: 0 });
    void (async () => {
      try {
        const { name, size, modified_ms, sha256 } = job.clip;
        const message = await invoke<string>("publish_client_clips", {
          clientPath: job.clientPath, clipSelections: [{ name, size, modified_ms, sha256 }],
        });
        notify(message, "success");
      } catch (error) {
        notify(`Could not publish ${job.clip.name}: ${String(error)}`, "error");
      } finally {
        queuedClipPaths.current.delete(job.clip.path);
        processingClip.current = false;
        setClipPublishQueue(queue => queue.filter(item => item !== job));
        setPublishingClientPath(null);
        setPublishProgress(null);
      }
    })();
  }, [clipPublishQueue, busy, activePublishingClientPath]);

  const handlePromoteLatest = async (client: ClientInfo) => {
    const exportStatus = client.export_status;
    if (!exportStatus.latest_filename || exportStatus.issue) return;
    setPublishingClientPath(client.path);
    setPublishProgress({ client_path: client.path, stage: "main", completed: 0, total: 0 });
    setPromotionError("");
    try {
      const selectedClips=promotionClips.filter(clip=>promotionClipSelection.has(clip.name)).map(({name,size,modified_ms,sha256})=>({name,size,modified_ms,sha256}));
      setPendingPromotion(null);
      const message = await invoke<string>("promote_latest_export", {clientPath:client.path,expectedFilename:exportStatus.latest_filename,selectedClips});
      setPublishFailedClientPaths((current) => {
        const next = new Set(current);
        next.delete(client.path);
        return next;
      });
      notify(message, "success");
      setPendingPromotion(null);
      try {
        await refreshClients(projectRoot, false, true, false, [client.name]);
      } catch (err) {
        notifyError(`Published, but project status could not refresh: ${String(err)}`);
      }
    } catch(err) {
      setPublishFailedClientPaths((current) => new Set(current).add(client.path));
      const message=String(err); setPromotionError(message); notifyError(`Publish needs attention: ${message}`);
      void refreshClients(projectRoot, false, true, false, [client.name]).catch((refreshError) => console.warn("Could not refresh failed publish status", refreshError));
    } finally {
      setPublishingClientPath(null);
      setPublishProgress(null);
    }
  };

  const toggleManualPublished = async (client: ClientInfo) => {
    const next = { ...manualPublishedPaths };
    if (next[client.path]) delete next[client.path];
    else next[client.path] = true;
    try {
      await saveConfigValue("manualPublishedClients", next);
      try {
        const key = "pepper.manualPublishedAt." + client.path;
        if (next[client.path]) localStorage.setItem(key, String(Date.now()));
        else localStorage.removeItem(key);
      } catch { /* The publish mark itself is already saved. */ }
      setManualPublishedPaths(next);
      notify(next[client.path] ? "Client marked as published" : "Published mark removed", "success");
    } catch (error) { notifyError(`Could not save published status: ${String(error)}`); }
  };

  const toggleClientPinned = async (client: ClientInfo) => {
    if (pinSavePendingRef.current) return;
    pinSavePendingRef.current = true;
    setPinSaving(true);
    const pinned = !client.pinned;
    try {
      await invoke("set_client_pinned", { clientPath: client.path, pinned });
      // Cached startup positions may include an earlier pin order.
      setClients(current => current.map(({ cacheOrder: _order, ...item }) => item.path === client.path ? { ...item, pinned } : item));
    } catch (error) {
      notify(`Could not save client pin: ${String(error)}`, "error");
    } finally {
      pinSavePendingRef.current = false;
      setPinSaving(false);
    }
  };

  const toggleClientSponsored = async (client: ClientInfo) => {
    const sponsored = !client.sponsored;
    try {
      await invoke("set_client_sponsored", { clientPath: client.path, sponsored });
      setClients(current => current.map(item => item.path === client.path ? { ...item, sponsored } : item));
      notify(sponsored ? "Client marked as sponsored" : "Sponsorship removed", "success");
    } catch (error) {
      notify(`Could not save sponsorship: ${String(error)}`, "error");
    }
  };

  const handleUnpublish = async (client: ClientInfo) => {
    setPublishingClientPath(client.path);
    try {
      let message = "Published mark removed";
      if (isFinalised(client)) {
        message = await invoke<string>("unpublish_final", { clientPath: client.path });
      }
      if (manualPublishedPaths[client.path]) {
        const next = { ...manualPublishedPaths };
        delete next[client.path];
        await saveConfigValue("manualPublishedClients", next);
        setManualPublishedPaths(next);
      }
      notify(message, "success");
      await refreshClients(undefined, false, true);
    } catch (error) {
      notifyError(`Could not unpublish client: ${String(error)}`);
      void refreshClients(undefined, false, true).catch((refreshError) => console.warn("Could not refresh client after unpublish failure", refreshError));
    } finally {
      setPublishingClientPath(null);
    }
  };

  const toggleStatusWarnings = async (client: ClientInfo) => {
    const next = { ...suppressedStatusPaths };
    if (next[client.path]) delete next[client.path];
    else next[client.path] = true;
    try {
      await saveConfigValue("suppressedClientStatusWarnings", next);
      setSuppressedStatusPaths(next);
      notify(next[client.path] ? "Status warnings hidden" : "Status warnings restored", "success");
    } catch (error) { notifyError(`Could not save warning preference: ${String(error)}`); }
  };

  const buildUndoBatch = (entries: SortEntry[]): UndoEntry[] => {
    return entries
      .filter((entry) => entry.result === "ok")
      .map((entry) => ({
        source_path: entry.source_path,
        dest_path: entry.dest_path,
        operation: entry.operation,
      }));
  };

  function cancelClientDrop(clientPath: string) {
    const next = { ...pendingClientDropsRef.current };
    delete next[clientPath];
    pendingClientDropsRef.current = next;
    setPendingClientDrops(next);
  }

  function updateClientDropChoices(clientPath: string, choices: DropChoices) {
    const pending = pendingClientDropsRef.current[clientPath];
    if (!pending) return;
    pendingClientDropsRef.current = { ...pendingClientDropsRef.current, [clientPath]: { ...pending, choices } };
    setPendingClientDrops(pendingClientDropsRef.current);
  }

  function confirmClientDrop(clientPath: string, choices: DropChoices) {
    const pending = pendingClientDropsRef.current[clientPath];
    if (!pending?.preview || pending.error || busyRef.current) return;
    const groups = pending.preview.groups ?? [];
    if (groups.some(group => !choices[group.kind])) return;
    const routes = groups.map(group => ({ folder: choices[group.kind], paths: group.paths }));
    cancelClientDrop(clientPath);
    void handleSortDrop(pending.client, pending.preview.paths, undefined, routes.length ? undefined : pending.folder, pending.projectRoot, routes.length ? routes : undefined);
  }

  async function queueClientDrop(client: ClientInfo, paths: string[], _meta?: { queued: number; skipped: number }, folder?: string) {
    if (busyRef.current || !paths.length) return;
    const pending: PendingClientDrop = { id: crypto.randomUUID(), client, projectRoot: projectRootRef.current, paths, folder: folder ?? "", preview: null, error: null, choices: {} };
    pendingClientDropsRef.current = { ...pendingClientDropsRef.current, [client.path]: pending };
    setPendingClientDrops(pendingClientDropsRef.current);
    try {
      const preview = await invoke<DropPreview>("media_drop_preview", { clientPath: client.path, destinationFolder: folder ?? null, paths });
      if (pendingClientDropsRef.current[client.path]?.id !== pending.id) return;
      pendingClientDropsRef.current = { ...pendingClientDropsRef.current, [client.path]: { ...pending, preview } };
    } catch (error) {
      if (pendingClientDropsRef.current[client.path]?.id !== pending.id) return;
      pendingClientDropsRef.current = { ...pendingClientDropsRef.current, [client.path]: { ...pending, error: String(error) } };
    }
    setPendingClientDrops(pendingClientDropsRef.current);
  }

  async function handleSortDrop(
    client: ClientInfo,
    paths: string[],
    _meta?: { queued: number; skipped: number },
    destinationFolder?: string,
    rootOverride?: string,
    destinationRoutes?: { folder: string; paths: string[] }[],
  ) {
    let root = rootOverride ?? projectRoot;
    if (!root) {
      try {
        await CONFIG_STORE.init();
        const savedRoot = await CONFIG_STORE.get<string>("projectRoot");
        if (typeof savedRoot === "string" && savedRoot.trim()) {
          root = savedRoot;
          setProjectRoot(savedRoot);
        }
      } catch {
        // fall through to error
      }
    }
    if (!root) {
      notifyError("Choose a Project Root first (or reselect it if the app lost it).");
      return;
    }
    if (!paths.length) {
      notifyError("No files detected in drop.");
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;

    setSortingClientPath(client.path);
    setBusy(true);
    setProgress({ processed: 0, total: paths.length, current: "", result: "", bytes_done: 0, bytes_total: 0 });
    try {
      const result = await invoke<SortResult>("sort_files", {
        projectRoot: root,
        clientName: client.name,
        destinationFolder,
        destinationRoutes,
        mode,
        operation: "copy",
        dryRun: false,
        paths,
      });
      setLastBatch(buildUndoBatch(result.entries));
      setLastSummary(
        `${result.processed} processed • ${result.failed} failed • ${result.skipped} skipped`
      );
      notify(
        `Complete • ${result.processed} processed • ${result.failed} failed • ${result.skipped} skipped`,
        result.failed ? "error" : "success"
      );
      if (projectRootRef.current === root) await refreshClients(root, false);
    } catch (err) {
      notify(`Transfer failed: ${String(err)}`, "error");
    } finally {
      setSortingClientPath(null);
      busyRef.current = false;
      setBusy(false);
      if (pendingRefreshRef.current) {
        pendingRefreshRef.current = false;
        watcherRefreshAllRef.current = false;
        watcherChangedClientsRef.current.clear();
        const visibleRoot = projectRootRef.current;
        if (visibleRoot) await refreshClients(visibleRoot, false);
      }
    }
  };

  const handleUndo = async () => {
    if (!lastBatch.length) return;
    setBusy(true);
    try {
      const result = await invoke<UndoResult>("undo_batch", {
        entries: lastBatch,
      });
      const summary = `Undo complete • ${result.processed - result.failed} ok • ${result.failed} failed`;
      setLastSummary(summary);
      notify(summary, result.failed ? "error" : "success");
      setLastBatch([]);
      await refreshClients();
    } catch (err) {
      notifyError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const formatOpenError = (path: string, err: unknown) => {
    const message = String(err ?? "");
    const lower = message.toLowerCase();
    if (
      lower.includes("not allowed") ||
      lower.includes("permission") ||
      lower.includes("access is denied") ||
      lower.includes("denied")
    ) {
      return `Failed to open folder: ${path}. Access blocked by app permissions or OS policy. If this is a network drive, confirm it is mapped for this user and reopen the app. Details: ${message}`;
    }
    return `Failed to open folder: ${path}. ${message}`;
  };

  const handleOpenFolder = async (path: string) => {
    if (!path) return;
    try {
      await invoke("open_folder", { path });
    } catch (err) {
      notifyError(formatOpenError(path, err));
    }
  };

  const handleOpenFileLocation = async (path: string) => {
    try {
      await invoke("open_file_location", { path });
    } catch (err) {
      notifyError(formatOpenError(path, err));
    }
  };

  const handleOpenFinal = async (client: ClientInfo) => {
    await handleOpenFolder(`${client.path.replace(/[\\/]+$/, "")}\\04_FINAL`);
  };

  const handleLogOpen = async () => {
    if (!projectRoot) return;
    try {
      const hasLogs = await invoke<boolean>("project_has_sort_logs", { projectRoot });
      if (!hasLogs) {
        notify("No sort logs have been recorded for this project yet.", "info");
        return;
      }
      await invoke("open_folder", { path: `${projectRoot}/_logs` });
    } catch (err) {
      notify(formatOpenError(`${projectRoot}/_logs`, err), "error");
    }
  };

  const handleDropEvent = (event: DragEvent<HTMLDivElement>, client: ClientInfo) => {
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files);
    const paths = files
      .map((file) => (file as unknown as { path?: string }).path)
      .filter((path): path is string => typeof path === "string");
    const target = mediaDropTarget(event.clientX, event.clientY);
    setDragTarget(null);
    hoverClientRef.current = null;
    setDragActive(false);
    if ((target.folder || target.mixed) && paths.length) {
      void queueClientDrop(client, paths, undefined, target.folder);
    }
  };

  const handleSortDragOver = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (DEBUG_ENABLED) {
      if (lastLogTsRef.current === 0) {
        invoke("clear_debug_log", {}).catch(() => undefined);
        lastLogTsRef.current = Date.now();
      }
      setDebugInfo((prev) =>
        prev
          ? {
              ...prev,
              client: { x: event.clientX, y: event.clientY },
            }
          : {
              physical: { x: 0, y: 0 },
              logical: { x: 0, y: 0 },
              client: { x: event.clientX, y: event.clientY },
            }
      );
    }
    try {
      await getCurrentWindow().setFocus();
    } catch {
      // ignore focus errors
    }
  };

  const clientRowActions = useClientRowActions({
    onIdentitySaved: (path,identity) => setClients(current => current.map(row => row.path === path ? {...row,identity} : row)),
    addAnotherVideo: (client:ClientInfo) => {
      const parsed = parseClientLabel(client.name);
      const type = projectClientTypes.find(t => t.id.toLowerCase() === (client.client_type || parsed.type)?.toLowerCase());
      if (!type) { notify("This client type is unavailable in this project", "error"); return; }
      const companies = client.identity?.companies.map(c => ({ id:crypto.randomUUID(), name:c.name }));
      setNewIdentity(companies?.length ? {companies,people:[]} : identityFromName(parsed.name));
      setNewClientType(type.id);
      setNewClientSponsored(Boolean(client.sponsored));
      setHuddleTemplate(client.huddle_template === "VIDEO_CALL" ? "VIDEO_CALL" : "PHYSICAL");
      if (client.season) projectSeasons.setSeason(client.season);
      setShowNewClientForm(true);
      tableScrollRef.current?.scrollTo({top:0});
    },
    editClientIdentity, confirmClientDrop, updateClientDropChoices, cancelClientDrop, toggleClientExpanded, openPepperContextMenu, handleOpenFolder, copyFromContextMenu, handleQuickCreateSession, refreshClients, handleUnpublish, toggleClientSponsored, toggleClientPinned, handlePublishClip, notify, toggleManualPublished, toggleStatusWarnings, handleSortDragOver, setDragTarget, handleDropEvent, setPendingPromotion, handleFixClient, handleOpenFinal, handleOpenFileLocation, setSelectedVersionByClient, setPendingFrameIoUpload, uploadApprovalToFrameIo, copyFrameIoShareLink, removeFrameIoUpload,
  });

  return (
    <div
      className={`app ${screen === "sort" ? "sort-mode" : ""}`}
      onContextMenu={(event) => {
        if ((event.target as HTMLElement).closest("input, textarea, [contenteditable='true']")) return;
        event.preventDefault();
      }}
    >
      {identityClient && createPortal(<div style={{position:"fixed",inset:0,zIndex:10000,background:"#0009",display:"grid",placeItems:"center"}} onClick={e=>{if(e.target===e.currentTarget&&!identitySaving)setIdentityClient(null);}}>
        <section className={namesOnly ? "identity-dialog company-override" : "identity-dialog"} role="dialog" aria-modal="true" aria-label={namesOnly ? "Override company name" : "Edit client details"} onKeyDown={e=>{if(e.key==="Escape"&&!identitySaving)setIdentityClient(null);}}>
          {namesOnly ? <>
            <h3>Override company name</h3>
            <fieldset className="identity-editor" disabled={identitySaving}>
              {identityDraft.companies.map((company,index) => <div className="identity-line" key={company.id}>
                <label>Company name<input autoFocus={index===0} value={company.name}
                  onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();void saveIdentity();}}}
                  onChange={event=>setIdentityDraft({...identityDraft,companies:identityDraft.companies.map(c=>c.id===company.id?{...c,name:event.target.value}:c)})}/></label>
              </div>)}
            </fieldset>
            <small>Folder stays <strong>{identityClient.name}</strong></small>
          </> : <><h3>Edit details</h3><ClientIdentityEditor value={identityDraft} onChange={setIdentityDraft} disabled={identitySaving}/></>}
          {identitySaveError&&<p role="alert">{identitySaveError}</p>}
          <footer><HelpLink topic="projects" /><button className="ghost" disabled={identitySaving} onClick={()=>setIdentityClient(null)}>Cancel</button><button className="primary" disabled={identitySaving} onClick={()=>void saveIdentity()}>{identitySaving?"Saving?":"Save"}</button></footer>
        </section></div>,document.body)}
      {pepperContextMenu && (
        <div
          ref={pepperContextMenuRef}
          className={`pepper-context-menu${pepperContextMenu.items[0]?.icon ? " client-menu" : ""}`}
          role="menu"
          tabIndex={-1}
          aria-label={`${pepperContextMenu.title} menu`}
          onContextMenu={event => event.preventDefault()}
          onKeyDown={event => {
            if (event.key === "Tab") { setPepperContextMenu(null); return; }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
            if (!buttons.length) return;
            const current = buttons.findIndex(button => button === document.activeElement);
            const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
              : event.key === "ArrowDown" ? (current + 1) % buttons.length
              : (current <= 0 ? buttons.length : current) - 1;
            buttons[next].focus();
          }}
        >
          <div className="pepper-context-menu-title" title={pepperContextMenu.title}>{pepperContextMenu.title}</div>
          {pepperContextMenu.items.map(({ icon: Icon, ...item }, index) => (
            <Fragment key={`${item.label}-${index}`}>
              {item.section && <div className="pepper-menu-section">{item.section}</div>}
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={`pepper-context-menu-item${item.separatorBefore ? " has-separator" : ""}${item.danger ? " danger" : ""}`}
                disabled={item.disabled}
                onClick={() => {
                  setPepperContextMenu(null);
                  item.action();
                }}
              >
                {Icon && <Icon size={14} aria-hidden="true"/>}
                {item.label}
              </button>
            </Fragment>
          ))}
        </div>
      )}
      {DEBUG_ENABLED && debugPoint && screen === "sort" && (
        <div className="debug-layer">
          <div className="debug-hit" style={{ left: debugPoint.x, top: debugPoint.y }} />
        </div>
      )}
      <header
        className="topbar"
        data-tauri-drag-region
      >
        <div className="topbar-brand" data-tauri-drag-region aria-label="Pepper">
          <span className="topbar-brand-icon" aria-hidden="true">
            <img src={pepperIcon} alt="" />
          </span>
          <span className="topbar-brand-wordmark">Pepper</span>
        </div>
        <div className="topbar-actions window-controls">
          {!ingestOpen && (
            <button type="button" className="window-control ps-ingest" disabled={!projectRoot}
              aria-label="Import media" data-pepper-tooltip={ingestHint}
              onClick={() => setIngestOpen(true)}>
              {ingestActivity ? <LoaderCircle size={16} className="spinning"/> : <Import size={17}/>}
              {ingestActivity?.percent != null && <span>{Math.floor(ingestActivity.percent)}%</span>}
            </button>
          )}
          <Jobs names={computerNames.names} workspace={workspaceRoot} pool={approvalPool} advanced={advancedMode} />
          <div className="notification-center" ref={notificationCenterRef}>
            {lowStorageWarnings.length > 0 && <button
              type="button"
              className="notification-storage-alert"
              aria-label={`Low storage warning: ${lowStorageWarnings.join(" ")}`}
              title={lowStorageWarnings.join("\n")}
              onClick={() => setShowNotificationMenu(true)}
            ><TriangleAlert size={16} aria-hidden="true" /></button>}
            <button
              type="button"
              className="notification-bell"
              aria-label={`Notifications${activeNotifications.length ? `, ${activeNotifications.length} in progress` : ""}${unreadNotificationCount ? `, ${unreadNotificationCount} unread` : ""}`}
              data-active={activeNotifications.length > 0}
              aria-expanded={showNotificationMenu}
              title="Notifications"
              onClick={() => setShowNotificationMenu(!showNotificationMenu)}
            >
              <Bell size={17} aria-hidden="true" />
              {activeNotifications.length > 0 && <span className="notification-bell-active" aria-hidden="true"/>}
              {unreadNotificationCount > 0 && <span className="notification-count">{unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}</span>}
            </button>
            {preview && (
              <div key={preview.id} className="notification-popover notification-preview" role="status">
                <button type="button" className={`notification-entry ${preview.tone}`} onClick={() => setShowNotificationMenu(true)}>
                  <span className="notification-entry-mark" aria-hidden="true" />
                  <span className="notification-preview-text">{preview.message}</span>
                </button>
              </div>
            )}
            {showNotificationMenu && (
              <section className="notification-popover" aria-label="Notification history">
                <header className="notification-popover-heading">
                  <div className="notification-popover-title">
                    <strong>Notifications</strong>
                    <span>{activeNotifications.length ? `${activeNotifications.length} in progress` : notificationHistory.length ? `${notificationHistory.length} recent` : "Up to date"}</span>
                  </div>
                  <button type="button" disabled={notificationHistory.length === 0} onClick={() => setNotifications(current => ({ ...current, history: [] }))} aria-label="Clear notification history" title="Clear history"><Trash2 size={14} /></button>
                </header>
                {lowStorageWarnings.length > 0 && <div className="notification-storage-warnings" role="status">
                  <TriangleAlert size={14} aria-hidden="true" />
                  <ul>{lowStorageWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
                </div>}
                <NotificationActivities activities={activeNotifications}/>
                {notificationHistory.length === 0 ? (
                  <p className="notification-empty">{activeNotifications.length ? "No recent notifications." : lowStorageWarnings.length ? "No other notifications yet." : "No notifications yet."}</p>
                ) : (
                  <ul>
                    {notificationHistory.map((entry) => (
                      <li key={entry.id} className={`notification-entry ${entry.tone}`}>
                        <span className="notification-entry-mark" aria-hidden="true" />
                        <div><p>{entry.message}</p><time dateTime={new Date(entry.createdAt).toISOString()}>{formatUiDateTime(entry.createdAt)}</time></div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
          <Help context={pendingPromotion ? "publish" : pendingFrameIoUpload || pendingFrameIoRemoval ? "frameio" : showAdvancedMenu ? "settings" : ingestOpen ? "import" : showUndoConfirm ? "status" : showNewClientForm || showProjectMenu || showProjectCreate || identityClient ? "projects" : "overview"} />
          <button
            type="button"
            className="window-control"
            aria-label="Settings"
            aria-expanded={showAdvancedMenu}
            aria-controls="pepper-settings"
            title="Settings"
            onClick={() => {
              setShowNotificationMenu(false);
              setSettingsSection("general");
              setShowAdvancedMenu(true);
            }}
          >
            <Settings size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="window-control minimize"
            aria-label="Minimize Pepper"
            title="Minimize"
            onClick={() => void getCurrentWindow().minimize()}
          >
            <Minus size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="window-control"
            aria-label="Maximize Pepper"
            title="Maximize"
            onClick={() => void getCurrentWindow().toggleMaximize()}
          >
            <Square size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="window-control close"
            aria-label="Close Pepper"
            title="Close"
            onClick={() => void getCurrentWindow().close().catch(error => notify(`Could not close Pepper: ${String(error)}`, "error"))}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Keep each pending queue mounted until its last save or copy settles. */}
      {Array.from(new Set([...ingestJobs.keys(),...(ingestOpen?[projectRoot]:[])])).map(root=>
        <IngestWorkspace key={root} visible={ingestOpen&&root===projectRoot}
          onBackgroundError={error=>notify(fileContext(root)+' - '+error,'error')}
          onOrganised={()=>{if(projectRootRef.current===root)void refreshClients(root,false,true).catch(console.error);}}
          computerNames={computerNames.names} currentMachine={computerNames.machine} projectRoot={root} projectTitle={formatProjectName(root.split(/[\\/]/).filter(Boolean).slice(-1)[0] || "Import media")} clients={clients} clientTypes={projectClientTypes} defaultClientType={defaultProjectClientType} onActivityChange={trackIngest} onBack={()=>setIngestOpen(false)} onCreateClient={async(name,clientMode,template,season,sponsored,identity)=>{await invoke("create_client",{projectRoot,clientName:`${normalizeClientInput(name)}_${clientMode.toUpperCase()}`,clientType:clientMode,identity:identity??identityFromName(name),sponsored:sponsored??false,season:season||null,huddleTemplate:(workspaceConfig?.clientTypes.find(type=>type.id===clientMode)?.featureOptions.premiere_project?.length??0)>1?template:null,resourceMappings:workspaceLocalMappings});await refreshClients(undefined,false);}} />)}
      {!ingestOpen && <div className="app-content">
        <section className="panel">
          <div className="panel-project-root client-toolbar">
            {boardOpen ? <strong className="wb-title">All projects</strong> : (
              <ProjectSwitcher projects={availableProjectRoots} current={activeProject}
                onProjectMenu={(event, project) => {
                  setShowProjectMenu(false);
                  openPepperContextMenu(event, projectTitle(project.name), [
                    { icon: FolderOpen, label: "Open project folder", action: () => void handleOpenFolder(project.path) },
                  ]);
                }}
                open={showProjectMenu} onOpen={setShowProjectMenu}
                choose={path => { setBoardTarget(null); setSearch(""); void changeProjectRoot(path); }}
                create={() => {
                  if (projectShowCatalog) setProjectCreateError("");
                  setShowProjectCreate(true);
                }}/>
            )}
            <div className="client-tools">
              <label className="activity-sort">
                <ArrowUpDown size={14} aria-hidden="true"/>
                <select aria-label={boardOpen ? "Sort board" : "Sort clients"}
                  value={boardOpen ? boardSort : clientSort.column}
                  onChange={e => boardOpen ? setBoardSort(e.target.value as BoardOrder)
                    : setClientSort({ column: e.target.value as ClientSort["column"], direction: "asc" })}>
                  {Object.entries(boardOpen ? boardOrders : clientOrders).map(([key,label]) =>
                    <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <div className="client-search" data-active={!!viewSearch}>
                <Search size={16} strokeWidth={1.75} aria-hidden="true" />
                <input ref={clientSearch} type="search" aria-label={searchPrompt}
                  placeholder={searchPrompt} value={viewSearch}
                  onChange={event => setViewSearch(event.target.value)}
                  onKeyDown={event => {
                    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    setViewSearch("");
                    event.currentTarget.blur();
                  }}/>
                {viewSearch && <button type="button" className="client-search-clear" aria-label="Clear search"
                  onClick={() => { setViewSearch(""); clientSearch.current?.focus(); }}><X size={14}/></button>}
              </div>
              {typeFilter && <button className="compact-filter" onClick={() => setVideoTypeFilter("")} title="Clear video type filter">
                {clientTypeLabel(typeFilter, workspaceTypeNames)} <X size={13}/>
              </button>}
              {booking && <button type="button" className="compact-filter" onClick={() => setBookingFilter(null)}
                aria-label={`Clear ${booking} filter`} title={`Clear ${booking} filter`}>
                {booking} <X size={13}/>
              </button>}
              {!boardOpen && <div className="client-toolbar-actions">
                {clientRefreshFailedRoot === projectRoot && cachedClientNames.size > 0 &&
                  <span className="client-cache-warning" role="status">Cached · refresh failed</span>}
                {advancedMode && <button
                  type="button"
                  className="ghost icon-button refresh-button"
                  onClick={() => void refreshClients()}
                  disabled={!projectRoot || loading}
                  aria-label="Refresh clients"
                  title={lastClientsCheckedAt ? `Last updated ${formatUiDateTime(lastClientsCheckedAt)}` : "Refresh clients"}
                >
                  <RefreshCw size={16} strokeWidth={1.9} aria-hidden="true" />
                </button>}
                <button
                  type="button"
                  className="ghost new-client-button"
                  disabled={!projectRoot || creatingClient}
                  aria-expanded={showNewClientForm}
                  aria-label="New client"
                  title="New client"
                  onClick={() => {
                    if (!showNewClientForm) tableScrollRef.current?.scrollTo({ top: 0 });
                    setShowNewClientForm(current => !current);
                  }}
                >
                  <Plus size={18} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>}
            </div>
            <div className="ps-tabs" role="group" aria-label="Workspace view">
              <button aria-label="Clients" data-pepper-tooltip="Clients" aria-pressed={!boardOpen} onClick={() => { setBoardTarget(null); setBoardOpen(false); }}><List size={15} strokeWidth={1.75}/></button>
              <button aria-label="Board" data-pepper-tooltip="Board" aria-pressed={boardOpen} onClick={() => { setShowProjectMenu(false); if (!boardOpen) setBoardQuery(""); setBoardOpen(true); }}>
                <Columns3 size={15} strokeWidth={1.75}/>
              </button>
            </div>
          </div>
          <WorkspaceBoard order={boardSort} currentRoot={projectRoot} currentClients={clientListReady && !cachedClientNames.size ? sortedClients : undefined}
            active={boardOpen} opening={boardTarget?.path} typeNames={workspaceTypeNames}
            query={boardQuery} key={workspaceRoot} workspace={workspaceRoot} projects={availableProjectRoots}
            onClientMenu={advancedMode ? (event, client, label) => {
              openPepperContextMenu(event, label, [
                publishedStatusItem(client, Boolean(manualPublishedPaths[client.path]), toggleManualPublished),
              ]);
            } : undefined}
            manual={manualPublishedPaths} published={isFinalised} publishing={publishingClientPath} progress={publishProgress}
            review={(client, copy) => reviewStatus(client, copy, frameIoProgress, frameIoBusyPath, frameIoConfig, frameIoConfigured)}
            frameIoEnabled={frameIoConfigured}
            pool={approvalPool} visit={(project,client) => {
              setSearch("");
              setExpandedClients(new Set());
              setVideoTypeFilter("");
              setBookingFilter(null);
              setBoardTarget({root:project.path,path:client.path});
              void changeProjectRoot(project.path);
            }}/>
          <div className="ps-clients-view" hidden={boardOpen}>
          {advancedStats && (
            <details className="advanced-stats-disclosure">
              <summary>Project stats</summary>
              <div className="advanced-stats" aria-label="Project process statistics">
              <div className="advanced-stat">
                <span>Clients with valid exports</span>
                <strong>{advancedStats.updating ? "Updating" : `${advancedStats.exportClientCount} / ${advancedStats.clientCount}`}</strong>
                <small>{advancedStats.exportIssueCount ? `${advancedStats.exportIssueCount} export scan issues excluded` : "Source export history found"}</small>
              </div>
              <div className="advanced-stat">
                <span>Average source versions</span>
                <strong>{advancedStats.updating ? "Updating" : advancedStats.averageVersions === null ? "N/A" : advancedStats.averageVersions.toFixed(1)}</strong>
                <small>{advancedStats.totalVersions} versions across {advancedStats.exportClientCount} clients</small>
              </div>
              <div className="advanced-stat">
                <span>Latest export approval ready</span>
                <strong>{advancedStats.updating ? "Updating" : `${advancedStats.approvalReadyCount} / ${advancedStats.exportClientCount}`}</strong>
                <small>{advancedStats.exportClientCount ? `${Math.round(advancedStats.approvalReadyCount / advancedStats.exportClientCount * 100)}% of exported clients` : "No clients with exports"}</small>
              </div>
              <div className="advanced-stat">
                <span>Current FINAL published</span>
                <strong>{advancedStats.updating ? "Updating" : `${advancedStats.finalCurrentCount} / ${advancedStats.exportClientCount}`}</strong>
                <small>Manual overrides are excluded</small>
              </div>
              <div className="advanced-stat">
                <span>Awaiting approval</span>
                <strong>{advancedStats.updating ? "Updating" : advancedStats.awaitingApprovalCount}</strong>
                <small>Latest export has no approval copy in progress</small>
              </div>
              <div className="advanced-stat">
                <span>Awaiting FINAL</span>
                <strong>{advancedStats.updating ? "Updating" : advancedStats.awaitingFinalCount}</strong>
                <small>Latest export has no current FINAL</small>
              </div>
              <div className="advanced-stat">
                <span>Average approval to FINAL</span>
                <strong>{advancedStats.updating ? "Updating" : formatAverageDuration(advancedStats.averageApprovalToPublishMs)}</strong>
                <small>Approval file to FINAL time; legacy uses available file timestamps ({advancedStats.approvalPublishSampleCount} clients)</small>
              </div>
              <div className="advanced-stat">
                <span>Manual published overrides</span>
                <strong>{advancedStats.updating ? "Updating" : advancedStats.manualOverrideCount}</strong>
                <small>Overrides set in Advanced mode</small>
              </div>
              </div>
            </details>
          )}
          {DEBUG_ENABLED && debugInfo && (
            <div className="debug-info">
              <div className="debug-row">
                <span>phys:</span>
                <span>{Math.round(debugInfo.physical.x)}, {Math.round(debugInfo.physical.y)}</span>
              </div>
              <div className="debug-row">
                <span>log:</span>
                <span>{Math.round(debugInfo.logical.x)}, {Math.round(debugInfo.logical.y)}</span>
              </div>
              {debugInfo.client && (
                <div className="debug-row">
                  <span>client:</span>
                  <span>{Math.round(debugInfo.client.x)}, {Math.round(debugInfo.client.y)}</span>
                </div>
              )}
              <div className="debug-row">
                <span>note:</span>
                <span>auto-hides after 8s</span>
              </div>
              <button
                className="debug-toggle"
                onClick={async () => {
                  const payload = `phys: ${Math.round(debugInfo.physical.x)}, ${Math.round(
                    debugInfo.physical.y
                  )}\nlog: ${Math.round(debugInfo.logical.x)}, ${Math.round(
                    debugInfo.logical.y
                  )}\nclient: ${
                    debugInfo.client
                      ? `${Math.round(debugInfo.client.x)}, ${Math.round(debugInfo.client.y)}`
                      : "n/a"
                  }`;
                  try {
                    await writeText(payload);
                    setCopiedDebug(true);
                  } catch (err) {
                    notifyError(`Clipboard failed: ${String(err)}`);
                  }
                }}
              >
                {copiedDebug ? "Copied" : "Copy"}
              </button>
            </div>
          )}
          <ClientScrollArea
            onDragOver={screen === "sort" ? handleSortDragOver : undefined}
            scrollRef={tableScrollRef}
          >
            <PublishMotion published={publishedRows} enabled={clientListReady && !boardOpen && !cachedClientNames.size}
              className={`table client-list client-compact ${advancedMode ? "client-list-advanced" : ""}`}>
              {showNewClientForm && <NewClientForm
                project={activeProject && projectTitle(activeProject.name)}
                identity={newIdentity} onIdentity={setNewIdentity}
                types={projectClientTypes} mode={newClientType} onMode={setNewClientType}
                template={huddleTemplate} onTemplate={setHuddleTemplate}
                sponsored={newClientSponsored} onSponsored={setNewClientSponsored}
                seasons={projectSeasons} creating={creatingClient}
                disabled={!workspaceConfig || workspaceDiscovery?.status !== "valid" || !projectProfile}
                error={!workspaceConfig || workspaceDiscovery?.status !== "valid" ? "Connect to the shared workspace to create a client."
                  : !currentWorkspaceProject ? "This project is missing from the shared project catalog."
                  : currentWorkspaceProject && !projectProfile ? "Assign this project to a profile in Workspace settings."
                  : projectProfile && !projectClientTypes.length ? "This profile has no valid client types assigned." : ""}
                onSubmit={() => void handleAddClient()}
                onCancel={() => {
                  setNewIdentity(identityFromName(""));
                  setNewClientSponsored(null);
                  setNewClientType(defaultProjectClientType);
                  setHuddleTemplate("VIDEO_CALL");
                  setShowNewClientForm(false);
                }}
              />}
            <div className="table-row table-head">
              <div className="client-column-heading">
                <button
                  type="button"
                  className="column-sort"
                  onClick={() => toggleClientSort("name")}
                  aria-label={clientSort.column === "name" && clientSort.direction === "asc" ? "Client name: A to Z. Click to sort Z to A" : "Sort client names A to Z"}
                >
                  Client {sortIcon("name")}
                </button>
                <span className="column-label client-type-heading">Video type</span>
              </div>
              <div className="status-column-heading">
                <button
                  type="button"
                  className="column-sort"
                  onClick={() => toggleClientSort("status")}
                  aria-label={clientSort.column === "status" && clientSort.direction === "asc" ? "Status: unfinished first. Click to show finalised first" : "Sort status: unfinished first"}
                  title={clientSort.column === "status" && clientSort.direction === "asc" ? "Show finalised projects first" : "Show unfinished projects first"}
                >
                  Status {sortIcon("status")}
                </button>
              </div>

            </div>
            {loading && visibleClients.length === 0 && clients.length > 0 && (
              <div className="table-row">Loading…</div>
            )}
            {visibleClients.length === 0 && !loading && (
              <div className="table-row">
                {projectRoot ? "No clients found." : "Select a numbered project to view clients."}
              </div>
            )}
            {clientListReady && clientGroups.map(({key, company, start, videos, published, sectionCount}) => {
              const renderRows = (reportStatus?: ReportStatus) => videos.map((client, index) => (
                <ClientListRow
                  key={client.path}
                  client={client}
                  index={start + index}
                  reportStatus={reportStatus}
                  onFilterType={setVideoTypeFilter}
                  onFilterBooking={setBookingFilter}
                  screen={screen}
                  frameIoProgress={frameIoProgress}
                  frameIoConfig={frameIoConfig}
                  frameIoBusyPath={frameIoBusyPath}
                  busy={busy}
                  projectRoot={projectRoot}
                  advancedMode={advancedMode}
                  publishingClientPath={publishingClientPath}
                  clipPublishStates={clipPublishStates}
                  publishProgress={publishProgress?.client_path === client.path ? publishProgress : null}
                  waitReason={client.export_status.approval_progress_phase === "Waiting for approval"
                    ? approvalWaitReason(workspaceRoot, client.path, approvalPool) : null}
                  copyPercent={approvalCopyProgress(workspaceRoot, client.path, approvalPool)}
                  hoverClientRef={hoverClientRef}
                  workspaceTypeNames={workspaceTypeNames}
                  frameIoConfigured={frameIoConfigured}
                  activeProject={activeProject}
                  clientIsCached={cachedClientNames.has(client.name)}
                  expanded={expandedClients.has(client.name)}
                  pinned={Boolean(client.pinned)}
                  pinSaving={pinSaving}
                  manuallyPublished={Boolean(manualPublishedPaths[client.path])}
                  warningsSuppressed={Boolean(suppressedStatusPaths[client.path])}
                  publishFailedOverride={publishFailedClientPaths.has(client.path)}
                  selectedVersion={selectedVersionByClient[client.name]}
                  dragOver={dragTarget === client.name}
                  dragKinds={dragTarget === client.name ? dragKinds : null}
                  transferProgress={sortingClientPath === client.path ? progress : null}
                  pendingDrop={pendingClientDrops[client.path] ?? null}
                  creatingStudio={creatingStudioClients.has(client.path)}
                  studioRequest={studioRequests[client.path] ?? 0}
                  projectTemplates={client.status !== "Not a client" && !cachedClientNames.has(client.name) &&
                    (workspaceConfig
                      ? projectClientTypes.some(type => type.features.includes("premiere_project") &&
                          type.id.toLowerCase() === (client.client_type || parseClientLabel(client.name).type)?.toLowerCase())
                      : /_(HUDDLE|EXHIBITOR|PRODUCT|MARIYAMEETS)$/i.test(client.path))
                    ? workspaceLocalMappings : undefined}
                  actions={clientRowActions}
                />
              ));
              return <Fragment key={projectRoot + "/" + key}>
                {sectionCount > 0 && <h3 className="client-section-heading">
                  {published ? "Published" : "Active"} <small>{sectionCount}</small>
                </h3>}
                {videos.length === 1 ? renderRows()[0] :
                  <ClientGroup company={company} videos={videos} typeNames={workspaceTypeNames} allPublished={published}
                    workspaceOpen={videos.some(video => expandedClients.has(video.name))}
                    activeTransfer={videos.some(video => pendingClientDrops[video.path] || sortingClientPath === video.path)}
                    onCollapse={() => setExpandedClients(new Set())}>
                    {renderRows}
                  </ClientGroup>}
              </Fragment>;
            })}
            </PublishMotion>
          </ClientScrollArea>
          {projectRoot && clientRefreshFailedRoot === projectRoot && (
            <div
              className="client-refresh-overlay"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="client-refresh-error-title"
              aria-describedby="client-refresh-error-description"
              onKeyDown={(event) => {
                if (event.key === "Tab") {
                  event.preventDefault();
                  event.currentTarget.querySelector<HTMLButtonElement>("button")?.focus();
                }
              }}
            >
              <div className="client-refresh-overlay-card">
                <h2 id="client-refresh-error-title">Project folder unavailable</h2>
                <p id="client-refresh-error-description">
                  Pepper couldn’t refresh this project. The last saved client list is preserved, and project actions are paused until the folder is available again.
                </p>
                <button
                  type="button"
                  className="primary client-refresh-overlay-action"
                  autoFocus
                  disabled={loading}
                  onClick={() => void refreshClients(projectRoot, true, true, true)}
                >
                  {loading ? "Retrying…" : "Retry refresh"}
                </button>
              </div>
            </div>
          )}
          </div>
        </section>
      </div>}

      {!ingestOpen && <footer className="status">
        <div>
          <span className="mode-label">Auto routing</span>
          {busy && progress
            ? `Processing ${progress.processed}/${progress.total}`
            : "Ready"}
          {progress?.current && <span> • {progress.current}</span>}
        </div>
        <div className="status-actions">
          <span>{lastSummary || "No operations yet."}</span>
          {advancedMode && <button className="ghost" onClick={handleLogOpen} disabled={!projectRoot}>View log</button>}
          {advancedMode && <button className="ghost" onClick={() => refreshClients()} disabled={!projectRoot}>Refresh</button>}
        </div>
      </footer>}

      {showAdvancedMenu && (
        <SettingsDialog section={settingsSection} workspaceAvailable onClose={() => setShowAdvancedMenu(false)} onNavigate={(section) => {
          if (section === "integrations") openFrameIoSettings();
          else setSettingsSection(section);
        }}>
          {settingsSection === "general" && <>
            {advancedMode && <section className="settings-group">
              <h4>Display</h4>
                <label className="settings-toggle">
                  <input
                    type="checkbox"
                    checked={alwaysOnTop}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setAlwaysOnTop(checked);
                      saveConfigValue("alwaysOnTop", checked);
                      getCurrentWindow()
                        .setAlwaysOnTop(checked)
                        .catch(() => undefined);
                    }}
                  />
                  <span><strong>Float on top</strong><small>Keep Pepper above other windows.</small></span>
                </label>
                <label className="settings-toggle">
                  <input
                    type="checkbox"
                    checked={showNonClients}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setShowNonClients(checked);
                      saveConfigValue("showNonClients", checked);
                    }}
                  />
                  <span><strong>Show non-client folders</strong><small>Include other folders in the client list.</small></span>
                </label>
                <label className="settings-toggle">
                  <input
                    type="checkbox"
                    checked={showProjectStats}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setShowProjectStats(checked);
                      saveConfigValue("showProjectStats", checked);
                    }}
                  />
                  <span><strong>Show project stats</strong><small>Show a collapsible summary above the client list.</small></span>
                </label>

            </section>}
            <section className="settings-group">
              <h4>Application</h4>
              <div className="settings-row"><div><strong>Pepper updates</strong><small>Check for the latest version of Pepper.</small></div>
                <button type="button" className="ghost" disabled={checkingForUpdates} onClick={() => void checkForUpdates()}><RefreshCw size={14} className={checkingForUpdates ? "spinning" : ""} />{checkingForUpdates ? "Checking…" : "Check for updates"}</button>
              </div>
              <p className="settings-feedback" role="status">{settingsUpdateStatus}</p>
            </section>
          </>}
          {settingsSection === "advanced" && <>
            <section className="settings-group"><h4>Access</h4>
                <label className="settings-toggle">
                  <input
                    type="checkbox"
                    checked={advancedMode || advancedModeRequested}
                    onChange={(event) => {
                      if (!event.target.checked) {
                        setAdvancedMode(false);
                        setAdvancedModeRequested(false);
                        setAdvancedPassword("");
                        setAdvancedPasswordError("");
                      } else {
                        setAdvancedModeRequested(true);
                        setAdvancedPasswordError("");
                      }
                    }}
                  />
                  <span><strong>Advanced mode</strong><small>Unlock manual status and maintenance controls.</small></span>
                </label>
                {advancedModeRequested && !advancedMode && (
                  <form className="advanced-password-form" onSubmit={(event) => {
                    event.preventDefault();
                    if (advancedPassword === "fidelio") {
                      setAdvancedMode(true);
                      setAdvancedModeRequested(false);
                      setAdvancedPassword("");
                      setAdvancedPasswordError("");
                    } else setAdvancedPasswordError("Incorrect password");
                  }}>
                    <input type="password" autoComplete="current-password" value={advancedPassword} onChange={(event) => setAdvancedPassword(event.target.value)} placeholder="Advanced mode password" aria-label="Advanced mode password" />
                    <button type="submit" className="ghost" disabled={!advancedPassword}>Confirm</button>
                    {advancedPasswordError && <small role="alert">{advancedPasswordError}</small>}
                  </form>
                )}

            </section>
            {advancedMode && <ApprovalWorker pool={approvalPool} root={workspaceRoot} />}
            {advancedMode && workspaceRoot && (
              <ComputerNamesSettings machine={computerNames.machine} names={computerNames.names} onSave={computerNames.save} />
            )}
            {advancedMode && <section className="settings-group"><h4>Maintenance</h4>
              <div className="settings-row"><div><strong>Last operation</strong><small>{lastSummary || "No operations to undo."}</small></div><button type="button" className="ghost" onClick={() => { setShowAdvancedMenu(false); setShowUndoConfirm(true); }} disabled={!lastBatch.length}>Undo last</button></div>
              <div className="settings-row"><div><strong>Project log</strong><small>View the current project's operation history.</small></div><button type="button" className="ghost" onClick={() => void handleLogOpen()} disabled={!projectRoot}>View log <ArrowUpRight size={13} /></button></div>
            </section>}
          </>}
          {settingsSection === "integrations" && <div className="settings-integrations">
            <AudioSetup integration />
            <StudioMailSettings />
            <section className="integration-provider" aria-labelledby="integration-nas-title">
              <header className="integration-heading">
                <h4 className="integration-brand integration-brand-nas"><HardDrive size={18} aria-hidden="true" /><span id="integration-nas-title">{localWorkspace ? "Local storage" : networkWorkspace ? "Connected NAS" : "Workspace storage"}</span></h4>
                <span className={`integration-status${nasStorage && nasStoragePath === workspaceRoot ? "" : " integration-issues"}`} role="status">
                  {nasStorage && nasStoragePath === workspaceRoot ? "Connected" : nasStorageLoading ? "Checking" : "Unavailable"}
                </span>
              </header>
              <div className="integration-storage" aria-live="polite">
                <button type="button" className="integration-refresh" disabled={nasStorageLoading || !workspaceRoot} onClick={() => void loadNasStorage()} aria-label={localWorkspace ? "Refresh local storage" : networkWorkspace ? "Refresh NAS storage" : "Refresh storage"} title="Refresh storage"><RefreshCw size={13} className={nasStorageLoading ? "spinning" : ""} /></button>
                {nasStorage && nasStoragePath === workspaceRoot && (() => {
                  const percentage = nasStorage.total_bytes > 0 ? Math.min(100, nasStorage.used_bytes / nasStorage.total_bytes * 100) : 0;
                  return <>
                    <small className="frameio-storage-note" style={{overflowWrap: "anywhere"}}>{nasStoragePath}</small>
                    <div className="integration-storage-numbers"><strong>{formatStorage(nasStorage.available_bytes)} free</strong><span>{formatStorage(nasStorage.used_bytes)} of {formatStorage(nasStorage.total_bytes)} used</span></div>
                    <div className="frameio-storage-track" role="progressbar" aria-label={localWorkspace ? "Local storage used" : "NAS storage used"} aria-valuenow={Math.round(percentage)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${percentage}%` }} /></div>
                  </>;
                })()}
                {!nasStorageLoading && !(nasStorage && nasStoragePath === workspaceRoot) && <p className="frameio-storage-note">{nasStorageError ?? "Storage usage is unavailable."}</p>}
              </div>
              <details className="integration-options">
                <summary aria-label={localWorkspace ? "Local workspace options" : networkWorkspace ? "NAS connection options" : "Workspace options"}>Connection options</summary>
                <div className="nas-connection-options">
                  <label>Shared workspace<input readOnly value={workspaceRoot || "No workspace selected"} aria-label="Shared workspace path" /></label>
                  <p className="frameio-help">Pepper stores shared projects and workspace settings in this location.</p>
                  <div className="settings-actions"><button type="button" className="ghost" onClick={() => setSettingsSection("workspace")}>Workspace settings</button></div>
                </div>
              </details>
            </section>
            <section className="integration-provider" aria-labelledby="integration-frameio-title">
              <header className="integration-heading">
                <IntegrationBrand provider="frameio" />
                {frameIoIssues.length > 0 && <span className="integration-status integration-issues" role="status" title={frameIoIssues.join("\n")}><TriangleAlert size={12} aria-hidden="true" />{frameIoIssues.length} {frameIoIssues.length === 1 ? "Issue" : "Issues"}</span>}
                {!frameIoConfigured && frameIoIssues.length === 0 && <span className="integration-status" role="status">Optional</span>}
              </header>
              {!frameIoCredentialsReady && <p className="frameio-help">Frame.io is optional. Pepper runs without it. Add a Client ID and OAuth scopes only if you want review links.</p>}
              {frameIoCredentialsReady && frameIoAccounts.length === 0 && <div className="settings-actions integration-connect">
                <button type="button" className="ghost" disabled={!frameIoConfig.clientId || !frameIoConfig.scopes || frameIoLoadingChoices || frameIoAuthBusy} onClick={() => void connectFrameIo()}>{frameIoAuthBusy ? "Waiting for Adobe..." : "Connect Adobe"}</button>
              </div>}
              {frameIoConfigured && <div className="integration-storage" aria-live="polite">
                <button type="button" className="integration-refresh" disabled={frameIoStorageLoading || !frameIoConfig.accountId} onClick={() => void loadFrameIoStorage()} aria-label="Refresh Frame.io storage" title="Refresh storage"><RefreshCw size={13} className={frameIoStorageLoading ? "spinning" : ""} /></button>
              {frameIoStorage && (() => {
                const remaining = Math.max(0, frameIoStorage.limitBytes - frameIoStorage.usedBytes);
                const percentage = frameIoStorage.limitBytes > 0 ? Math.min(100, frameIoStorage.usedBytes / frameIoStorage.limitBytes * 100) : 0;
                return <>
                  <div className="integration-storage-numbers"><strong>{formatStorage(remaining)} free</strong><span>{formatStorage(frameIoStorage.usedBytes)} of {formatStorage(frameIoStorage.limitBytes)} used</span></div>
                  <div className="frameio-storage-track" role="progressbar" aria-label="Frame.io storage used" aria-valuenow={Math.round(percentage)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${percentage}%` }} /></div>
                </>;
              })()}
              {!frameIoStorageLoading && !frameIoStorage && <p className="frameio-storage-note">{frameIoStorageError ?? (frameIoConfig.accountId ? "Storage usage is unavailable." : "Select an account to view its storage quota.")}</p>}

              </div>}
              <details className="integration-options">
                <summary aria-label="Frame.io connection options">Connection options</summary>
                <div className="frameio-config-grid">
                <label>Account<select value={frameIoConfig.accountId} onChange={(event) => void selectFrameIoAccount(event.target.value)} disabled={frameIoLoadingChoices || frameIoAccounts.length === 0}><option value="">{frameIoAccounts.length ? "Select an account" : "Connect Adobe to load accounts"}</option>{frameIoAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
                <label>Project<select value={frameIoConfig.projectId} onChange={(event) => void saveFrameIoConfig({ ...frameIoConfig, projectId: event.target.value })} disabled={!frameIoConfig.accountId || frameIoLoadingChoices || frameIoProjects.length === 0}><option value="">{frameIoProjects.length ? "Select a project" : frameIoConfig.accountId ? "No projects returned for this account" : "Choose an account first"}</option>{frameIoProjects.map((project) => <option key={project.id} value={project.id}>{project.workspace_name ? `${project.workspace_name} — ` : ""}{project.name}</option>)}</select></label>
              </div>

            <div className="settings-actions">
              {frameIoAccounts.length > 0 && <button type="button" className="ghost" disabled={frameIoLoadingChoices} onClick={() => void loadFrameIoChoices().catch(() => undefined)}>Refresh accounts</button>}
              {frameIoAuthBusy && <button type="button" className="ghost" onClick={() => void cancelFrameIoAuth()}>Cancel sign-in</button>}
              {frameIoAccounts.length > 0 && <button type="button" className="ghost" disabled={!frameIoConfig.clientId || !frameIoConfig.scopes || frameIoLoadingChoices || frameIoAuthBusy} onClick={() => void connectFrameIo()}>{frameIoAuthBusy ? "Waiting for Adobe…" : "Reconnect Adobe"}</button>}
            </div>
              <details className="integration-options integration-developer">
                <summary>Developer settings</summary>
              <div className="frameio-advanced-fields">
                <label>Client ID<input value={frameIoConfig.clientId} onChange={(event) => void saveFrameIoConfig({ ...frameIoConfig, clientId: event.target.value })} placeholder="From Adobe Developer Console" /></label>
                <label>OAuth scopes<input value={frameIoConfig.scopes} onChange={(event) => void saveFrameIoConfig({ ...frameIoConfig, scopes: event.target.value })} placeholder="Scopes enabled for this credential" /></label>
                <p className="frameio-help">Pepper uses the Adobe Native App redirect URI assigned to this credential. Credentials stay in this computer’s secure credential store.</p>
              </div>
              </details>

              </details>
              {frameIoCredentialsReady && frameIoSetupError && <p className="frameio-setup-error" role="alert">{frameIoSetupError}</p>}
            </section>
            <section className="integration-provider" aria-labelledby="integration-restream-title">
              <header className="integration-heading">
                <IntegrationBrand provider="restream" />
                {restreamError && <span className="integration-status integration-issues" role="status" title={restreamError}><TriangleAlert size={12} aria-hidden="true" />1 Issue</span>}
              </header>
              {restreamError && <div className="restream-error-row"><p className="frameio-setup-error" role="alert">{restreamError}</p><button type="button" className="frameio-storage-refresh" onClick={()=>void writeText(restreamError).then(()=>notify("Restream error copied to clipboard.","success")).catch(error=>notify(`Could not copy error: ${String(error)}`,"error"))}><Copy size={13}/> Copy error</button></div>}
              {restreamStatus === "connected" ? <details className="integration-options">
                <summary aria-label="Restream connection options">Connection options</summary>
<div className="settings-actions">
                {restreamStatus === "connected" && <button type="button" className="ghost" disabled={restreamBusy} onClick={()=>void invoke("restream_disconnect").then(()=>setRestreamStatus("disconnected")).catch(e=>setRestreamError(String(e)))}>Disconnect</button>}
                <button type="button" className="primary" disabled={restreamBusy} onClick={()=>void connectRestream()}>{restreamBusy ? "Waiting for Restream…" : "Reconnect"}</button>
              </div>
              </details> : <div className="settings-actions integration-connect"><button type="button" className="ghost" disabled={restreamBusy} onClick={() => void connectRestream()}>{restreamBusy ? "Waiting for Restream..." : "Connect"}</button></div>}
            </section>
          </div>}
          {settingsSection === "people" && <StudioMailPeopleSettings />}
          {settingsSection === "workspace" && <WorkspaceSettings
            root={workspaceRoot}
            config={workspaceConfig}
            setup={workspaceSetupRequired}
            writable={workspaceDiscovery?.status === "absent" ? workspaceDiscovery.writable : workspaceDiscovery?.status === "valid" && workspaceDiscovery.writable}
            localMappings={workspaceLocalMappings}
            starterProjectShowNames={projectShowCatalog?.shows.map((show) => show.name) ?? []}
            onLocalMappingsSave={async (mappings) => {
              if (!workspaceConfig) throw new Error("Load a validated workspace before saving computer-only paths.");
              await CONFIG_STORE.set(`workspaceResourceMappings:${workspaceConfig.workspaceId}`, mappings);
              await CONFIG_STORE.save();
              setWorkspaceLocalMappings(mappings);
            }}
            onRootSelected={(root) => void handleWorkspaceRootSelected(root)}
            onSaved={(root, config) => void handleWorkspaceSaved(root, config)}
            onClose={() => setShowAdvancedMenu(false)}
          />}
        </SettingsDialog>
      )}

      {pendingFrameIoUpload && (
        <dialog
          ref={frameIoUploadDialogRef}
          className="modal frameio-link-warning-modal"
          aria-labelledby="frameio-link-warning-title"
          aria-describedby="frameio-link-warning-description"
          onCancel={(event) => {
            event.preventDefault();
            setPendingFrameIoUpload(null);
          }}
        >
          <div className="frameio-warning-header">
            <span className="frameio-warning-icon"><TriangleAlert size={18} aria-hidden="true" /></span>
            <div>
              <h2 id="frameio-link-warning-title">New review link</h2>
            </div>
            <HelpLink topic="frameio" />
          </div>
          <div className="frameio-warning-body">
            <div className="frameio-warning-file">
              <strong>{parseClientLabel(pendingFrameIoUpload.clientKey).name}</strong>
              {pendingFrameIoVersion != null && <span className="frameio-warning-version" aria-label={`Version ${pendingFrameIoVersion}`}>V{pendingFrameIoVersion}</span>}
            </div>
            <p id="frameio-link-warning-description">This version needs a separate link.</p>
          </div>
          <div className="modal-actions frameio-warning-actions">
            <button type="button" className="ghost" autoFocus onClick={() => setPendingFrameIoUpload(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                const upload = pendingFrameIoUpload;
                setPendingFrameIoUpload(null);
                if (upload) void uploadApprovalToFrameIo(upload.path, upload.clientKey, upload.projectName, upload.projectPath);
              }}
            >
              Send for review
            </button>
          </div>
        </dialog>
      )}

      {pendingFrameIoRemoval && (
        <dialog
          ref={frameIoRemoveDialogRef}
          className="modal frameio-link-warning-modal"
          aria-labelledby="frameio-remove-title"
          aria-describedby="frameio-remove-description"
          onCancel={(event) => { event.preventDefault(); setPendingFrameIoRemoval(null); }}
        >
          <div className="frameio-warning-header">
            <span className="frameio-warning-icon"><TriangleAlert size={18} aria-hidden="true" /></span>
            <div><h2 id="frameio-remove-title">Remove from Frame.io?</h2></div>
            <HelpLink topic="frameio" />
          </div>
          <div className="frameio-warning-body">
            <div className="frameio-warning-file">
              <strong>{parseClientLabel(pendingFrameIoRemoval.clientKey).name}</strong>
              <span className="frameio-warning-version">V{pendingFrameIoRemoval.version}</span>
            </div>
            <p id="frameio-remove-description">This deletes the uploaded Frame.io file. Pepper will keep the local approval copy.</p>
          </div>
          <div className="modal-actions frameio-warning-actions">
            <button type="button" className="ghost" autoFocus onClick={() => setPendingFrameIoRemoval(null)}>Cancel</button>
            <button type="button" className="primary" onClick={() => void confirmRemoveFrameIoUpload()}>Remove from Frame.io</button>
          </div>
        </dialog>
      )}

      {pendingPromotion && (
        <dialog
          ref={promotionDialogRef}
          className="modal promotion-modal"
          aria-label="Publish final"
          onCancel={(event) => {
            event.preventDefault();
            setPendingPromotion(null);
          }}
        >
          <PublishHeading client={parseClientLabel(pendingPromotion.name).name} close={()=>setPendingPromotion(null)}/>
          <div className="promotion-content">
          {(() => {
            const cleanVersion = pendingPromotion.export_status.versions.find(version=>version.version===pendingPromotion.export_status.latest_version);
            const previewClip = promotionClips.find(clip=>clip.path===promotionClipPreview);
            const cleanPath = cleanVersion ? `${pendingPromotion.path.replace(/[\\/]+$/, "")}\\03_EXPORTS\\${cleanVersion.relative_path.replace(/[\\/]+/g, "\\")}` : null;
            const previewPath = previewClip?.path ?? cleanPath;
            const filename = pendingPromotion.export_status.latest_filename ?? "";
            const output = pendingPromotion.name + "_FINAL" + filename.slice(filename.lastIndexOf("."));
            return <div className={`promotion-workspace ${promotionClips.length ? "has-clips" : ""}`}>
              <section>
              <h3 className="publish-label">
                <VideoIcon/>{previewClip ? "Clip preview" : "Final video"}{!previewClip && cleanVersion && <small>V{cleanVersion.version}</small>}
                {previewClip && <button className="publish-edit" onClick={()=>setPromotionClipPreview(null)}>Back to V{cleanVersion?.version}</button>}
              </h3>
              <article className="export-preview promotion-preview">
                {previewPath?<div className="clip-review-stage promotion-review-stage"><InlineVideoPlayer key={previewPath} className="promotion-video-player" src={convertFileSrc(previewPath)}/></div>:<p className="promotion-preview-empty">Clean master unavailable. Refresh exports.</p>}
              </article>
              <div className="publish-filename">{previewClip ? "Clip · " + previewClip.name : output}</div>
              </section>
              {promotionClips.length>0&&<section><h3 className="publish-label"><Clapperboard/>Clips<small>{promotionClipSelection.size} of {promotionClips.length}</small></h3><ClipReviewList label="Clips to publish" selected={previewClip?.path??''} items={promotionClips.map(clip=>({id:clip.path,name:clip.name,checked:promotionClipSelection.has(clip.name)}))} onSelect={setPromotionClipPreview} disabled={publishingClientPath===pendingPromotion.path} onToggle={id=>{const clip=promotionClips.find(item=>item.path===id);if(clip)setPromotionClipSelection(current=>{const next=new Set(current);if(next.has(clip.name))next.delete(clip.name);else next.add(clip.name);return next;});}}
                header={<div className="promotion-selection-header"><label><input type="checkbox" aria-label="Include all clips" ref={input=>{if(input)input.indeterminate=promotionClipSelection.size>0&&promotionClipSelection.size<promotionClips.length;}} checked={promotionClipSelection.size===promotionClips.length} disabled={publishingClientPath===pendingPromotion.path} onChange={event=>setPromotionClipSelection(event.target.checked?new Set(promotionClips.map(clip=>clip.name)):new Set())}/><span>Include all clips</span></label></div>}
              /></section>}
            </div>;
          })()}
          {promotionError&&<p className="promotion-error" role="alert">{promotionError}</p>}
          </div>
          <div className="modal-actions promotion-actions">
            <PublishDestination path={pendingPromotion.path} summary={loadingClips ? "Checking clips…" : "Final video" + (promotionClipSelection.size ? ` + ${promotionClipSelection.size} ${promotionClipSelection.size===1?"clip":"clips"}` : "")}/>
            <button type="button" className="ghost promotion-cancel" autoFocus onClick={() => setPendingPromotion(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="primary promotion-publish-button"
              disabled={loadingClips||publishingClientPath===pendingPromotion.path||!pendingPromotion.export_status.versions.some((version) => version.version === pendingPromotion.export_status.latest_version)}
              onClick={() => void handlePromoteLatest(pendingPromotion)}
            >
              {publishingClientPath===pendingPromotion.path?<><LoaderCircle size={14} className="cf-spin"/><span>Publishing…</span></>:<><span>{(promotionError&&!promotionError.startsWith("Could not load clips:")||pendingPromotion.export_status.publish_failed)?"Retry publish":"Publish final"}</span><ArrowUpRight size={14}/></>}
            </button>
          </div>
        </dialog>
      )}

      {pendingUpdate && (
        <UpdateDialog
          update={pendingUpdate}
          operationActive={closeOperationActiveRef.current}
          onBusyChange={value => { updateInProgressRef.current = value; }}
          onDismiss={dismissUpdate}
        />
      )}

      {showProjectCreate && (
        <NewProjectForm shows={projectShowCatalog?.shows}
          nextNumber={Math.max(0, ...projectRoots.map(project => project.number)) + 1}
          busy={projectCreateBusy} error={projectCreateError}
          onCancel={() => setShowProjectCreate(false)} onSubmit={createProject}/>
      )}

      {showUndoConfirm && (
        <div className="modal-backdrop" onClick={() => setShowUndoConfirm(false)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h2>Undo last action?</h2>
            <p>This will revert the most recent batch.</p>
            <div className="modal-actions">
              <HelpLink topic="status" />
              <button className="ghost" onClick={() => setShowUndoConfirm(false)}>
                Cancel
              </button>
              <button
                className="primary"
                onClick={async () => {
                  setShowUndoConfirm(false);
                  await handleUndo();
                }}
              >
                Undo
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
