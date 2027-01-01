import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { ArrowLeft, Copy, FolderOpen, HardDrive, Link2, Mail, Radio, RefreshCw, TriangleAlert } from "lucide-react";
import { GmailBrand, IntegrationBrand } from "./IntegrationBrand";
import { StudioMailSettings } from "./StudioMailSettings";
import type { FrameIoConfig } from "../frameIoConfig";
import "./IntegrationsSettings.css";

export type IntegrationId = "media" | "templates" | "frameio" | "restream" | "gmail";

type NasStorage = { network: boolean; total_bytes: number; used_bytes: number; available_bytes: number };
type FrameIoOption = { id: string; name: string; workspace_name: string | null };
type FrameIoStorage = { usedBytes: number; limitBytes: number };
type MailStatus = { configured: boolean; sender?: string | null };
type PremiereTemplatesStatus = {
  location: string;
  savedLocation: string | null;
  defaultLocation: string;
  usingDefault: boolean;
  folderExists: boolean;
  standardPath: string;
  videoCallPath: string;
  standardExists: boolean;
  videoCallExists: boolean;
};

type CardStatus = { label: string; tone: "ready" | "idle" | "issue" | "busy" };

const formatStorage = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unavailable";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toLocaleString(undefined, { maximumFractionDigits: unit > 1 ? 1 : 0 })} ${units[unit]}`;
};

const sameStoragePath = (left: string, right: string) => {
  const normalize = (value: string) => value.replace(/[\\/]+$/, "");
  return Boolean(left && right && (left === right || normalize(left) === normalize(right)));
};

const storageUsedPercent = (storage: NasStorage) => {
  const total = Number(storage.total_bytes);
  const available = Number(storage.available_bytes);
  const used = Number.isFinite(Number(storage.used_bytes))
    ? Number(storage.used_bytes)
    : Number.isFinite(total) && Number.isFinite(available) ? Math.max(0, total - available) : 0;
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(used)) return 0;
  return Math.min(100, Math.max(0, used / total * 100));
};

function StorageMeter({ percent, label }: { percent: number; label: string }) {
  const width = `${Math.round(percent)}%`;
  return <div className="integration-storage-track" role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
    <span style={{ width, minWidth: percent > 0 ? 2 : 0 }} />
  </div>;
}

function TemplatesIntegration() {
  const [status, setStatus] = useState<PremiereTemplatesStatus | null>(null);
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState("");

  const applyStatus = (next: PremiereTemplatesStatus) => {
    setStatus(next);
    setDraft(next.savedLocation ?? "");
  };

  useEffect(() => {
    void invoke<PremiereTemplatesStatus>("get_premiere_templates_location")
      .then(applyStatus)
      .catch((cause) => setMessage(`Could not load the templates folder: ${String(cause)}`));
  }, []);

  const chooseFolder = async () => {
    try {
      const path = await open({ directory: true, multiple: false, title: "Choose the Premiere templates folder" });
      if (typeof path === "string") setDraft(path);
    } catch (cause) { setMessage(`Could not choose a templates folder: ${String(cause)}`); }
  };

  const saveFolder = async () => {
    try {
      const next = await invoke<PremiereTemplatesStatus>("set_premiere_templates_location", { location: draft.trim() || null });
      applyStatus(next);
      setMessage(next.usingDefault ? "Using the default templates folder" : "Templates folder saved on this computer");
    } catch (cause) { setMessage(`Could not save the templates folder: ${String(cause)}`); }
  };

  const uploadTemplate = async (kind: "standard" | "video_call") => {
    try {
      const path = await open({ multiple: false, title: kind === "video_call" ? "Upload a video-call Premiere template" : "Upload a standard Premiere template", filters: [{ name: "Premiere project", extensions: ["prproj"] }] });
      if (typeof path !== "string") return;
      if (draft.trim() !== (status?.savedLocation ?? "")) {
        const saved = await invoke<PremiereTemplatesStatus>("set_premiere_templates_location", { location: draft.trim() || null });
        applyStatus(saved);
      }
      const next = await invoke<PremiereTemplatesStatus>("upload_premiere_template", { kind, sourcePath: path });
      applyStatus(next);
      setMessage(kind === "video_call" ? "Video-call template uploaded" : "Standard template uploaded");
    } catch (cause) { setMessage(`Could not upload the Premiere template: ${String(cause)}`); }
  };

  return <div className="integration-templates">
    <p className="frameio-help">Pepper copies Premiere templates from this folder when creating client projects. Leave the path empty to keep the default templates folder. This folder stays on this computer.</p>
    <label className="workspace-resource-row">Templates location<span className="workspace-local-path"><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={status?.defaultLocation ?? ""} aria-label="Premiere templates folder" /><button type="button" className="ghost" onClick={() => void chooseFolder()}>Browse</button></span></label>
    <p className="frameio-help">{status?.usingDefault ? `Using ${status.location}` : status ? `Current folder: ${status.location}` : "Loading templates folder…"}{status && !status.folderExists ? " This folder is not available yet." : ""}</p>
    <div className="workspace-template-status">
      <span>Standard template: {status?.standardExists ? "Found" : "Missing"}</span>
      <span>Video-call template: {status?.videoCallExists ? "Found" : "Missing"}</span>
    </div>
    <div className="settings-actions">
      <button type="button" className="ghost" onClick={() => void saveFolder()}>Save on this computer</button>
      <button type="button" className="ghost" onClick={() => void uploadTemplate("standard")}>Upload standard template</button>
      <button type="button" className="ghost" onClick={() => void uploadTemplate("video_call")}>Upload video-call template</button>
    </div>
    {message && <p className="settings-feedback" role="status">{message}</p>}
  </div>;
}

