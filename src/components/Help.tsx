import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  Clapperboard,
  CloudUpload,
  FileVideo,
  FolderInput,
  Folders,
  Images,
  Info,
  ListChecks,
  Maximize2,
  MousePointer2,
  Printer,
  Search,
  Settings,
  ShieldAlert,
  Video,
  X,
  Link2,
  Tags,
  LifeBuoy,
  Play,
} from "lucide-react";
import guide from "../../Pepper-User-Guide.md?raw";
import "./Help.css";

const icons = {
  overview: BookOpen,
  production: MousePointer2,
  projects: Folders,
  import: FolderInput,
  organise: Tags,
  files: FileVideo,
  studio: Video,
  review: Clapperboard,
  frameio: Link2,
  publish: CloudUpload,
  thumbnail: Images,
  status: ListChecks,
  settings: Settings,
  troubleshooting: LifeBuoy,
};
type Topic = keyof typeof icons;
const groups: [string, Topic[]][] = [
  ["Getting started", ["overview", "production", "projects"]],
  ["Production", ["import", "organise", "files", "studio"]],
  ["Review & delivery", ["review", "frameio", "publish", "thumbnail"]],
  ["Reference", ["status", "settings", "troubleshooting"]],
];
const illustrations = import.meta.glob<string>(
  ["../../docs/screenshots/*.jpg", "../../docs/*.svg"],
  { eager: true, query: "?url", import: "default" },
);
// Each ## article has a stable <!-- topic --> key, independent of its display title.
const articles = guide
  .replace(/\r/g, "")
  .split(/^## /m)
  .slice(1)
  .map((section) => {
    const [title, id, ...lines] = section.trim().split("\n");
    const key = id.replace(/<!--|-->/g, "").trim() as Topic;
    return {
      key,
      title,
      blocks: lines.join("\n").trim().split(/\n\n+/),
      search: section.toLowerCase().replace(/[*_]/g, " "),
    };
  });
function inline(text: string) {
  return text
    .split(/\*\*(.*?)\*\*/g)
    .map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));
}
type Figure = {
  url: string;
  diagram: boolean;
  caption: string;
  points: number[][];
  demo: boolean;
};
function FigureView({
  figure,
  expanded = false,
}: {
  figure: Figure;
  expanded?: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(false);
  const { url, caption, points } = figure;
  const drag = figure.demo;
  return (
    <figure className={figure.diagram ? "ph-map" : undefined}>
      <button
        type="button"
        className="ph-picture"
        aria-label={expanded ? "Close image" : "Enlarge " + caption}
        onClick={() => setZoom(!zoom)}
      >
        <img src={url} alt={caption} />
        {points.map(([x, y], i) => (
          <span key={i} style={{ left: x + "%", top: y + "%" }}>
            {i + 1}
          </span>
        ))}
        {playing && (
          <MousePointer2
            className="ph-pointer"
            onAnimationEnd={() => setPlaying(false)}
          />
        )}
      </button>
      <figcaption>
        {caption}
        {drag && !expanded && (
          <button type="button" onClick={() => setPlaying(true)}>
            <Play size={13} /> Show drag
          </button>
        )}
        <button type="button" onClick={() => setZoom(!zoom)}>
          {expanded ? <X size={15} /> : <Maximize2 size={14} />}
          {expanded ? "Close" : "Enlarge"}
        </button>
      </figcaption>
      {zoom && !expanded && (
        <Zoom figure={figure} close={() => setZoom(false)} />
      )}
    </figure>
  );
}
function Zoom({ figure, close }: { figure: Figure; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={figure.caption}
      className="ph-zoom"
      onCancel={(e) => e.stopPropagation()}
      onClose={close}
      onClick={close}
    >
      <FigureView expanded figure={figure} />
    </dialog>
  );
}
function Block({ block }: { block: string }) {
  const image = block.match(
    /^!\[(.*?)\]\((\S+\.(?:jpg|svg))(?: "([^"]+)")?\)$/,
  );
  if (image) {
    const [, caption, path, coords] = image;
    const url = illustrations["../../" + path];
    if (!url) return <p>{caption}</p>;
    return (
      <FigureView
        figure={{
          url,
          diagram: path.endsWith(".svg"),
          demo: path.endsWith("/assign.jpg") && coords?.split(" ").length === 2,
          caption,
          points: coords
            ? coords.split(" ").map((pair) => pair.split(",").map(Number))
            : [],
        }}
      />
    );
  }
  if (block.startsWith("### ")) return <h3>{block.slice(4)}</h3>;
  if (block.startsWith("> ")) {
    const warning = block.startsWith("> **Check"),
      done = block.startsWith("> **Done");
    const Icon = warning ? ShieldAlert : done ? CheckCircle2 : Info;
    return (
      <aside className={warning ? "warning" : done ? "done" : ""}>
        <Icon size={18} />
        <div>{inline(block.slice(2))}</div>
      </aside>
    );
  }
  if (block.startsWith("1. ") || block.startsWith("- ")) {
    const List = block.startsWith("- ") ? "ul" : "ol";
    return (
      <List>
        {block.split("\n").map((line, i) => (
          <li key={i}>{inline(line.replace(/^(\d+\.|-) /, ""))}</li>
        ))}
      </List>
    );
  }
  return <p>{inline(block)}</p>;
}
function Handbook({ start, close }: { start: Topic; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null);
  const [topic, setTopic] = useState(start),
    [query, setQuery] = useState("");
  const index = Math.max(
    0,
    articles.findIndex((a) => a.key === topic),
  );
  const words = query
    .toLowerCase()
    .trim()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const results = articles.filter((a) =>
    words.every((word) => a.search.includes(word)),
  );
  function go(key: Topic) {
    setTopic(key);
    setQuery("");
    scroll.current?.scrollTo(0, 0);
    scroll.current?.focus();
  }
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    search.current?.focus();
    function keys(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        const zoom = node.querySelector<HTMLDialogElement>(".ph-zoom");
        if (zoom) zoom.close();
        else close();
      } else if (e.key === "F1") {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }
    window.addEventListener("keydown", keys, true);
    return () => {
      window.removeEventListener("keydown", keys, true);
      node.close();
    };
  }, []);
  return createPortal(
    <dialog
      className="ph"
      aria-label="Pepper Help"
      ref={dialog}
      onCancel={(e) => {
        if (e.target === dialog.current) close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <BookOpen size={19} />
        <strong>Pepper Help</strong>
        <button
          type="button"
          title="Print guide or save as PDF"
          aria-label="Print guide"
          onClick={() => window.print()}
        >
          <Printer size={16} />
        </button>
        <button type="button" aria-label="Close Help" onClick={close}>
          <X size={19} />
        </button>
      </header>
      <div className="ph-body">
        <nav aria-label="Help articles">
          <label>
            <Search size={15} />
            <input
              type="search"
              ref={search}
              placeholder="Search Help"
              aria-label="Search Help"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && results.length) go(results[0].key);
              }}
            />
          </label>
          {!results.length && (
            <p role="status">No matches. Try “link”, “media” or “final”.</p>
          )}
          {groups.map(([name, keys]) => {
            const matches = results.filter((a) => keys.includes(a.key));
            return matches.length ? (
              <section key={name}>
                <h2>{name}</h2>
                {matches.map((a) => {
                  const Icon = icons[a.key];
                  return (
                    <button
                      type="button"
                      key={a.key}
                      aria-current={topic === a.key ? "page" : undefined}
                      onClick={() => go(a.key)}
                    >
                      <Icon size={16} />
                      {a.title}
                    </button>
                  );
                })}
              </section>
            ) : null;
          })}
        </nav>
        <div className="ph-scroll" ref={scroll} tabIndex={-1}>
          {articles.map((a, i) => (
            <article key={a.key} data-topic={a.key} hidden={i !== index}>
              <h1>{a.title}</h1>
              {a.blocks.map((block, j) => {
                if (a.key === "troubleshooting" && j > 0)
                  return (
                    <details key={j}>
                      <summary>{block.split("\n")[0].slice(4)}</summary>
                      <p>{inline(block.slice(block.indexOf("\n") + 1))}</p>
                    </details>
                  );
                return <Block key={j} block={block} />;
              })}
              {a.key === "overview" && (
                <div className="ph-flow">
                  {articles
                    .filter((x) =>
                      [
                        "projects",
                        "import",
                        "organise",
                        "files",
                        "review",
                        "frameio",
                        "publish",
                        "thumbnail",
                      ].includes(x.key),
                    )
                    .map((x) => {
                      const Icon = icons[x.key];
                      return (
                        <button
                          type="button"
                          key={x.key}
                          onClick={() => go(x.key)}
                        >
                          <Icon size={18} />
                          {x.title}
                          <ChevronRight size={14} />
                        </button>
                      );
                    })}
                </div>
              )}
            </article>
          ))}
          <footer>
            {index > 0 && (
              <button type="button" onClick={() => go(articles[index - 1].key)}>
                <ArrowLeft size={15} />
                {articles[index - 1].title}
              </button>
            )}
            {index < articles.length - 1 && (
              <button type="button" onClick={() => go(articles[index + 1].key)}>
                {articles[index + 1].title}
                <ArrowRight size={15} />
              </button>
            )}
          </footer>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
