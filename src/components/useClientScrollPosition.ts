import { useLayoutEffect, useRef, type RefObject } from 'react';
import { animateClientScroll } from './clientScrollMotion';

export function useClientScrollPosition(tableScrollRef: RefObject<HTMLDivElement | null>, expandedName: string | undefined, typeFilter = "") {
  const expandedClientForScrollRef = useRef<string | undefined>(undefined);
  const lastFilter = useRef(typeFilter);
  useLayoutEffect(() => {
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
      // Keep the same row under the sticky header even near the end of
      // the list. Release spare space as the user scrolls back up.
      const offset = row.getBoundingClientRect().top - container.getBoundingClientRect().top - container.clientTop - headerHeight;
      const target = Math.max(0, container.scrollTop + offset);
      let reserved = Math.max(target, container.scrollTop);
      const trim = () => {
        reserved = Math.min(reserved, container.scrollTop);
        content.style.minHeight = `${Math.ceil(reserved + container.clientHeight)}px`;
      };
      content.style.minHeight = `${Math.ceil(reserved + container.clientHeight)}px`;
      const cancel = animateClientScroll(container, target, () => {
        trim();
        container.addEventListener("scroll", trim);
      });
      return () => {
        cancel();
        container.removeEventListener("scroll", trim);
      };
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
    const cancelScroll = animateClientScroll(container, container.scrollTop + rowOffset);
    return () => {
      cancelScroll();
      observer.disconnect();
    };
  }, [expandedName, tableScrollRef, typeFilter]);
}
