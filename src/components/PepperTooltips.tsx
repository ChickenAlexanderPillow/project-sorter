import { useEffect } from "react";

const selector = "[data-pepper-tooltip], [title]";

// One delegated tooltip covers portal content, disabled controls and elements
// created outside React (e.g. media controls). Only observe the active anchor.
export function PepperTooltips() {
  useEffect(() => {
    const tip = document.createElement("div");
    tip.className = "pepper-tooltip";
    tip.setAttribute("role", "tooltip");
    tip.setAttribute("popover", "manual");
    let anchor: Element | null = null;
    let title: string | null = null;
    let timer: number | undefined;
    let dismissed = false;
    let keyboard = false;

    function hide() {
      window.clearTimeout(timer);
      dismissed = true;
      if (!tip.isConnected) return;
      tip.remove();
      if (anchor) {
        const ids = anchor.getAttribute("aria-describedby")?.split(/\s+/).filter(id => id !== tip.id);
        if (ids?.length) anchor.setAttribute("aria-describedby", ids.join(" "));
        else anchor.removeAttribute("aria-describedby");
      }
    }

    function release() {
      observer.disconnect();
      hide();
      if (anchor && title !== null && anchor.getAttribute("title") === "") {
        anchor.setAttribute("title", title);
      }
      anchor = null;
      title = null;
    }

    function show() {
      if (!anchor?.isConnected) return release();
      if (dismissed) return;
      const text = anchor.getAttribute("data-pepper-tooltip") ?? title;
      if (!text?.trim()) return hide();
      tip.replaceChildren(...text.split(/\r?\n/).map(line => {
        const span = document.createElement("span");
        span.textContent = line;
        return span;
      }));
      if (!tip.isConnected) {
        tip.id = anchor.getAttribute("data-tooltip-id") || "pepper-tooltip";
        const host = anchor.closest("dialog[open]") ?? document.fullscreenElement ?? document.body;
        host.append(tip);
        // Use the top layer so transformed panels and modal dialogs cannot clip it.
        tip.showPopover?.();
        const prior = anchor.getAttribute("aria-describedby");
        anchor.setAttribute("aria-describedby", prior ? prior + " " + tip.id : tip.id);
      }
      const rect = anchor.getBoundingClientRect();
      const { width, height } = tip.getBoundingClientRect();
      const left = Math.max(8, Math.min(rect.left + (rect.width - width) / 2, innerWidth - width - 8));
      const below = rect.bottom + 7;
      const top = below + height <= innerHeight - 8 ? below : Math.max(8, rect.top - height - 7);
      tip.style.left = left + "px";
      tip.style.top = top + "px";
    }

    // Suppress the native title only while targeted. Keep dynamic changes
    // (e.g. playback time or a renamed file) when restoring the attribute.
    function captureTitle() {
      if (!anchor) return;
      observer.disconnect();
      title = anchor.getAttribute("title");
      if (title) anchor.setAttribute("title", "");
      observer.observe(anchor, { attributes: true, attributeFilter: ["title", "data-pepper-tooltip"] });
    }
    const observer = new MutationObserver(changes => {
      if (changes.some(change => change.attributeName === "title")) captureTitle();
      if (tip.isConnected) show();
    });

    function enter(event: Event) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const focus = event.type === "focusin";
      if (focus && !target.matches(":focus-visible")) return;
      const next = target.closest(selector);
      if (next === anchor) return;
      release();
      if (!next || (event instanceof PointerEvent && (event.pointerType === "touch" || event.buttons))) return;
      anchor = next;
      keyboard = focus;
      dismissed = false;
      captureTitle();
      timer = window.setTimeout(show, 500);
    }
    function leave(event: PointerEvent | FocusEvent) {
      if (!anchor || keyboard !== (event.type === "focusout")) return;
      if (event.relatedTarget instanceof Element && event.relatedTarget.closest(selector) === anchor) return;
      release();
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") hide();
    }
    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    document.addEventListener("pointerover", enter, options);
    document.addEventListener("pointerout", leave, options);
    document.addEventListener("focusin", enter, options);
    document.addEventListener("focusout", leave, options);
    document.addEventListener("pointerdown", hide, options);
    document.addEventListener("keydown", key, options);
    document.addEventListener("scroll", hide, options);
    document.addEventListener("close", release, options);
    window.addEventListener("resize", hide, options);
    window.addEventListener("blur", release, { signal: events.signal });
    return () => { events.abort(); release(); };
  }, []);
  return null;
}
