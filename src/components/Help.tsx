import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  HardDrive,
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
  UserPlus,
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
  client: UserPlus,
  import: FolderInput,
  organise: Tags,
  files: FileVideo,
  studio: Video,
  drive: HardDrive,
  review: Clapperboard,
  frameio: Link2,
  publish: CloudUpload,
  thumbnail: Images,
  generator: Images,
  status: ListChecks,
  settings: Settings,
  faq: LifeBuoy,
};
type Topic = keyof typeof icons;
const groups: [string, Topic[]][] = [
  ["Getting started", ["overview", "production", "projects", "client"]],
  ["Production", ["import", "organise", "studio", "files", "drive"]],
  ["Approval & delivery", ["review", "frameio", "thumbnail", "publish"]],
  ["Reference", ["status", "settings", "generator", "faq"]],
];
const shortcuts: [Topic, string, string][] = [
  ["client", "New client", "Companies, guests and bookings"],
  ["import", "Import media", "Choose files and check the transfer"],
  ["files", "Editing", "Projects, media and shared notes"],
  ["frameio", "Send for review", "Share a version through Frame.io"],
  ["thumbnail", "Delivery", "Artwork, description and transcript"],
  ["publish", "Publish the final", "Check the video, clips and destination"],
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
      search:
        section.toLowerCase().replace(/!\[([^\]]+)\]\(.+?\)/g, "$1").replace(/[*_]/g, " ") +
        (key === "faq" ? " faqs troubleshooting" : ""),
    };
  });
