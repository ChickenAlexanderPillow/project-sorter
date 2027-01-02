import { FolderOpen, LoaderCircle, Plus } from "lucide-react";
import { open, confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { HelpLink } from "./Help";
import { clientTypeLabel } from "./clientTypes";
import type { WorkspaceClientType } from "./workspaceTypes";
import "./NewClientForm.css";

type AddableClient = { name: string; path: string; season?: string | null };
type AddedClient = { status: "listed" | "needsCopy" | "copied"; name: string; path: string; sourcePath: string };

type Props = {
  project?: string | null;
  projectRoot: string;
  types: WorkspaceClientType[];
  mode: string;
  onMode: (value: string) => void;
  disabled: boolean;
  onCancel: () => void;
  onAdded: (name: string) => Promise<void> | void;
};

export function AddExistingClient(props: Props) {
  const [folders, setFolders] = useState<AddableClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [addingPath, setAddingPath] = useState("");
  const [error, setError] = useState("");
  const selected = props.types.find(type => type.id.toLowerCase() === props.mode.toLowerCase());
  const names = Object.fromEntries(props.types.map(type => [type.id.toLowerCase(), type.name]));

  const refreshFolders = async () => {
    setLoading(true);
    try {
      setFolders(await invoke<AddableClient[]>("list_addable_project_clients", { projectRoot: props.projectRoot }));
      setError("");
    } catch (cause) {
      setError(String(cause));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void refreshFolders(); }, [props.projectRoot]);

  const includeClient = async (clientPath: string) => {
    if (props.disabled || addingPath) return;
    setAddingPath(clientPath);
    setError("");
    try {
      const preview = await invoke<AddedClient>("add_existing_project_client", {
        projectRoot: props.projectRoot,
        clientPath,
        clientType: selected?.id ?? props.mode,
        copyIfOutside: false,
      });
      let added = preview;
      if (preview.status === "needsCopy") {
        const approved = await confirm(
          `Copy ${preview.name.replace(/_/g, " ")} into this project? The original folder stays where it is.`,
          { title: "Copy client folder", kind: "info" },
        );
        if (!approved) return;
        added = await invoke<AddedClient>("add_existing_project_client", {
          projectRoot: props.projectRoot,
          clientPath,
          clientType: selected?.id ?? props.mode,
          copyIfOutside: true,
        });
      }
      await props.onAdded(added.name);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setAddingPath("");
    }
  };

  const chooseFolder = async () => {
    if (props.disabled || addingPath) return;
    try {
      const picked = await open({
        directory: true,
        multiple: false,
        title: "Choose a client folder",
        defaultPath: props.projectRoot,
      });
      if (typeof picked !== "string") return;
      await includeClient(picked);
    } catch (cause) {
      setError(`Could not choose a client folder: ${String(cause)}`);
    }
  };

  return <section className="nc-form" aria-label="Add an existing client" aria-busy={Boolean(addingPath) || loading}>
    <header>
      <strong>Add an existing client</strong>
      {props.project && <span>{props.project}</span>}
      <HelpLink topic="client"/>
    </header>
    <div className="nc-body">
      <p className="nc-existing-copy">Choose a client folder that Pepper did not create. Folders already in this project are listed in place. The original folder stays on disk.</p>
      {props.types.length > 0 && <fieldset className="nc-types" disabled={Boolean(addingPath)}>
        <legend>Video type</legend>
        <div>{props.types.map(type => <button key={type.id} type="button" aria-pressed={selected === type}
          onClick={() => props.onMode(type.id)}>
          {clientTypeLabel(type.id, names)}
        </button>)}</div>
      </fieldset>}
      <div className="nc-existing-actions">
        <button type="button" className="ghost" disabled={props.disabled || Boolean(addingPath)} onClick={() => void chooseFolder()}>
          <FolderOpen size={14}/> Choose folder
        </button>
      </div>
      {loading ? <p className="nc-existing-copy">Looking for client folders…</p>
        : folders.length ? <div className="nc-existing-list">{folders.map(folder =>
          <div className="nc-existing-row" key={folder.path}>
            <span>{folder.name.replace(/_/g, " ")}{folder.season ? ` · ${folder.season}` : ""}</span>
            <button type="button" disabled={props.disabled || Boolean(addingPath)} onClick={() => void includeClient(folder.path)}>
              {addingPath === folder.path ? <LoaderCircle size={14} className="spinning"/> : <Plus size={14}/>}
              {addingPath === folder.path ? "Adding…" : "Add"}
            </button>
          </div>)}
        </div> : <p className="nc-existing-copy">Every client folder in this project already has Pepper details. Choose a folder to include one.</p>}
    </div>
    <footer>
      <span role={error ? "alert" : "status"}>{error}</span>
      <button type="button" disabled={Boolean(addingPath)} onClick={props.onCancel}>Cancel</button>
    </footer>
  </section>;
}