export function IntegrationsSettings({
  focus,
  onFocusConsumed,
  macApp,
  mediaLocationTitle,
  mediaLocationRefreshLabel,
  mediaLocationUsedLabel,
  mediaLocationOptionsLabel,
  workspaceRoot,
  nasStorage,
  nasStoragePath,
  nasStorageLoading,
  nasStorageError,
  loadNasStorage,
  onOpenWorkspace,
  frameIoConfig,
  frameIoCredentialsReady,
  frameIoConfigured,
  frameIoIssues,
  frameIoAccounts,
  frameIoProjects,
  frameIoLoadingChoices,
  frameIoAuthBusy,
  frameIoSetupError,
  frameIoStorage,
  frameIoStorageLoading,
  frameIoStorageError,
  saveFrameIoConfig,
  selectFrameIoAccount,
  loadFrameIoChoices,
  loadFrameIoStorage,
  connectFrameIo,
  cancelFrameIoAuth,
  restreamStatus,
  restreamBusy,
  restreamError,
  connectRestream,
  disconnectRestream,
  copyRestreamError,
}: {
  focus: IntegrationId | null;
  onFocusConsumed: () => void;
  macApp: boolean;
  mediaLocationTitle: string;
  mediaLocationRefreshLabel: string;
  mediaLocationUsedLabel: string;
  mediaLocationOptionsLabel: string;
  workspaceRoot: string;
  nasStorage: NasStorage | null;
  nasStoragePath: string;
  nasStorageLoading: boolean;
  nasStorageError: string | null;
  loadNasStorage: () => void;
  onOpenWorkspace: () => void;
  frameIoConfig: FrameIoConfig;
  frameIoCredentialsReady: boolean;
  frameIoConfigured: boolean;
  frameIoIssues: string[];
  frameIoAccounts: FrameIoOption[];
  frameIoProjects: FrameIoOption[];
  frameIoLoadingChoices: boolean;
  frameIoAuthBusy: boolean;
  frameIoSetupError: string | null;
  frameIoStorage: FrameIoStorage | null;
  frameIoStorageLoading: boolean;
  frameIoStorageError: string | null;
  saveFrameIoConfig: (next: FrameIoConfig) => void;
  selectFrameIoAccount: (accountId: string) => void;
  loadFrameIoChoices: () => void;
  loadFrameIoStorage: () => void;
  connectFrameIo: () => void;
  cancelFrameIoAuth: () => void;
  restreamStatus: "connected" | "disconnected";
  restreamBusy: boolean;
  restreamError: string;
  connectRestream: () => void;
  disconnectRestream: () => void;
  copyRestreamError: () => void;
}) {
  const [selected, setSelected] = useState<IntegrationId | null>(focus);
  const [templatesStatus, setTemplatesStatus] = useState<PremiereTemplatesStatus | null>(null);
  const [templatesFailed, setTemplatesFailed] = useState(false);
  const [mailStatus, setMailStatus] = useState<MailStatus | null>(null);

  useEffect(() => {
    if (!focus) return;
    setSelected(focus);
    onFocusConsumed();
  }, [focus, onFocusConsumed]);

  useEffect(() => {
    void invoke<PremiereTemplatesStatus>("get_premiere_templates_location").then((status) => {
      setTemplatesStatus(status);
      setTemplatesFailed(!status);
    }).catch(() => { setTemplatesStatus(null); setTemplatesFailed(true); });
    void invoke<MailStatus>("studio_mail_status").then((status) => setMailStatus(status ?? { configured: false })).catch(() => setMailStatus({ configured: false }));
    if (selected === "frameio" && frameIoCredentialsReady) loadFrameIoChoices();
  }, [selected]);

  const mediaConnected = Boolean(nasStorage && sameStoragePath(nasStoragePath, workspaceRoot));
  const mediaUsedPercent = nasStorage && mediaConnected ? storageUsedPercent(nasStorage) : 0;
  const templatesConnected = Boolean(templatesStatus?.folderExists && templatesStatus.standardExists);

  const cards: {
    id: IntegrationId;
    title: string;
    description: string;
    icon: ReactNode;
    status: CardStatus;
    action: string;
  }[] = [
    {
      id: "media",
      title: mediaLocationTitle,
      description: macApp ? "Shared projects and workspace settings on this media location." : "Shared projects and workspace settings.",
      icon: <HardDrive size={18} aria-hidden="true" />,
      status: mediaConnected
        ? { label: `${formatStorage(nasStorage!.available_bytes)} free`, tone: "ready" }
        : nasStorageLoading ? { label: "Checking", tone: "busy" } : { label: "Unavailable", tone: "issue" },
      action: mediaConnected ? "Manage" : "Connect",
    },
    {
      id: "templates",
      title: "Templates",
      description: "Premiere templates copied when creating client projects.",
      icon: <FolderOpen size={18} aria-hidden="true" />,
      status: templatesFailed
        ? { label: "Unavailable", tone: "issue" }
        : !templatesStatus
        ? { label: "Checking", tone: "busy" }
        : templatesConnected
          ? { label: templatesStatus.videoCallExists ? "Connected" : "Standard only", tone: templatesStatus.videoCallExists ? "ready" : "issue" }
          : { label: "Not connected", tone: "idle" },
      action: templatesConnected ? "Manage" : "Connect",
    },
    {
      id: "frameio",
      title: "Frame.io",
      description: "Optional review links for client approvals.",
      icon: <Link2 size={18} aria-hidden="true" />,
      status: frameIoIssues.length
        ? { label: `${frameIoIssues.length} ${frameIoIssues.length === 1 ? "Issue" : "Issues"}`, tone: "issue" }
        : frameIoConfigured ? { label: "Connected", tone: "ready" } : { label: "Optional", tone: "idle" },
      action: frameIoConfigured ? "Manage" : "Connect",
    },
    {
      id: "restream",
      title: "Restream",
      description: "Studio sessions for supported video-call interviews.",
      icon: <Radio size={18} aria-hidden="true" />,
      status: restreamError
        ? { label: "1 Issue", tone: "issue" }
        : restreamBusy ? { label: "Connecting", tone: "busy" }
        : restreamStatus === "connected" ? { label: "Connected", tone: "ready" } : { label: "Not connected", tone: "idle" },
      action: restreamStatus === "connected" ? "Manage" : "Connect",
    },
    {
      id: "gmail",
      title: "Gmail",
      description: "Send studio session links from a studio mailbox.",
      icon: <Mail size={18} aria-hidden="true" />,
      status: !mailStatus
        ? { label: "Checking", tone: "busy" }
        : mailStatus.configured ? { label: "Connected", tone: "ready" } : { label: "Not connected", tone: "idle" },
      action: mailStatus?.configured ? "Manage" : "Connect",
    },
  ];

  const current = cards.find((card) => card.id === selected);

  if (selected && current) {
    return <div className="settings-integrations">
      <button type="button" className="integration-back" onClick={() => setSelected(null)}><ArrowLeft size={14} aria-hidden="true" /> All integrations</button>
      <section className="integration-provider" aria-labelledby={`integration-${selected}-title`}>
        <header className="integration-heading">
          {selected === "media" && <h4 className="integration-brand integration-brand-nas"><HardDrive size={18} aria-hidden="true" /><span id="integration-media-title">{mediaLocationTitle}</span></h4>}
          {selected === "templates" && <h4 id="integration-templates-title" className="integration-brand"><FolderOpen size={18} aria-hidden="true" /><span>Templates</span></h4>}
          {selected === "frameio" && <IntegrationBrand provider="frameio" />}
          {selected === "restream" && <IntegrationBrand provider="restream" />}
          {selected === "gmail" && <GmailBrand />}
          <span className={`integration-status${current.status.tone === "issue" ? " integration-issues" : ""}`} role="status">
            {current.status.tone === "issue" && <TriangleAlert size={12} aria-hidden="true" />}
            {current.status.label}
          </span>
        </header>

        {selected === "media" && <>
          <div className="integration-storage" aria-live="polite">
            <button type="button" className="integration-refresh" disabled={nasStorageLoading || !workspaceRoot} onClick={() => loadNasStorage()} aria-label={mediaLocationRefreshLabel} title="Refresh storage"><RefreshCw size={13} className={nasStorageLoading ? "spinning" : ""} /></button>
            {nasStorage && mediaConnected && <>
                <small className="frameio-storage-note" style={{ overflowWrap: "anywhere" }}>{nasStoragePath}</small>
                <div className="integration-storage-numbers"><strong>{formatStorage(nasStorage.available_bytes)} free</strong><span>{formatStorage(nasStorage.used_bytes)} of {formatStorage(nasStorage.total_bytes)} used</span></div>
                <StorageMeter percent={mediaUsedPercent} label={mediaLocationUsedLabel} />
              </>}
            {!nasStorageLoading && !(nasStorage && mediaConnected) && <p className="frameio-storage-note">{nasStorageError ?? "Storage usage is unavailable."}</p>}
          </div>
          <details className="integration-options" open={!mediaConnected}>
            <summary aria-label={mediaLocationOptionsLabel}>Connection options</summary>
            <div className="nas-connection-options">
              <label>{macApp ? "Media location" : "Shared workspace"}<input readOnly value={workspaceRoot || "No workspace selected"} aria-label={macApp ? "Media location path" : "Shared workspace path"} /></label>
              <p className="frameio-help">Pepper stores shared projects and workspace settings in this location.</p>
              <div className="settings-actions"><button type="button" className="ghost" onClick={onOpenWorkspace}>Workspace settings</button></div>
            </div>
          </details>
        </>}

        {selected === "templates" && <TemplatesIntegration />}

        {selected === "frameio" && <>
          {!frameIoCredentialsReady && <p className="frameio-help">Frame.io is optional. Pepper runs without it. Frame.io is off and local mode is active. Pepper creates the approval copy on this computer so you can upload that file yourself. Add a Client ID and OAuth scopes only if you want review links.</p>}
          {frameIoCredentialsReady && !frameIoConfigured && <p className="frameio-help">Frame.io is off until an account and project are selected. Local mode is active, and Pepper still creates the approval copy on this computer.</p>}
          {frameIoCredentialsReady && frameIoAccounts.length === 0 && <div className="settings-actions integration-connect">
            <button type="button" className="ghost" disabled={!frameIoConfig.clientId || !frameIoConfig.scopes || frameIoLoadingChoices || frameIoAuthBusy} onClick={() => connectFrameIo()}>{frameIoAuthBusy ? "Waiting for Adobe..." : "Connect Adobe"}</button>
          </div>}
          {frameIoConfigured && <div className="integration-storage" aria-live="polite">
            <button type="button" className="integration-refresh" disabled={frameIoStorageLoading || !frameIoConfig.accountId} onClick={() => loadFrameIoStorage()} aria-label="Refresh Frame.io storage" title="Refresh storage"><RefreshCw size={13} className={frameIoStorageLoading ? "spinning" : ""} /></button>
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
          <details className="integration-options" open={!frameIoConfigured}>
            <summary aria-label="Frame.io connection options">Connection options</summary>
            <div className="frameio-config-grid">
              <label>Account<select value={frameIoConfig.accountId} onChange={(event) => selectFrameIoAccount(event.target.value)} disabled={frameIoLoadingChoices || frameIoAccounts.length === 0}><option value="">{frameIoAccounts.length ? "Select an account" : "Connect Adobe to load accounts"}</option>{frameIoAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
              <label>Project<select value={frameIoConfig.projectId} onChange={(event) => saveFrameIoConfig({ ...frameIoConfig, projectId: event.target.value })} disabled={!frameIoConfig.accountId || frameIoLoadingChoices || frameIoProjects.length === 0}><option value="">{frameIoProjects.length ? "Select a project" : frameIoConfig.accountId ? "No projects returned for this account" : "Choose an account first"}</option>{frameIoProjects.map((project) => <option key={project.id} value={project.id}>{project.workspace_name ? `${project.workspace_name} — ` : ""}{project.name}</option>)}</select></label>
            </div>
            <div className="settings-actions">
              {frameIoAccounts.length > 0 && <button type="button" className="ghost" disabled={frameIoLoadingChoices} onClick={() => loadFrameIoChoices()}>Refresh accounts</button>}
              {frameIoAuthBusy && <button type="button" className="ghost" onClick={() => cancelFrameIoAuth()}>Cancel sign-in</button>}
              {frameIoAccounts.length > 0 && <button type="button" className="ghost" disabled={!frameIoConfig.clientId || !frameIoConfig.scopes || frameIoLoadingChoices || frameIoAuthBusy} onClick={() => connectFrameIo()}>{frameIoAuthBusy ? "Waiting for Adobe…" : "Reconnect Adobe"}</button>}
            </div>
            <details className="integration-options integration-developer" open={!frameIoCredentialsReady}>
              <summary>Developer settings</summary>
              <div className="frameio-advanced-fields">
                <label>Client ID<input value={frameIoConfig.clientId} onChange={(event) => saveFrameIoConfig({ ...frameIoConfig, clientId: event.target.value })} placeholder="From Adobe Developer Console" /></label>
                <label>OAuth scopes<input value={frameIoConfig.scopes} onChange={(event) => saveFrameIoConfig({ ...frameIoConfig, scopes: event.target.value })} placeholder="Scopes enabled for this credential" /></label>
                <p className="frameio-help">Pepper uses the Adobe Native App redirect URI assigned to this credential. Credentials stay in this computer’s secure credential store.</p>
              </div>
            </details>
          </details>
          {frameIoCredentialsReady && frameIoSetupError && <p className="frameio-setup-error" role="alert">{frameIoSetupError}</p>}
        </>}

        {selected === "restream" && <>
          {restreamError && <div className="restream-error-row"><p className="frameio-setup-error" role="alert">{restreamError}</p><button type="button" className="frameio-storage-refresh" onClick={() => copyRestreamError()}><Copy size={13} /> Copy error</button></div>}
          {restreamStatus === "connected" ? <div className="settings-actions">
            <button type="button" className="ghost" disabled={restreamBusy} onClick={() => disconnectRestream()}>Disconnect</button>
            <button type="button" className="primary" disabled={restreamBusy} onClick={() => connectRestream()}>{restreamBusy ? "Waiting for Restream…" : "Reconnect"}</button>
          </div> : <div className="settings-actions integration-connect"><button type="button" className="ghost" disabled={restreamBusy} onClick={() => connectRestream()}>{restreamBusy ? "Waiting for Restream..." : "Connect"}</button></div>}
        </>}

        {selected === "gmail" && <StudioMailSettings detail />}
      </section>
    </div>;
  }

  return <div className="settings-integrations">
    <p className="integrations-intro">Choose an integration to connect. Connected services show their status here.</p>
    <div className="integrations-grid" role="list">
      {cards.map((card) => <article className="integration-card" role="listitem" key={card.id}>
        <button type="button" className="integration-card-main" onClick={() => setSelected(card.id)}>
          <span className="integration-card-icon">{card.icon}</span>
          <span className="integration-card-copy">
            <strong>{card.title}</strong>
            <small>{card.description}</small>
          </span>
        </button>
        {card.id === "media" && mediaConnected && <StorageMeter percent={mediaUsedPercent} label={mediaLocationUsedLabel} />}
        <div className="integration-card-footer">
          <span className={`integration-card-status integration-card-status-${card.status.tone}`} role="status">{card.status.label}</span>
          <button type="button" className="ghost" onClick={() => setSelected(card.id)}>{card.action}</button>
        </div>
      </article>)}
    </div>
  </div>;
}
