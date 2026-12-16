import { useEffect, useRef, type RefObject } from "react";

const typing = 'input:not([type="range"]),textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';
const control = 'button,[role="button"],a[href],summary,[role="menuitem"],[role="option"]';

/** Scope playback to the player with focus, including after pointer scrubbing. */
export function usePlayerSpace(root: RefObject<HTMLElement | null>, toggle?: () => void) {
  const action = useRef(toggle);
  action.current = toggle;
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const previous = node.getAttribute("tabindex");
    if (previous === null) node.tabIndex = -1;
    const focus = () => node.focus({ preventScroll: true });
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest(typing)) return;
      // Some timelines cancel the native pointer focus when starting a drag.
      if (event.target.closest(control) && !event.target.closest(".note-range-handle")) return;
      focus();
    };
    const click = (event: MouseEvent) => {
      if (!event.detail || !(event.target instanceof Element)) return;
      const button = event.target.closest('button,[role="button"]');
      if (!button || button.matches('[aria-haspopup],[aria-expanded]') || button.closest('[role="menu"]')) return;
      // A mouse-operated control may disappear after activation. Keep keyboard
      // Tab navigation and intentional focus changes (e.g. a text editor) intact.
      if (document.activeElement === button) focus();
    };
    const key = (event: KeyboardEvent) => {
      if ((event.code !== "Space" && event.key !== " ") || event.defaultPrevented ||
          event.altKey || event.ctrlKey || event.metaKey || event.isComposing ||
          !(event.target instanceof Element) || event.target.closest(typing) ||
          event.target.closest(control) || node.closest('[hidden],[inert]')) return;
      const media = node.querySelector<HTMLMediaElement>("video,audio");
      if (!media) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (action.current) action.current();
      else if (media.paused) void media.play().catch(() => {});
      else media.pause();
    };
    node.addEventListener("pointerdown", down, true);
    node.addEventListener("click", click, true);
    node.addEventListener("keydown", key, true);
    return () => {
      node.removeEventListener("pointerdown", down, true);
      node.removeEventListener("click", click, true);
      node.removeEventListener("keydown", key, true);
      if (previous === null) node.removeAttribute("tabindex");
    };
  }, [root]);
}
