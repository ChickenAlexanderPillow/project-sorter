import { recordDraftSave } from "../components/draftTimes";
import { DeliveryReview } from "../components/PublishReview";
import { neededFields, deliveryPatch, generateOnce, retainResult } from "./delivery.mjs";
import { Transcript } from "./Transcript";
import { ProductFrames, sampleVideo } from "./ProductFrames";
import { useTranscription } from "./useTranscription";
import { useDismiss } from "./useDismiss";
import { pendingFor, queue, synced } from "./pending";
import { Icon, Writing, Highlight, Guest, CopyButton, RetryButton } from "./Fields";
import { chapterErrors, chapterTime } from "./chapters.mjs";
import {
  Sparkles,
  LoaderCircle,
  CircleAlert,
  ChevronDown,
  ArrowUpRight,
  Image as ArtworkIcon,
  FileText,
  ScrollText,
  Redo2,
  Maximize2,
  Minimize2,
  Video,
  Camera,
  ArrowRight,
  Clock3,
  Trash2,
  Plus,
  Check,
  Ellipsis,
} from "lucide-react";
import React, { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { playbackSrc } from "../components/previewPreparation";
import { FlipHorizontal, RotateCcw, Undo2 } from "lucide-react";
import { drawPreview, pickPortrait, highlightPortrait } from "./render";
import { resolveCopy, splitDescription, titleCase } from "../../src-tauri/resources/media-tools/copy.mjs?sections";
import "./layout.css";
import "./editor.css";

// The editor sits inside a scrolling client list. Keep the sidebar within
// the visible portion of that list as the client row moves or resizes.
function fitSidebar(grid) {
  const viewport = grid.closest(".table-scroll");
  const scroller = viewport || window;
  const resize = () => {
    if (!grid.clientWidth) return;
    const bounds = viewport?.getBoundingClientRect();
    const top = Math.max(bounds?.top ?? 0, grid.getBoundingClientRect().top);
    const bottom = Math.min(window.innerHeight, bounds?.bottom ?? Infinity);
    grid.style.setProperty("--nt-available", Math.floor(bottom - top - 16) + "px");
  };
  const observer = new ResizeObserver(resize);
  observer.observe(grid);
  if (viewport) observer.observe(viewport);
  scroller.addEventListener("scroll", resize, { passive: true });
  window.addEventListener("resize", resize);
  resize();
  return () => {
    observer.disconnect();
    scroller.removeEventListener("scroll", resize);
    window.removeEventListener("resize", resize);
  };
}

const session = crypto.randomUUID();
const image = (file) =>
  new Promise((ok, no) => {
    const reader = new FileReader();
    reader.onload = () => ok(reader.result);
    reader.onerror = no;
    reader.readAsDataURL(file);
  });
export function artwork(d, vertical = false) {
  const product = d.type === "PRODUCT",
    interview = d.type === "HUDDLE";
  const logo = product
    ? "product"
    : interview
      ? d.sponsored
        ? "interviews_with_sponsor"
        : "huddle_interviews"
      : d.sponsored
        ? "spotlight_with_sponsor"
        : "huddle";
  const { company, subtitle } = resolveCopy(d),
    guest = d.identity.people[0];
  const p = d.photos[product ? "product" : guest?.id] ?? {};
  const photo = p.showHeadshot === false ? undefined : p.headshotUrl;
  return {
    width: vertical ? 1080 : 960,
    height: vertical ? 1920 : 540,
    orientation: vertical ? "vertical" : "horizontal",
    identity: d.identity,
    portraits: d.photos,
    companiesVisible: guest
      ? { [guest.company_id]: p.showCompany !== false }
      : undefined,
    mode: interview ? "Interviews" : "Exhibitor",
    rawMode: product ? "Product" : interview ? "Interviews" : "Exhibitor",
    backgroundUrl:
      "/thumbnail/background_" +
      (d.background || (product ? "orange" : interview ? "red_new" : "red")) +
      ".jpg",
    logoUrl: "/thumbnail/" + logo + ".png",
    brightness: 1,
    headline: d.title
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .join(" // "),
    subtitle,
    company: p.showCompany === false ? "" : company,
    guestName: p.showName === false ? "" : guest?.name || "",
    jobTitle: p.showTitle === false ? "" : guest?.title || "",
    headshotUrl: product && !vertical ? undefined : photo,
    productUrl: product ? photo : undefined,
    headshotScale: p.scale ?? 1,
    productScale: p.scale ?? 1,
    headshotFlipped: p.flip,
    offsetX: -(p.x || 0) * 360,
    offsetY: -(p.y || 0) * 540,
  };
}
async function render(d, vertical) {
  const canvas = document.createElement("canvas");
  const state = artwork(d, vertical);
  await Promise.all(
    [state.logoUrl, ...Object.values(d.photos).map((p) => p.headshotUrl)]
      .filter(Boolean)
      .map((url) => {
        const img = new Image();
        img.src = url;
        return img.decode();
      }),
  );
  await drawPreview(canvas, state);
  return canvas.toDataURL("image/jpeg", 0.96);
}
const clock = (t) =>
  [Math.floor(t / 60), Math.floor(t % 60)]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
export function ThumbnailEditor({
  clientPath,
  active = true,
  initialView = "Artwork",
  advanced,
  transport,
  videoUrl,
  previewRequest,
  onDelivered,
  onRetryingChange,
  ideas = [],
  previous,
  localClient,
}) {
  const publishButton = useRef(),
    handledRequest = useRef(0);
  const redo = useRef([]);
  const [job, setJob] = useState(""),
    [showTitles, showChoices] = useState(false);
  const inFlight = useRef(false),
    mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onRetryingChange?.(false);
    };
  }, [onRetryingChange]);
  const [wide, expand] = useState(false),
    [versionMenu, versions] = useState(false),
    [prior, choose] = useState(null),
    [timings, review] = useState(false),
    [options, more] = useState(false);
  const versionPopup = useDismiss(versionMenu, versions);
  const optionsPopup = useDismiss(options, more);
  const suggestionsPopup = useDismiss(showTitles, showChoices);
  const [live, set] = useState(),
    [mine, control] = useState(false),
    [message, status] = useState("Preparing…"),
    [request, ask] = useState(),
    [view, tab] = useState(initialView),
    [hover, highlight] = useState(""),
    [inline, type] = useState(),
    [guest, select] = useState(),
    [library, showLibrary] = useState(),
    [preview, show] = useState(),
    [file, source] = useState(""),
    [fileUrl, setFileUrl] = useState(null),
    [busy, wait] = useState(false);
  const d = prior?.draft ?? live;
  const [before, compare] = useState();
  const [upstream, setUpstream] = useState();
  const [boxes, measure] = useState({});
  const overlay = useRef(),
    canvas = useRef(),
    video = useRef(),
    drag = useRef(),
    undo = useRef([]),
    current = useRef(),
    dirty = useRef(false),
    saving = useRef(false),
    group = useRef();
  const local = localClient
    ? "thumbnail-dev:" +
      JSON.stringify([
        clientPath,
        localClient.clean?.relative_path,
        localClient.clean?.size,
        localClient.clean?.added_at,
      ])
    : "thumbnail:" + clientPath;
  const input = useRef(localClient);
  input.current = localClient;
  const [extraGuest, showGuest] = useState(false);

  const [firstName, setName] = useState("");
  const [role, setRole] = useState("");
  const [companyId, setCompany] = useState("");
  const devTransport =
    localClient && import.meta.env?.DEV
      ? async (request) => {
          const { localDraft } = await import("./localDraft");
          return localDraft({ clientPath, ...input.current })(request);
        }
      : null;
  const [pending, setPending] = useState([]);
  const refreshQueue = () =>
    pendingFor(local)
      .then(setPending)
      .catch((e) => status(String(e)));
  useEffect(() => {
    void refreshQueue();
  }, [local]);

  const call = (action, extra = {}) =>
    (
      devTransport ??
      transport ??
      ((request) => invoke("thumbnail_editor", { clientPath, request }))
    )({ action, session, advanced, rev: current.current?.rev, ...extra });
  function update(value) {
    current.current = splitDescription(value);
    set(current.current);
  }
  function edit(patch, tag) {
    if (!mine || busy || prior || job || generating) return;
    if (tag !== "history") {
      redo.current = [];
      if ("chapters" in patch) patch = { ...patch, chapterSource: current.current.id };
    }
    // A pasted transcript may still be mid-sentence. Wait for the next
    // Delivery visit before using it for a paid request.
    if ("transcriptText" in patch && tag !== "history") requested.current = null;
    const old = current.current;
    if (tag !== "history" && (!tag || group.current !== tag)) {
      undo.current.push(old);
      if (undo.current.length > 40) undo.current.shift();
    }
    group.current = tag;
    const next = tag === "history" ? patch : { ...old, ...patch };
    if (
      tag !== "history" &&
      ("segments" in patch ||
        "transcriptText" in patch ||
        "event" in patch ||
        "identity" in patch)
    )
      next.headlineSet = null;
    show(null);
    stage(next);
  }
  function mergeTranscript(patch, replace) {
    if (replace) {
      const old = current.current;
      if (old.id !== live.id) return;
      undo.current = [...undo.current.slice(-39), old];
      redo.current = [];
      show(null);
      stage({
        ...old,
        ...patch,
        headlineSet: null,
        chapters: old.chapters.map((c) =>
          c.unresolved ? c : { ...c, ...chapterTime(patch.segments, c.time) },
        ),
      });
      return;
    }
    // Background results belong to the export, independent of artwork undo.
    const merge = (snapshot) =>
      snapshot.id === live.id &&
      !snapshot.segments.length &&
      !snapshot.transcriptText?.trim()
        ? { ...snapshot, ...patch }
        : snapshot;
    undo.current = undo.current.map(merge);
    redo.current = redo.current.map(merge);
    requested.current = live.id;
    stage(merge(current.current));
  }
  function stage(next) {
    update(next);
    dirty.current = true;
    try {
      localStorage.setItem(local, JSON.stringify(next));
    } catch {
      status("Local recovery storage full");
    }
  }
  async function flush() {
    if (saving.current) return false;
    if (!dirty.current) return true;
    saving.current = true;
    const before = current.current;
    try {
      const response = await call("save", { d: before });
      recordDraftSave(clientPath, response.savedMs ?? Date.now(), !!devTransport);
      if (before === current.current) {
        update(response.d);
        dirty.current = false;
        localStorage.removeItem(local);
        status("");
      } else update({ ...current.current, rev: response.d.rev });
      return !dirty.current;
    } catch (e) {
      status(String(e));
      return false;
    } finally {
      saving.current = false;
    }
  }
  const [checkedClient, setCheckedClient] = useState(null);
  const requested = useRef();
  const attempted = useRef();
  useEffect(() => {
    if (!active) { setCheckedClient(null); show(null); }
    let alive = true,
      opening = true,
      running = false;
    async function refresh() {
      if (running || dirty.current || saving.current) return;
      running = true;
      try {
        const res = await call("open");
        if (!alive || dirty.current) return;
        const newExport = current.current?.id !== res.d.id;
        if (newExport || current.current?.rev !== res.d.rev) {
          show(null);
          compare(null);
          showLibrary(null);
          type(null);
          select(undefined);
          showChoices(false);
          const recovery = JSON.parse(localStorage.getItem(local) || "null");
          if (recovery?.rev === res.d.rev && res.mine) {
            const recovered =
              localClient && import.meta.env?.DEV
                ? (await import("./localDraft")).manualCopy(recovery)
                : recovery;
            if (!alive || dirty.current) return;
            update(recovered);
            dirty.current = true;
            status("Recovered local edits");
          } else {
            update(res.d);
            undo.current = [];
            redo.current = [];
            status(
              recovery ? "Local revision differs. Review before editing." : "",
            );
          }
        }
        setUpstream(res.identity);
        source(res.file);
        control(res.mine);
        if (active) {
          if (opening || newExport) requested.current = res.d.id;
          opening = false;
          setCheckedClient(clientPath);
        }
        ask(res.request);
      } catch (e) {
        if (alive) status(String(e));
      } finally {
        running = false;
      }
    }
    refresh();
    const id = setInterval(refresh, 12000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [clientPath, active, advanced]);
  useEffect(() => {
    if (!active || !d || !previewRequest || handledRequest.current === previewRequest)
      return;
    handledRequest.current = previewRequest;
    if (!preview && !publishButton.current?.disabled)
      publishButton.current?.click();
    else if (d.review) tab("Description");
  }, [active, d, previewRequest, preview]);
  useEffect(() => {
    if (live && dirty.current) {
      const id = setTimeout(flush, 550);
      return () => clearTimeout(id);
    }
  }, [d]);
  useEffect(() => {
    if (!canvas.current || !d || view === "Transcript") return;
    let active = true;
    const next = {};
    drawPreview(canvas.current, {
      ...artwork(d),
      bounds: (part, x, y, w, h) => {
        next[part] = {
          left: x / 9.6 + "%",
          top: y / 5.4 + "%",
          width: w / 9.6 + "%",
          height: h / 5.4 + "%",
        };
      },
    })
      .then(() => {
        if (active) measure(next);
      })
      .catch((e) => status(String(e)));
    return () => {
      active = false;
    };
  }, [d, view, preview]);
  const selectedId =
    guest ?? (d?.type === "PRODUCT" ? "product" : d?.identity.people[0]?.id);
  useEffect(() => {
    if (canvas.current && overlay.current)
      highlightPortrait(
        canvas.current,
        overlay.current,
        hover === "portrait" ? selectedId : undefined,
      );
  }, [boxes, hover, selectedId, view, preview]);
  const canTranscribe = localClient ? !!localClient.clean : !!file;
  const { transcribing, speechError, retry } = useTranscription({
    clientPath,
    active: active && checkedClient === clientPath,
    draft: live,
    enabled: canTranscribe && mine && !prior && !busy && !job,
    dirty,
    edit: mergeTranscript,
    session,
    advanced,
    clean: localClient?.clean,
    transport,
  });
  const [generationError, failGeneration] = useState(null);
  const fields = d && !prior ? neededFields(d) : [];
  const ready = mine && !busy && !prior && !job && active && checkedClient === clientPath;
  const hasTranscript = !!(d?.segments.length || d?.transcriptText?.trim());
  const shouldStart = mine && !busy && !prior && !job && !transcribing && hasTranscript &&
    requested.current === d.id && fields.length > 0 && attempted.current !== d.id;
  useEffect(() => {
    if (!shouldStart || dirty.current || saving.current || inFlight.current) return;
    void runEditorial("delivery");
  });
  useEffect(() => {
    if (!file) {
      setFileUrl(null);
      return;
    }
    let active = true;
    void playbackSrc(file)
      .then((next) => {
        if (active) setFileUrl(next);
      })
      .catch(() => {
        if (active) setFileUrl(null);
      });
    return () => {
      active = false;
    };
  }, [file]);
  if (!d) return (
    <div className="nt"><p role="status">
      {message.startsWith("Preparing") && <LoaderCircle className="nt-spin" size={14} />} {message}
    </p></div>
  );
  const { identity, photos } = d,
    copy = resolveCopy(d),
    { introValues, highlightValues, highlightText, info, subtitle } = copy,
    product = d.type === "PRODUCT";
  const guests = product
    ? [{ id: "product", name: "Product" }]
    : identity.people;
  const id = selectedId,
    p = photos[id] ?? {};
  const change = (key, patch, tag) =>
    edit(
      {
        photos: {
          ...current.current.photos,
          [key]: { ...current.current.photos[key], ...patch },
        },
      },
      tag,
    );
  const error = (e) => status(String(e));
  const url = prior?.url || videoUrl || fileUrl;
  const awaitingSpeech = !prior && (job === "transcript" || transcribing ||
    (ready && canTranscribe && !hasTranscript && !speechError));
  const generating = awaitingSpeech || shouldStart || job === "delivery";
  const readOnly = !mine || busy || !!prior || !!job || generating;
  const loading = field => job === field ||
    (field === "headlines" && (job === "title" || job === "sub")) ||
    (generating && (fields.includes(field) ||
      (field === "chapters" && awaitingSpeech && (!d.chapters.length || d.review))));
  const transcript = d.segments.length
    ? d.segments.map((s) => s.text).join("\n")
    : d.transcriptText || "";
  const hasText = !!transcript.trim();

  const choices = d.headlineSet?.source === d.id ? d.headlineSet.choices : [];
  const fixed = d.type !== "HUDDLE" && !d.manualSubtitle;
  const titleLabel = product
    ? "Find product names"
    : d.type === "HUDDLE"
      ? "Generate title pairs"
      : "Generate headlines";
  async function runEditorial(task) {
    const automatic = task === "delivery";
    const suggestions = task === "headlines";
    const heading = task === "title" || task === "sub";
    const defaultSubtitle = task === "sub" && d.type !== "HUDDLE";
    const requestedFields = automatic ? fields : suggestions ? undefined : [heading ? "headlines" : task === "highlights" ? "description" : task];
    if ((!automatic && readOnly) || inFlight.current) return;
    failGeneration(null);
    if (automatic) attempted.current = d.id;
    if (!hasText && !defaultSubtitle) {
      tab("Transcript");
      return;
    }
    inFlight.current = true;
    if (!automatic && !suggestions) onRetryingChange?.(true);
    setJob(task);
    try {
      if (saving.current) throw Error("Saving edits. Try again in a moment.");
      if (!(await flush())) return;
      const start = current.current;
      if (!mounted.current || start.id !== d.id) return;
      if (defaultSubtitle) {
        edit({ manualSubtitle: false });
        await flush();
        return;
      }
      const request = {
        action: "headlines",
        fields: requestedFields,
        session,
        id: d.id,
        rev: start.rev,
        mode: d.type,
        transcript: d.segments.length
          ? d.segments.map(s => s.text.replace(/\s+/g, " ")).join("\n")
          : transcript,
        companies: identity.companies.map((c) => c.name),
        guests: identity.people.map((g) => g.name),
        event: d.event,
        ...(requestedFields?.includes("description") && {
          duration: start.duration ?? start.segments.at(-1)?.end ?? start.segments.at(-1)?.time,
          productName: product ? start.product || start.title : undefined,
          chapterLabels: requestedFields.includes("chapters") ? [] : start.chapters.map(c => c.label),
        }),
        ...(heading && start.type === "HUDDLE"
          ? task === "title" ? { keepSubtitle: start.sub } : { keepHeadline: start.title }
          : {}),
      };
      const cached = automatic && fields.includes("headlines") && choices.length;
      if (cached) request.fields = fields.filter(f => f !== "headlines");
      const resultKey = JSON.stringify([clientPath, start.id, start.rev, request.fields, task]);
      const result = request.fields?.length === 0 ? {} : await generateOnce(
        resultKey,
        () => transport ? transport(request) : invoke("thumbnail_editor", { clientPath, request }),
      );
      if (!mounted.current) {
        if (automatic) retainResult(resultKey, result);
        return;
      }
      if (current.current !== start) throw Error("Draft changed. The result was not applied.");
      if (automatic) {
        const patch = deliveryPatch(start, fields, cached ? { ...result, choices } : result);
        const next = { ...start, ...patch };
        if (neededFields(next).length)
          failGeneration({ id: d.id, message: result.warning || "Some delivery fields are missing." });
        undo.current = undo.current.map(old => ({ ...old, ...patch }));
        redo.current = redo.current.map(old => ({ ...old, ...patch }));
        stage(next);
      } else if (suggestions) {
        edit({ headlineSet: { source: start.id, choices: result.choices } });
        showChoices(true);
        tab("Artwork");
      } else {
        const patch = deliveryPatch(start, requestedFields, result, task);
        const value = patch[task === "description" ? "body" : task];
        if (!value || (task === "highlights" && !value.length)) throw Error(result.warning || "No usable replacement was returned.");
        edit(patch);
        if (heading) showChoices(false);
      }
      await flush();
    } catch (e) {
      if (mounted.current) failGeneration({ id: d.id, message: String(e) });
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setJob("");
        if (!automatic && !suggestions) onRetryingChange?.(false);
      }
    }
  }
  function pickTitle(choice) {
    edit({
      title: product ? choice.title : titleCase(choice.title),
      ...(d.type === "HUDDLE" ? { sub: titleCase(choice.sub) } : {}),
      ...(product ? { product: choice.title } : {}),
    });
    showChoices(false);
  }
  async function action(fn) {
    wait(true);
    try {
      if (await flush()) await fn();
    } catch (e) {
      error(e);
    } finally {
      wait(false);
    }
  }
  async function retryTranscript() {
    if (readOnly || !retry || inFlight.current) return;
    inFlight.current = true;
    onRetryingChange?.(true);
    setJob("transcript");
    try {
      if (!(await flush())) return;
      const start = current.current;
      if (!mounted.current || start.id !== d.id) return;
      const segments = await retry(start);
      if (!segments || !mounted.current) return;
      if (current.current !== start) throw Error("Draft changed. The result was not applied.");
      mergeTranscript({ segments, transcriptText: "" }, hasTranscript);
      await flush();
    } catch (e) {
      if (mounted.current) error(e);
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setJob("");
        onRetryingChange?.(false);
      }
    }
  }
  async function browse(key, original, frame) {
    select(key);
    if (product) {
      if (original)
        change(key, { headshotUrl: original, showHeadshot: true, frame, source: d.source });
      return;
    }
    let result;
    try {
      result = await call("library", { guest: key, list: true });
    } catch (e) {
      if (original && photos[key]?.person) {
        await queue(local, d.source, {
          guest: key,
          person: photos[key].person,
          expected: photos[key].person,
          original,
          frame,
        });
        await refreshQueue();
        status("Portrait sync pending");
        return;
      }
      throw e;
    }
    if (original && result.current)
      return accept(key, result.current.id, result.current.id, original, frame);
    showLibrary({ ...result, key, original, frame });
  }
  async function accept(key, person, expected, original, frame, asset) {
    const payload = {
      guest: key,
      person,
      confirm: true,
      expected: expected ?? null,
      original,
      frame,
      asset,
    };
    const queued = original ? await queue(local, d.source, payload) : null;
    let result;
    try {
      result = await call("library", payload);
    } catch (e) {
      await refreshQueue();
      status("Portrait sync pending. " + String(e));
      return;
    }
    if (result.pin) {
      change(key, result.pin);
      if (queued) await synced(queued);
      await refreshQueue();
      showLibrary(null);
    } else showLibrary({ ...result, key });
  }
  function capture() {
    const v = video.current,
      c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    if (!c.width) return;
    c.getContext("2d").drawImage(v, 0, 0);
    if (product)
      browse("product", c.toDataURL("image/jpeg", 0.94), v.currentTime)
        .then(() => tab("Artwork"))
        .catch(error);
  }
  function person(index, patch) {
    edit({
      ...(patch.company_id
        ? {
            body: d.body.map((part) =>
              part.guest === identity.people[index].id &&
              part.field === "Company"
                ? { ...part, id: patch.company_id }
                : part,
            ),
          }
        : {}),
      identity: {
        ...identity,
        people: identity.people.map((g, i) =>
          i === index ? { ...g, ...patch } : g,
        ),
      },
    });
  }
  function chapter(i, patch) {
    edit({
      chapters: d.chapters.map((c, j) => (i === j ? { ...c, ...patch } : c)),
    });
  }
  function seek(t) {
    function jump() {
      const player = video.current;
      if (!player) return;
      player.currentTime = t;
    }
    if (view === "Transcript") jump();
    else {
      tab("Transcript");
      requestAnimationFrame(jump);
    }
  }
  const player = !url ? (
    <div className="nt-no-video">
      <Video />
      Waiting for a clean approval export
    </div>
  ) : (
    <video ref={video} controls src={url} crossOrigin="anonymous" />
  );
  function step(from, to) {
    const old = from.current.pop();
    if (!old) return;
    to.current.push(d);
    edit({ ...old, rev: d.rev }, "history");
  }
  async function pickPrevious() {
    versions(false);
    if (!(await flush())) return;
    const result = await call("open", { compare: true });
    if (!result.before) return status("Previous clean video unavailable");
    choose({ draft: splitDescription(previous), url: await playbackSrc(result.before) });
    show(null);
    tab("Artwork");
    select(undefined);
  }
  function addGuest() {
    if (!firstName.trim()) return;
    const guest = {
      id: crypto.randomUUID(),
      name: firstName.trim(),
      title: role.trim(),
      company_id: companyId || identity.companies[0].id,
    };
    const body = d.body.length
      ? d.body
      : [
          { field: "Name", id: guest.id },
          ...(guest.title ? [", ", { field: "Title", id: guest.id }] : []),
          " at ",
          { field: "Company", id: guest.company_id, guest: guest.id },
          ". ",
        ];
    edit({
      identity: { ...identity, people: [...identity.people, guest] },
      body,
    });
    select(guest.id);
    setName("");
    setRole("");
    showGuest(false);
  }
  const errors = chapterErrors(d);
  const pendingChapters = d.chapters.some((c) => c.unresolved) || errors.some(Boolean);
  const copyChapters = d.chapters
    .map((c) => clock(c.time) + " " + c.label)
    .join("\n");
  return (
    <section
      className={"nt" + (wide && !preview ? " nt-wide" : "")}
      onBlur={() => (group.current = null)}
    >
      <nav className="cw-tabs cw-child-tabs" aria-label="Delivery views">
        {[
          [ArtworkIcon, "Artwork"],
          [FileText, "Description"],
          [ScrollText, "Transcript"],
        ].map(([I, t]) => (
          <button
            key={t}
            aria-pressed={!preview && view === t}
            onClick={() => {
              show(null);
              tab(t);
              expand(false);
              highlight("");
            }}
          >
            {(t === "Transcript" && awaitingSpeech) ||
             (t === "Artwork" && loading("headlines")) ||
             (t === "Description" && ["description", "highlights", "headlines", "chapters"].some(loading)) ? (
              <LoaderCircle className="nt-spin" aria-label={awaitingSpeech ? "Transcribing" : "Generating"} />
            ) : t === "Transcript" && !prior && speechError ? (
              <CircleAlert className="nt-warning" aria-label="Transcription failed" />
            ) : (
              <I />
            )}
            {t}
            {t === "Description" && d.review && <i />}
          </button>
        ))}
        <span className="grow" />
        <Icon
          title="Undo"
          disabled={readOnly || !undo.current.length}
          onClick={() => step(undo, redo)}
        >
          <Undo2 />
        </Icon>
        <Icon
          title="Redo"
          disabled={readOnly || !redo.current.length}
          onClick={() => step(redo, undo)}
        >
          <Redo2 />
        </Icon>
        <Icon
          title={wide ? "Show controls" : "Focus preview"}
          disabled={!!preview}
          onClick={() => expand(!wide)}
        >
          {wide ? <Minimize2 /> : <Maximize2 />}
        </Icon>
        <div className="nt-anchor">
          <Icon ref={optionsPopup.trigger} aria-expanded={options} title="Delivery options" onClick={() => more(!options)}>
            <Ellipsis />
          </Icon>
          {options && (
            <div className="nt-menu right" ref={optionsPopup.panel}>
              <label>
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={!!d.vertical}
                  onChange={(e) => edit({ vertical: e.target.checked })}
                />{" "}
                Include vertical
              </label>
              {mine && !prior && !localClient && (
                <button
                  disabled={readOnly}
                  onClick={() =>
                    action(async () => {
                      await call("release");
                      control(false);
                      more(false);
                    })
                  }
                >
                  Release control
                </button>
              )}
            </div>
          )}
        </div>
        {!localClient && (
          <div className="nt-heading">
            {d.version && (
              <div className="nt-anchor">
                <button
                  className="nt-border"
                  ref={versionPopup.trigger}
                  aria-expanded={versionMenu}
                  onClick={() => versions(!versionMenu)}
                >
                  V{d.version}
                  <ChevronDown />
                </button>
                {versionMenu && (
                  <div className="nt-menu" ref={versionPopup.panel}>
                    <button
                      onClick={() => {
                        choose(null);
                        versions(false);
                      }}
                    >
                      V{live.version} &middot; Latest export {!prior && <Check />}
                    </button>
                    {previous && (
                      <button disabled={generating} onClick={() => pickPrevious().catch(error)}>
                        V{previous.version} &middot; Previous version{" "}
                        {prior && <Check />}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            {prior ? (
              <small>Read only</small>
            ) : !mine ? (
              <button
                onClick={() =>
                  call("request")
                    .then(() => status("Control requested"))
                    .catch(error)
                }
              >
                Request control
              </button>
            ) : (
              request && (
                <button
                  disabled={readOnly}
                  onClick={() =>
                    action(async () => {
                      await call("release");
                      control(false);
                    })
                  }
                >
                  Hand over
                </button>
              )
            )}
            <button
              ref={publishButton}
              className="nt-publish"
              disabled={
                readOnly ||
                !!preview ||
                !d.title.trim() ||
                !d.event ||
                /[{}]/.test(info)
              }
              onClick={() =>
                action(async () => {
                  if (d.review || pendingChapters) {
                    tab("Description");
                    review(true);
                    expand(false);
                    return;
                  }
                  const saved = current.current;
                  const jpeg = await render(saved, false);
                  const vertical = saved.vertical ? await render(saved, true) : undefined;
                  if (saved !== current.current) return status("Delivery changed. Review again.");
                  status("");
                  show({ jpeg, vertical });
                })
              }
            >
              Publish
              <ArrowUpRight />
            </button>
          </div>
        )}
      </nav>
      {!job && !prior && generationError?.id === d.id && (
        <p role="alert">{generationError.message}</p>
      )}
      {!prior && speechError && view !== "Transcript" && (
        <p role="alert">{speechError}</p>
      )}
      {!job && message && (
        <p role="status">
          {message} {dirty.current && <button onClick={flush}>Retry</button>}
        </p>
      )}
      {preview ? (
        <DeliveryReview
          clientPath={clientPath} url={url} preview={preview} draft={d} copy={copy}
          busy={busy} disabled={readOnly || d.review || pendingChapters}
          message={message} close={() => show(null)}
          edit={view => { show(null); tab(view); expand(false); }}
          publish={() => action(async () => {
            status("");
            await call("publish", preview);
            show(null);
            status("Published");
            onDelivered?.();
          })}
        />
      ) : view !== "Transcript" ? (
        <div className="nt-grid" ref={fitSidebar}>
          <div className="nt-preview">
            <div
              className="nt-stage"
              onPointerLeave={() => {
                if (!drag.current) highlight("");
              }}
            >
              <canvas
                ref={canvas}
                tabIndex={0}
                aria-label="Portrait"
                onFocus={() => highlight("portrait")}
                onPointerMove={(e) => {
                  const hit = pickPortrait(
                    canvas.current,
                    e.clientX,
                    e.clientY,
                  );
                  if (drag.current) {
                    const a = drag.current;
                    change(
                      a.id,
                      {
                        x: a.x + (e.clientX - a.left) / a.width,
                        y: a.y + (e.clientY - a.top) / a.height,
                      },
                      "drag",
                    );
                    return;
                  }
                  if (hit) select(hit.id);
                  highlight(hit ? "portrait" : "");
                }}
                onPointerDown={(e) => {
                  if (readOnly) return;
                  const hit = pickPortrait(
                      canvas.current,
                      e.clientX,
                      e.clientY,
                    ),
                    key = hit?.id;
                  if (!key) return;
                  select(key);
                  highlight("portrait");
                  canvas.current.setPointerCapture(e.pointerId);
                  drag.current = {
                    id: key,
                    x: photos[key]?.x || 0,
                    y: photos[key]?.y || 0,
                    left: e.clientX,
                    top: e.clientY,
                    width: hit.width,
                    height: hit.height,
                  };
                }}
                onLostPointerCapture={() => {
                  drag.current = null;
                  group.current = null;
                }}
              />
              <canvas
                className="nt-highlight"
                ref={overlay}
                aria-hidden="true"
              />
              {["title", "sub", "logo", "credits"]
                .filter((part) => boxes[part])
                .map((part) => (
                  <button
                    key={part}
                    style={boxes[part]}
                    className={"nt-hit " + part}
                    data-lit={
                      hover === part ||
                      (part === "credits" &&
                        hover === "portrait" &&
                        (!p.headshotUrl || p.showHeadshot === false))
                    }
                    aria-label={part}
                    onPointerEnter={() => highlight(part)}
                    onFocus={() => highlight(part)}
                    onDoubleClick={() => {
                      if (
                        !readOnly &&
                        (part === "title" ||
                          (part === "sub" &&
                            (d.manualSubtitle || d.type === "HUDDLE")))
                      )
                        type(part);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter")
                        e.currentTarget.dispatchEvent(
                          new MouseEvent("dblclick", { bubbles: true }),
                        );
                    }}
                  />
                ))}
              {inline && (
                <textarea
                  autoFocus
                  style={boxes[inline]}
                  className={"nt-hit " + inline}
                  defaultValue={d[inline]}
                  onBlur={(e) => {
                    if (!e.target.dataset.cancel)
                      edit({
                        [inline]: product ? e.target.value : titleCase(e.target.value),
                        ...(product && inline === "title"
                          ? { product: e.target.value }
                          : {}),
                      });
                    type(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.target.dataset.cancel = "1";
                      e.target.blur();
                    }
                    if (e.key === "Enter" && !e.shiftKey) e.target.blur();
                  }}
                />
              )}
              {!readOnly && id && p.headshotUrl && p.showHeadshot !== false && (
                <div
                  className="nt-tools"
                  data-lit={hover === "portrait"}
                  onPointerEnter={() => highlight("portrait")}
                >
                  <button
                    aria-label="Flip"
                    onClick={() => change(id, { flip: !p.flip })}
                  >
                    <FlipHorizontal size={14} />
                  </button>
                  <input
                    aria-label="Size"
                    type="range"
                    min={product ? 100 : 40}
                    max="250"
                    value={Math.round((p.scale ?? 1) * 100)}
                    onChange={(e) =>
                      change(id, { scale: +e.target.value / 100 }, "scale")
                    }
                  />
                  {Math.round((p.scale ?? 1) * 100)}%
                  <button
                    aria-label="Reset"
                    onClick={() =>
                      change(id, { x: 0, y: 0, scale: 1, flip: false })
                    }
                  >
                    <RotateCcw size={14} />
                  </button>
                </div>
              )}
            </div>
          </div>
          {view === "Artwork" ? (
            <aside key="artwork" className="artwork">
              <fieldset disabled={readOnly}>
                {["title", "sub"].map((k) => (
                  <Writing
                    key={d.id + k}
                    loading={job === "title" || job === "sub" ? job === k : loading("headlines")}
                    part={k}
                    label={k === "title" ? "Headline" : "Subtitle"}
                    body={[k === "title" ? d.title : subtitle]}
                    values={[k === "title" ? d.title : subtitle]}
                    ideas={k === "title" ? d.ideas || ideas : []}
                    locked={readOnly || (k === "sub" && fixed)}
                    action={
                      <>
                        {!prior && (
                          <RetryButton
                            title={k === "title" ? "Retry headline" : d.type === "HUDDLE" ? "Retry subtitle" : "Use default subtitle"}
                            disabled={readOnly || (k === "sub" && d.type !== "HUDDLE" ? !d.manualSubtitle : !hasText)}
                            onClick={() => runEditorial(k)}
                          />
                        )}
                        {k === "title" && (
                          <button
                            type="button"
                            className="nt-generate"
                            ref={suggestionsPopup.trigger}
                            disabled={readOnly}
                            title={
                              choices.length
                                ? "View suggestions"
                                : hasText
                                  ? titleLabel + " with OpenAI"
                                  : awaitingSpeech ? "View transcription progress" : "Add a transcript"
                            }
                            aria-expanded={!!choices.length && showTitles}
                            onClick={() =>
                              choices.length
                                ? showChoices(!showTitles)
                                : runEditorial("headlines")
                            }
                          >
                            {job === "headlines" ? (
                              <LoaderCircle className="nt-spin" aria-label="Generating suggestions" />
                            ) : <Sparkles size={14} />}
                            {choices.length
                              ? "View suggestions"
                              : hasText
                                ? product
                                  ? "Find name"
                                  : "Generate"
                                : awaitingSpeech ? "Transcript" : "Add transcript"}
                          </button>
                        )}
                      </>
                    }
                    change={([value]) =>
                      edit(
                        {
                          [k]: value,
                          ...(product && k === "title"
                            ? { product: value }
                            : {}),
                        },
                        k,
                      )
                    }
                    hover={hover}
                    highlight={highlight}
                    normalize={product || (k === "sub" && fixed) ? undefined : titleCase}
                  >
                    {k === "title" && showTitles && !!choices.length && (
                      <div className="nt-choices" ref={suggestionsPopup.panel}>
                        {choices.map((choice) => (
                          <button
                            type="button"
                            key={choice.title}
                            aria-pressed={
                              choice.title === d.title &&
                              (d.type !== "HUDDLE" || choice.sub === d.sub)
                            }
                            onClick={() => pickTitle(choice)}
                          >
                            {choice.title}
                            {choice.sub && <small>{choice.sub}</small>}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => runEditorial("headlines")}
                          title="New paid OpenAI request"
                        >
                          Generate again
                        </button>
                      </div>
                    )}
                    {k === "sub" && fixed && !subtitle && (
                      <small>Check the company and show in Description.</small>
                    )}
                  </Writing>
                ))}
                {guests.map((g, i) => (
                  <Guest
                    key={g.id}
                    guest={g}
                    identity={identity}
                    photo={photos[g.id]}
                    product={product}
                    locked={readOnly}
                    advanced={advanced}
                    lit={
                      hover === "credits" ||
                      (hover === "portrait" && g.id === id)
                    }
                    enter={() => {
                      select(g.id);
                      highlight("portrait");
                    }}
                    leave={() => highlight("")}
                    update={(patch) => change(g.id, patch)}
                    correct={(patch) => person(i, patch)}
                    replace={(file) =>
                      image(file)
                        .then((data) => browse(g.id, data))
                        .catch(error)
                    }
                    browse={() => browse(g.id).catch(error)}
                    frame={() => {
                      select(g.id);
                      tab("Transcript");
                    }}
                    front={() =>
                      change(g.id, {
                        layer:
                          Math.min(
                            0,
                            ...Object.values(photos).map((a) => a.layer || 0),
                          ) - 1,
                      })
                    }
                  />
                ))}
                {localClient && !product && identity.people.length < 4 && (
                  <div className="nt-add">
                    {extraGuest ? (
                      <>
                        <div className="bar">
                          <b>Guest</b>
                          <span className="grow" />
                          <button onClick={() => showGuest(false)}>
                            Cancel
                          </button>
                        </div>
                        <input
                          autoFocus
                          aria-label="New guest name"
                          placeholder="Guest name"
                          value={firstName}
                          onChange={(e) => setName(e.target.value)}
                        />
                        <input
                          aria-label="New job title"
                          placeholder="Job title"
                          value={role}
                          onChange={(e) => setRole(e.target.value)}
                        />
                        {identity.companies.length > 1 && (
                          <select
                            value={companyId || identity.companies[0].id}
                            onChange={(e) => setCompany(e.target.value)}
                          >
                            {identity.companies.map((c) => (
                              <option value={c.id} key={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          className="nt-border"
                          disabled={!firstName.trim()}
                          onClick={addGuest}
                        >
                          Add guest
                        </button>
                      </>
                    ) : (
                      <button onClick={() => showGuest(true)}>
                        + Add guest
                      </button>
                    )}
                  </div>
                )}
                {library && (
                  <div className="nt-library">
                    <b>Confirm person</b>
                    {library.people.map((a) => (
                      <div key={a.id}>
                        <button
                          onClick={() =>
                            accept(
                              library.key,
                              a.id,
                              library.current?.id,
                              library.original,
                              library.frame,
                            ).catch(error)
                          }
                        >
                          {a.names.join(" / ")} · {a.companies.join(", ")}
                        </button>
                        {library.current?.id === a.id &&
                          a.assets.map((b) => (
                            <button
                              key={b.id}
                              onClick={() =>
                                accept(
                                  library.key,
                                  a.id,
                                  a.id,
                                  null,
                                  null,
                                  b.id,
                                ).catch(error)
                              }
                            >
                              {b.preview && (
                                <img alt="Portrait preview" src={b.preview} />
                              )}
                              {b.created.slice(0, 10)} · {b.id.slice(0, 6)}
                            </button>
                          ))}
                      </div>
                    ))}
                    <button
                      onClick={() =>
                        accept(
                          library.key,
                          crypto.randomUUID(),
                          library.current?.id,
                          library.original,
                          library.frame,
                        ).catch(error)
                      }
                    >
                      New person
                    </button>
                    <button onClick={() => showLibrary(null)}>Cancel</button>
                  </div>
                )}
                {pending.map((a) => (
                  <button
                    key={a.key}
                    disabled={a.source !== d.source}
                    onClick={() =>
                      accept(
                        a.guest,
                        a.person,
                        a.expected,
                        a.original,
                        a.frame,
                      ).catch(error)
                    }
                  >
                    {a.source === d.source
                      ? "Retry portrait sync"
                      : "Pending on previous version"}{" "}
                    &middot;{" "}
                    {identity.people.find((g) => g.id === a.guest)?.name}
                  </button>
                ))}
              </fieldset>
            </aside>
          ) : (
            <aside key="description" className="nt-description">
              <Writing
                loading={loading("description")}
                part="body"
                label="Intro"
                body={d.body}
                values={introValues}
                change={(body) => edit({ body }, "body")}
                locked={readOnly}
                action={!prior && (
                  <RetryButton
                    title="Retry intro"
                    disabled={readOnly || !hasText}
                    onClick={() => runEditorial("description")}
                  />
                )}
                fields={advanced && {
                  identity, edit, person, event: d.event,
                  product: product ? d.product || "" : null,
                }}
              >
                {upstream && JSON.stringify(upstream) !== JSON.stringify(d.upstream) && (
                  <button
                    disabled={readOnly}
                    onClick={() => edit({ identity: upstream, upstream })}
                  >
                    Apply updated client details
                  </button>
                )}
              </Writing>
              <div className="bar">
                <b>Highlights</b>
                {(job === "highlights" || (generating && fields.includes("description"))) &&
                  <LoaderCircle className="nt-spin" aria-label="Generating highlights" size={14} />}
                <span className="grow" />
                {!prior && <RetryButton title="Retry highlights" disabled={readOnly || !hasText}
                  onClick={() => runEditorial("highlights")} />}
                <CopyButton title="Copy highlights" text={highlightText} disabled={generating} />
              </div>
              <div className="nt-highlights">
                {d.highlights.map((row, i) => (
                  <Highlight key={i} index={i} row={row} values={highlightValues[i]} locked={readOnly}
                    change={patch => edit({ highlights: d.highlights.map((item, j) =>
                      i === j ? { ...item, ...patch } : item) }, "highlight-" + i)}
                    remove={() => edit({ highlights: d.highlights.filter((_, j) => j !== i) })} />
                ))}
                {!readOnly && <button className="nt-add-highlight" onClick={() =>
                  edit({ highlights: [...d.highlights, { emoji: "\u{1F4A1}", body: [""] }] })}>
                  <Plus size={14} /> Add highlight
                </button>}
              </div>
              <div className="bar">
                <b>Chapters</b>
                {loading("chapters") && <LoaderCircle className="nt-spin" aria-label="Generating chapters" size={14} />}
                <span className="grow" />
                {!prior && (
                  <RetryButton
                    title="Retry chapters"
                    disabled={readOnly || !d.segments.length}
                    onClick={() => runEditorial("chapters")}
                  />
                )}
                {!readOnly && (d.chapters.length > 0 || d.review) && (
                  <Icon
                    title={timings ? "Close timings" : d.review ? "Review timestamps" : "Edit timings"}
                    aria-pressed={timings}
                    onClick={() => review(!timings)}
                  >
                    {timings ? <Check /> : <Clock3 />}
                  </Icon>
                )}
                <CopyButton
                  text={copyChapters}
                  title="Copy chapters"
                  disabled={generating || d.review || pendingChapters}
                />
              </div>
              {timings && before && (
                <video key={before} src={before} controls autoPlay />
              )}
              {d.chapters.map((c, i) => {
                const matches = c.unresolved && c.passage
                  ? d.segments.filter((s) => s.text === c.passage)
                  : [];
                return (
                  <div key={i} className="nt-chapter-item">
                    <div className="nt-chapter">
                      <button
                        title="Go to timestamp"
                        disabled={!url}
                        onClick={() => seek(c.time)}
                      >
                        {clock(c.time)}
                      </button>
                      {timings && (
                        <label className="nt-time-fields">
                          <input type="number" aria-label="Chapter minutes" min={0}
                            disabled={readOnly} value={Math.floor(c.time / 60)}
                            onFocus={e => e.target.select()}
                            onChange={e => chapter(i, chapterTime(d.segments,
                              Math.max(0, Math.floor(+e.target.value)) * 60 + Math.floor(c.time % 60)))}/>
                          :
                          <input type="number" aria-label="Chapter seconds" min={0} max={59}
                            disabled={readOnly} value={Math.floor(c.time % 60)}
                            onFocus={e => e.target.select()}
                            onChange={e => chapter(i, chapterTime(d.segments,
                              Math.floor(c.time / 60) * 60 + Math.min(59, Math.max(0, Math.floor(+e.target.value)))))}/>
                        </label>
                      )}
                      <textarea
                        rows={1}
                        aria-label="Chapter label"
                        placeholder="Chapter title"
                        disabled={readOnly}
                        value={c.label}
                        onChange={(e) => chapter(i, { label: e.target.value.replace(/\n/g, " ") })}
                      />
                      {timings && (
                        <Icon
                          title="Remove chapter"
                          disabled={readOnly}
                          onClick={() => edit({
                            chapters: d.chapters.filter((_, j) => i !== j),
                          })}
                        >
                          <Trash2 />
                        </Icon>
                      )}
                    </div>
                    {errors[i] && <small>{errors[i]}</small>}
                    {timings && d.review && c.unresolved && (
                      <div className="nt-chapter-actions">
                        <button
                          disabled={readOnly}
                          onClick={() => chapter(i, { unresolved: false })}
                        >
                          Keep time
                        </button>
                        <button
                          onClick={() => call("open", { compare: true })
                            .then(async (res) => res.before
                              ? compare((await playbackSrc(res.before)) + "#t=" + c.priorTime)
                              : status("Previous clean video unavailable"))
                            .catch(error)}
                        >
                          Play previous
                        </button>
                        {matches.length === 1 ? (
                          <>
                            <button onClick={() => seek(matches[0].time)}>
                              Preview {clock(matches[0].time)}
                            </button>
                            <button
                              disabled={readOnly}
                              onClick={() => chapter(i, {
                                time: matches[0].time, unresolved: false,
                              })}
                            >
                              Accept
                            </button>
                          </>
                        ) : <small>Check passage</small>}
                      </div>
                    )}
                  </div>
                );
              })}
              {!readOnly && (
                <div className="nt-chapter-actions">
                  <button onClick={() => {
                    review(true);
                    const last = d.chapters.at(-1);
                    const time = last ? Math.floor(last.time) + 1 : 0;
                    edit({ chapters: [...d.chapters, { ...chapterTime(d.segments, time), label: "" }] });
                  }}>
                    <Plus /> Add chapter
                  </button>
                  {timings && d.review && (
                    <button
                      disabled={pendingChapters}
                      onClick={() => {
                        edit({ review: false });
                        review(false);
                        compare(null);
                      }}
                    >
                      Confirm reviewed timings
                    </button>
                  )}
                </div>
              )}
            </aside>
          )}
        </div>
      ) : (
        <div className="nt-grid" ref={fitSidebar}>
          <div className="nt-preview">
            {player}
            {product && <div className="nt-note">
              <span className="grow" />
              <button
                className="nt-border"
                disabled={readOnly || !id || !url}
                onClick={capture}
              >
                <Camera />
                Use frame
              </button>
            </div>}
            {product && (
              <ProductFrames
                key={url}
                url={url}
                locked={readOnly}
                selected={photos.product?.frame}
                load={() => devTransport || prior
                  ? sampleVideo(url)
                  : call("frames").then(result => result.frames)}
                choose={(image, timestamp) => browse("product", image, timestamp)
                  .then(() => tab("Artwork")).catch(error)}
              />
            )}
            {d.review && (
              <div className="nt-note">
                <span className="grow" />
                <button
                  onClick={() => {
                    tab("Description");
                    review(true);
                  }}
                >
                  Review timestamps <ArrowRight />
                </button>
              </div>
            )}
          </div>
          <Transcript
            key={d.id}
            draft={d}
            locked={readOnly}
            transcribing={awaitingSpeech}
            error={!prior && speechError}
            retry={canTranscribe && !prior ? retryTranscript : undefined}
            edit={edit}
            seek={seek}
            clock={clock}
          />
        </div>
      )}
    </section>
  );
}
