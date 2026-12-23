import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { PepperTooltips } from "./components/PepperTooltips";
import "./PepperSelect.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <PepperTooltips />
    <App />
  </React.StrictMode>,
);
