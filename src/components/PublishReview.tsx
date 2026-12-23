import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  FileText,
  FolderOpen,
  Image,
  LoaderCircle,
  Maximize2,
  Pencil,
  Video,
  X,
} from "lucide-react";
import { InlineVideoPlayer } from "./InlineVideoPlayer";
import { HelpLink } from "./Help";
import "./PublishReview.css";

export function PublishHeading({
  client,
  close,
  busy,
}: {
  client: string;
  close: () => void;
  busy?: boolean;
}) {
  return (
    <header className="promotion-heading">
      <div>
        <h2>Publish final</h2>
        <div className="promotion-client-name">{client}</div>
      </div>
      <HelpLink topic="publish" />
      <button
        type="button"
        className="promotion-close"
        aria-label="Close publish dialog"
        disabled={busy}
        onClick={close}
      >
        <X size={17} />
      </button>
    </header>
  );
}

export function PublishDestination({ path, summary }: { path: string; summary: string }) {
  return (
    <div className="publish-destination" title={path + "\\04_FINAL"}>
      <FolderOpen size={15} />
      <span>04_FINAL</span>
      <small>{summary}</small>
    </div>
  );
}

function Artwork({ src, name, portrait = false }: { src: string; name: string; portrait?: boolean }) {
  const zoom = useRef<HTMLDialogElement>(null);
  return (
    <div className="publish-art">
      <button
        type="button"
        title={name}
        aria-label={"Enlarge " + name}
        onClick={() => zoom.current?.showModal()}
      >
        <img src={src} alt={portrait ? "Vertical thumbnail" : "Thumbnail"} />
        <Maximize2 size={13} />
      </button>
      <small>{portrait ? "1080 × 1920" : "1920 × 1080"}</small>
      <dialog
        className="publish-zoom"
        ref={zoom}
        onCancel={(event) => event.stopPropagation()}
        aria-label={name}
        onClick={() => zoom.current?.close()}
      >
        <img src={src} alt={name} />
        <button aria-label="Close enlarged thumbnail">
          <X size={16} />
        </button>
      </dialog>
    </div>
  );
}

type DeliveryProps = {
  clientPath: string;
  url: string;
  preview: { jpeg: string; vertical?: string };
  draft: { version: number; filename: string; chapters: { label: string; time: number }[] };
  copy: { company: string; stem: string; videoTitle: string; values: string[] };
  busy: boolean;
  disabled: boolean;
  message: string;
  close: () => void;
  edit: (view: string) => void;
  publish: () => void;
};

export function DeliveryReview({
  clientPath,
  url,
  preview,
  draft,
  copy,
  busy,
  disabled,
  message,
  close,
  edit,
  publish,
}: DeliveryProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [seek, setSeek] = useState<{ time: number; request: number }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLButtonElement>(".promotion-cancel")?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  const folder = clientPath.split(/[\\/]/).pop();
  const output = folder + "_FINAL" + draft.filename.slice(draft.filename.lastIndexOf("."));
  const description = copy.values.join("").trim();
  const editButton = (view: string) => (
    <button
      type="button"
      className="publish-edit"
      aria-label={"Edit " + view}
      disabled={busy}
      onClick={() => edit(view)}
    >
      <Pencil size={12} />
      Edit
    </button>
  );
  return createPortal(
    <dialog
      ref={dialog}
      className="modal promotion-modal publish-delivery"
      aria-label="Publish final"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <PublishHeading client={copy.company || folder || clientPath} close={close} busy={busy} />
      <div className="promotion-content">
        <div className="publish-layout">
          <section>
            <h3 className="publish-label">
              <Video />
              Final video<small>V{draft.version}</small>
            </h3>
            <article className="export-preview promotion-preview">
              <div className="clip-review-stage promotion-review-stage">
                {url && (
                  <InlineVideoPlayer
                    src={url}
                    seekTo={seek?.time}
                    markerFocusRequest={seek?.request}
                    onError={() => setFailed(true)}
                    onReady={() => setFailed(false)}
                  />
                )}
              </div>
            </article>
            <div className="publish-filename" title={"Source · " + draft.filename}>
              {output}
            </div>
            {(!url || failed) && (
              <div role="alert" className="promotion-error">
                Video preview unavailable. Check the clean export.
              </div>
            )}
            <h3 className="publish-label">
              <Image />
              {preview.vertical ? "Thumbnails" : "Thumbnail"}
              {editButton("Artwork")}
            </h3>
            <div className="publish-artwork">
              <Artwork src={preview.jpeg} name={copy.stem + "_THUMBNAIL.jpg"} />
              {preview.vertical && (
                <Artwork portrait src={preview.vertical} name={copy.stem + "_THUMBNAIL_VERTICAL.jpg"} />
              )}
            </div>
          </section>
          <section className="publish-copy">
            <h3 className="publish-label">
              <FileText />
              INFO.txt{editButton("Description")}
            </h3>
            <div className="publish-text" tabIndex={0} aria-label="Published text">
              <h4>Title</h4>
              <strong>{copy.videoTitle}</strong>
              <h4>Description</h4>
              {description || <span className="publish-warning">No description added</span>}
              {!!draft.chapters.length && (
                <>
                  <h4>Chapters · {draft.chapters.length}</h4>
                  {draft.chapters.map(({ time, label }, i) => (
                    <button
                      className="publish-chapter"
                      key={i}
                      type="button"
                      disabled={!url || failed}
                      onClick={() => setSeek((prev) => ({ time, request: (prev?.request ?? 0) + 1 }))}
                    >
                      <span>
                        {String(Math.floor(time / 60)).padStart(2, "0")}:
                        {String(Math.floor(time % 60)).padStart(2, "0")}
                      </span>
                      {label}
                    </button>
                  ))}
                </>
              )}
            </div>
          </section>
        </div>
        {message && (
          <div role="alert" className="promotion-error">
            {message}
          </div>
        )}
      </div>
      <footer className="modal-actions promotion-actions">
        <PublishDestination
          path={clientPath}
          summary={(preview.vertical ? "4" : "3") + " files · Matching files will be archived"}
        />
        <button className="ghost promotion-cancel" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          className="primary promotion-publish-button"
          disabled={disabled || busy || !url}
          onClick={publish}
        >
          {busy ? (
            <>
              <LoaderCircle size={14} className="cf-spin" />
              Publishing…
            </>
          ) : (
            <>
              Publish final
              <ArrowUpRight size={14} />
            </>
          )}
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}
