import { Component, createRef, type ReactNode } from "react";

export type PublishTransition = {
  duration: number;
  frames: (x: number, y: number) => Keyframe[];
};

// Animate the independent translate property so the row's existing transform stays intact.
export const fold: PublishTransition = {
  duration: 740,
  frames: (x, y) => {
    const origin = x + "px " + y + "px";
    const strip = "inset(44% 14% round 5px)";
    return [
      { translate: origin, clipPath: "inset(0% 0% round 5px)", easing: "cubic-bezier(.65,0,.3,1)" },
      { translate: origin, clipPath: strip, offset: .31, easing: "cubic-bezier(.55,0,.17,1)" },
      { translate: "0 0", clipPath: strip, offset: .65, easing: "cubic-bezier(.15,.7,.2,1)" },
      { translate: "0 0", clipPath: "inset(0% 0% round 0px)" },
    ];
  },
};

type Props = { transition?: PublishTransition; className: string; enabled: boolean; published: Set<string>; children: ReactNode };
type Snapshot = { positions: Map<HTMLElement, DOMRect>; arrivals: HTMLElement[] };

const accent = "#323232";
const visible = (rect: DOMRect, viewport: DOMRect) => rect.bottom > viewport.top && rect.top < viewport.bottom;

// Capture the old layout before React moves keyed rows. Measuring only on a
// transition avoids layout reads on progress ticks, sorting and initial scans.
export class PublishMotion extends Component<Props, unknown, Snapshot | null> {
  private root = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
    const root = this.root.current;
    const { enabled, published } = this.props;
    if (!root || !enabled || !previous.enabled || published === previous.published) return null;
    const added = new Set([...published].filter(path => !previous.published.has(path)));
    if (!added.size || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
    const arrivals = [...root.querySelectorAll<HTMLElement>("[data-publish-path]")]
      .filter(row => added.has(row.dataset.publishPath!) && !row.matches(".cached-client-row, [data-loading=true]"));
    if (!arrivals.length || !root.offsetHeight) return null;
    const positions = new Map<HTMLElement, DOMRect>();
    const items = root.classList.contains("wb") ? arrivals : root.querySelectorAll<HTMLElement>(
      ":scope > .client-row, :scope > .client-group, :scope > .client-details:not([hidden]), :scope > .client-section-heading, .group-videos:not([hidden]) > :is(.client-row, .client-details:not([hidden]))");
    for (const item of items) positions.set(item, item.getBoundingClientRect());
    return { positions, arrivals };
  }

  componentDidUpdate(_previous: Props, _state: unknown, snapshot?: Snapshot | null) {
    const root = this.root.current;
    if (!root || !snapshot) return;
    const { positions, arrivals } = snapshot;
    const transition = this.props.transition ?? fold;
    const { duration } = transition;
    const timing = { duration: duration * .74, delay: duration * .12, fill: "backwards" as const, easing: "cubic-bezier(.42,0,.18,1)" };
    if (root.classList.contains("wb")) {
      for (const row of arrivals) {
        const from = positions.get(row)!;
        if (!visible(from, root.getBoundingClientRect())) continue;
        const entry = [...root.querySelectorAll<HTMLElement>(".wb-archive .wb-entry")]
          .find(item => item.dataset.publishPath === row.dataset.publishPath);
        const target = entry && visible(entry.getBoundingClientRect(), entry.parentElement!.getBoundingClientRect())
          ? entry : root.querySelector<HTMLElement>(".wb-disclosure");
        if (!target) continue;
        const to = target.getBoundingClientRect();
        // The Board columns scroll independently. Move a temporary copy above
        // their clipping boundaries, then reveal the entry or collapsed count.
        const ghost = row.cloneNode(true) as HTMLElement;
        ghost.inert = true;
        ghost.removeAttribute("data-publish-path");
        Object.assign(ghost.style, { position: "fixed", top: to.top + "px", left: to.left + "px",
          width: from.width + "px", height: from.height + "px", background: accent, zIndex: "5", pointerEvents: "none" });
        root.append(ghost);
        const flight = ghost.animate(transition.frames(from.left - to.left, from.top - to.top), duration);
        ghost.animate([{ opacity: 1 }, { opacity: 0 }], { delay: duration * .64, duration: duration * .36 });
        flight.onfinish = flight.oncancel = () => ghost.remove();
        if (target === entry) target.animate([{ opacity: 0 }, { opacity: 1 }], { delay: duration * .64, duration: duration * .36, fill: "backwards" });
        target.animate([{ backgroundColor: accent }, {}], { duration: 380, delay: duration * .78 });
      }
      return;
    }

    const moving = new Set<HTMLElement>();
    for (const row of arrivals) {
      const group = row.closest<HTMLElement>(".client-group");
      const item = group?.querySelector("[data-published=true]") ? group : row;
      moving.add(item);
      const details = row.nextElementSibling;
      if (details instanceof HTMLElement && details.matches(".client-details:not([hidden])")) moving.add(details);
    }
    // The divider belongs to the first company, which can change on publish.
    const headings = [...root.querySelectorAll<HTMLElement>(":scope > .client-section-heading")];
    for (const [item, rect] of positions) {
      if (item.isConnected || !item.matches(".client-section-heading")) continue;
      const replacement = headings.find(heading => !positions.has(heading)
        && heading.firstChild?.textContent === item.firstChild?.textContent);
      if (replacement) positions.set(replacement, rect);
    }
    for (const heading of headings) {
      if (!positions.has(heading)) heading.animate([{ opacity: 0 }, { opacity: 1 }], timing);
    }
    const viewport = root.parentElement!.getBoundingClientRect();
    // Read every destination before animating a parent group or its children.
    const shifts = new Map<HTMLElement, number>();
    for (const [item, from] of positions) {
      if (!item.isConnected) continue;
      const to = item.getBoundingClientRect();
      if (Math.max(from.bottom, to.bottom) < viewport.top || Math.min(from.top, to.top) > viewport.bottom) continue;
      shifts.set(item, from.top - to.top);
    }
    for (const [item, shift] of shifts) {
      const group = item.parentElement?.closest<HTMLElement>(".client-group");
      const dy = shift - (group ? shifts.get(group) ?? 0 : 0);
      if (moving.has(item)) {
        item.animate(transition.frames(0, dy), duration);
        if (!item.matches(".client-details")) {
          item.animate([{ backgroundColor: accent, zIndex: 3 }, { backgroundColor: accent, zIndex: 3 }],
            { duration });
          item.animate([{ backgroundColor: accent }, {}], { delay: duration, duration: 320 });
          item.querySelectorAll(".done .ps-rest, .pepper-client-label-name, .group-name strong").forEach(signal =>
            signal.animate([{ color: "#eee" }, {}], { duration: duration + 320 }));
        }
      } else if (dy) {
        item.animate([{ translate: "0 " + dy + "px" }, { translate: "0 0" }], timing);
      }
    }
  }

  render() {
    return <div ref={this.root} className={this.props.className}>{this.props.children}</div>;
  }
}
