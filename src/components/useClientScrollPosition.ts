import { useLayoutEffect, useRef, type RefObject } from 'react';
import { animateClientScroll } from './clientScrollMotion';

export function useClientScrollPosition(tableScrollRef: RefObject<HTMLDivElement | null>, expandedName: string | undefined, typeFilter = "", boardOpen = false) {
  const wasOnBoard = useRef(false);
  const expandedClientForScrollRef = useRef<string | undefined>(undefined);
  const lastFilter = useRef(typeFilter);
  useLayoutEffect(() => {
    const fromBoard = wasOnBoard.current;
    wasOnBoard.current = boardOpen;
    if (boardOpen) {
      expandedClientForScrollRef.current = expandedName;
      return;
    }
    const filterChanged = lastFilter.current !== typeFilter;
    lastFilter.current = typeFilter;
    const container = tableScrollRef.current;
    const content = container?.querySelector<HTMLElement>(".client-list");
    const previousName = expandedClientForScrollRef.current;
    expandedClientForScrollRef.current = expandedName;
    if (!container || !content) return;
    const headerHeight = content.querySelector<HTMLElement>('.table-head')?.offsetHeight ?? 0;
    if (filterChanged) {
      content.style.removeProperty("min-height");
      container.scrollTop = 0;
    }
    if (!expandedName) {
      if (!previousName) { content.style.removeProperty("min-height"); return; }
      const row = Array.from(container.querySelectorAll<HTMLElement>(".client-row"))
        .find((candidate) => candidate.dataset.clientName === previousName);
      if (!row) {
        content.style.removeProperty("min-height");
        return;
      }
      // Collapse in place. Keep just enough trailing space for the current
      // viewport, releasing it as the user scrolls toward the beginning.
      let reserved = container.scrollTop;
      const trim = () => {
        reserved = Math.min(reserved, container.scrollTop);
        content.style.minHeight = Math.ceil(reserved + container.clientHeight) + "px";
      };
      trim();
      container.addEventListener("scroll", trim);
      return () => container.removeEventListener("scroll", trim);
    }
    const row = Array.from(container?.querySelectorAll<HTMLElement>(".client-row") ?? [])
      .find((candidate) => candidate.dataset.clientName === expandedName);
    if (!row) return;
    const reserveScrollSpace = () => {
      // Leave enough content below this row to reach the top, including for
      // the last client and when a workspace tab becomes shorter.
      const rowTop = row.getBoundingClientRect().top - content.getBoundingClientRect().top;
      content.style.minHeight = `${Math.ceil(Math.max(rowTop, container.scrollTop) + container.clientHeight)}px`;
    };
    reserveScrollSpace();
    const observer = new ResizeObserver(reserveScrollSpace);
    observer.observe(container);
    const rowOffset = row.getBoundingClientRect().top - container.getBoundingClientRect().top - container.clientTop - headerHeight;
    // Board navigation reveals the destination in place, before the first paint.
    // Returning via the toggle should preserve an already open workspace's position.
    if (fromBoard && previousName !== expandedName) {
      container.scrollTop += rowOffset;
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        container.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 150, easing: "ease-out" });
      }
    }
    const cancelScroll = fromBoard ? undefined : animateClientScroll(container, container.scrollTop + rowOffset);
    return () => {
      cancelScroll?.();
      observer.disconnect();
    };
  }, [expandedName, tableScrollRef, typeFilter, boardOpen]);
}