const readingOrder = groups.flatMap(([, keys]) => keys);
articles.sort((a, b) => readingOrder.indexOf(a.key) - readingOrder.indexOf(b.key));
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
        title={expanded ? "Close image" : "Enlarge"}
        aria-label={expanded ? "Close image" : "Enlarge " + caption}
        onClick={() => setZoom(!zoom)}
      >
        <img src={url} alt={caption} />
        <span className="ph-zoom-icon" aria-hidden="true">
          {expanded ? <X size={16} /> : <Maximize2 size={15} />}
        </span>
        {points.map(([x, y], i) => (
          <span
            className="ph-marker"
            key={i}
            style={{ left: x + "%", top: y + "%" }}
          >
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
  if (block.startsWith("![") && block.includes("\n![")) {
    return (
      <div className="ph-comparison">
        {block.split("\n").map((line) => (
          <Block key={line} block={line} />
        ))}
      </div>
    );
  }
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
    scroll = useRef<HTMLDivElement>(null);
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
  const results = articles.filter(a => words.every(word => a.search.includes(word)));
  const titleMatch = words.length && results.find(a =>
    words.every(word => a.title.toLowerCase().includes(word)));
  const sections = words.length ? results.flatMap(a => {
    if (a.key === "faq") return [];
    return a.blocks.flatMap((block, id) =>
      block.startsWith("### ") && words.every(word => block.toLowerCase().includes(word))
        ? [{ key: a.key, id, title: block.slice(4) }] : []);
  }) : [];
  const questions = words.length
    ? (articles
        .find((a) => a.key === "faq")
        ?.blocks.flatMap((block, id) => {
          if (
            !block.startsWith("### ") ||
            !block.includes("\n") ||
            !words.every((word) => block.toLowerCase().includes(word))
          )
            return [];
          return [{ id, title: block.slice(4, block.indexOf("\n")) }];
        }) ?? [])
    : [];
  function go(key: Topic, question?: number, section?: number) {
    setTopic(key);
    setQuery("");
    scroll.current?.scrollTo(0, 0);
    scroll.current?.focus();
    if (section !== undefined) {
      requestAnimationFrame(() => scroll.current?.querySelector(
        `article[data-topic="${key}"] [data-section="${section}"]`
      )?.scrollIntoView({ block: "start" }));
    }
    if (question !== undefined) {
      requestAnimationFrame(() => {
        const detail = scroll.current?.querySelector<HTMLDetailsElement>(
          `[data-question="${question}"]`,
        );
        if (!detail) return;
        detail.open = true;
        detail.scrollIntoView({ block: "start" });
      });
    }
  }
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    scroll.current?.focus({ preventScroll: true });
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
              placeholder="Search Help"
              aria-label="Search Help"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                if (titleMatch) go(titleMatch.key);
                else if (sections.length) go(sections[0].key, undefined, sections[0].id);
                else if (
                  questions.length &&
                  (results.length === 1 ||
                    questions[0].title
                      .toLowerCase()
                      .includes(query.trim().toLowerCase()))
                )
                  go("faq", questions[0].id);
                else if (results.length) go(results[0].key);
              }}
            />
          </label>
          {sections.length > 0 && <section>
            <h2>Matching sections</h2>
            {sections.map(item => <button type="button" key={item.key + item.id}
              onClick={() => go(item.key, undefined, item.id)}><ChevronRight size={14}/>{item.title}</button>)}
          </section>}
          {!results.length && (
            <p role="status">No matches. Try “link”, “media” or “final”.</p>
          )}
          {groups.map(([name, keys]) => {
            const matches = results.filter(a => keys.includes(a.key));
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
                      onClick={() =>
                        go(
                          a.key,
                          a.key === "faq" ? questions[0]?.id : undefined,
                        )
                      }
                    >
                      <Icon size={16} />
                      {a.title}
                    </button>
                  );
                })}
              </section>
            ) : null;
          })}
          {questions.length > 0 && (
            <section>
              <h2>Matching questions</h2>
              {questions.map(({ id, title }) => (
                <button type="button" key={id} onClick={() => go("faq", id)}>
                  {title}
                </button>
              ))}
            </section>
          )}
        </nav>
        <div className="ph-scroll" ref={scroll} tabIndex={-1}>
          {articles.map((a, i) => (
            <article key={a.key} data-topic={a.key} hidden={i !== index}>
              <div className="ph-category">{groups.find(([,keys]) => keys.includes(a.key))?.[0]}</div>
              <h1>{a.title}</h1>
              {a.key === "overview" && <div className="ph-flow">
                {shortcuts.map(([key, title, detail]) => {
                  const Icon = icons[key];
                  return <button type="button" key={key} onClick={() => go(key)}>
                    <Icon size={17}/><span><strong>{title}</strong><small>{detail}</small></span><ChevronRight size={14}/>
                  </button>;
                })}
              </div>}
              {a.blocks.map((block, j) => {
                if (
                  a.key === "faq" &&
                  block.startsWith("### ") &&
                  block.includes("\n")
                )
                  return (
                    <details key={j} data-question={j}>
                      <summary>{block.split("\n")[0].slice(4)}</summary>
                      <p>{inline(block.slice(block.indexOf("\n") + 1))}</p>
                    </details>
                  );
                if (block.startsWith("### ")) return <h3 key={j} data-section={j}>{block.slice(4)}</h3>;
                return <Block key={j} block={block} />;
              })}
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
export function HelpLink({
  topic,
  caption,
}: {
  topic: Topic;
  caption?: string;
}) {
  const label =
    "Help with " + articles.find((article) => article.key === topic)?.title;
  return (
    <button
      type="button"
      className="ph-link"
      title={label}
      aria-label={caption ?? label}
      onClick={() =>
        window.dispatchEvent(new CustomEvent("pepper-help", { detail: topic }))
      }
    >
      {caption ?? <CircleHelp size={16} />}
    </button>
  );
}
export function Help({ context }: { context: Topic }) {
  const [open, setOpen] = useState<Topic | null>(null);
  function current(): Topic {
    if (document.querySelector(".client-issues-dialog[open]")) return "status";
    if (context === "import" && document.querySelector(".ig-browser"))
      return "import";
    if ((context === "import" || context === "projects") && document.querySelector(".nc-form"))
      return "client";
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
