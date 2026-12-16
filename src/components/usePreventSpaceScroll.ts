import { useEffect } from "react";

const typingTarget = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';
const activatingControl = 'button,[role="button"],a[href],summary,[role="menuitem"],[role="option"]';

/** Prevent the browser's page-scroll shortcut throughout Pepper. */
export function usePreventSpaceScroll() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.code !== "Space" && event.key !== " ") || event.defaultPrevented ||
          event.altKey || event.ctrlKey || event.metaKey || event.isComposing ||
          event.target instanceof Element &&
            (event.target.closest(typingTarget) || event.target.closest(activatingControl))) return;
      event.preventDefault();
    };
    // Bubble phase lets the focused media player's own handler process Space first.
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
}
