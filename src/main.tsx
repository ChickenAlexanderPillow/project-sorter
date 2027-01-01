import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { PepperTooltips } from "./components/PepperTooltips";
import "./PepperSelect.css";

if (navigator.userAgent.includes("Mac")) {
  document.documentElement.classList.add("is-macos");
}

// Scroll events don't bubble. Capture the actual moving pane, including
// keyboard and touch scrolling, without triggering React renders.
let moving: Element | null = null;
let idleTimer: number;
function clearScrollbar() {
  moving?.removeAttribute("data-scroll-active");
  moving = null;
}
function showScrollbar(event: Event) {
  if (!(event.target instanceof Element)) return;
  if (moving !== event.target) {
    clearScrollbar();
    moving = event.target;
    moving.setAttribute("data-scroll-active", "");
  }
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(clearScrollbar, 850);
}
document.addEventListener("scroll", showScrollbar, true);
import.meta.hot?.dispose(() => {
  document.removeEventListener("scroll", showScrollbar, true);
  clearTimeout(idleTimer);
  clearScrollbar();
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <PepperTooltips />
    <App />
  </React.StrictMode>,
);