export function HelpLink({ topic }: { topic: Topic }) {
  return (
    <button
      type="button"
      className="ph-link"
      title="Help with this step"
      aria-label={"Help with " + topic}
      onClick={() =>
        window.dispatchEvent(new CustomEvent("pepper-help", { detail: topic }))
      }
    >
      <CircleHelp size={16} />
    </button>
  );
}
export function Help({ context }: { context: Topic }) {
  const [open, setOpen] = useState<Topic | null>(null);
  function current(): Topic {
    if (context === "import" && document.querySelector(".ig-confirm-dialog"))
      return "organise";
    if (context !== "overview") return context;
    const area =
      document.activeElement?.closest<HTMLElement>("[data-help-topic]") ??
      Array.from(
        document.querySelectorAll<HTMLElement>("[data-help-topic]"),
      ).find((element) => {
        const { top, bottom } = element.getBoundingClientRect();
        return top < innerHeight && bottom > 0;
      });
    const tab = area?.dataset.helpTopic;
    return tab && Object.prototype.hasOwnProperty.call(icons, tab)
      ? (tab as Topic)
      : tab
        ? "files"
        : "overview";
  }
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "F1") {
        e.preventDefault();
        if (!open) setOpen(current());
      }
    }
    function show(e: Event) {
      setOpen((e as CustomEvent<Topic>).detail);
    }
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pepper-help", show);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pepper-help", show);
    };
  }, [context, open]);
  return (
    <>
      <button
        type="button"
        className="window-control"
        aria-label="Help"
        title="Help (F1)"
        onClick={() => setOpen(current())}
      >
        <CircleHelp size={17} />
      </button>
      {open && <Handbook start={open} close={() => setOpen(null)} />}
    </>
  );
}
