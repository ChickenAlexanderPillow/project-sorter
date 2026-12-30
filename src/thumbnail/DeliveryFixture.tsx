import { useState } from "react";
import { X } from "lucide-react";
import { ThumbnailEditor } from "./Editor";

// Optional local fixture, outside the selected production workspace.
const [fixture] = Object.values(import.meta.glob<{client: string; label: string}>(
  "../../output/delivery-preview.local.json", { eager: true, import: "default" },
));

export default function DeliveryFixture() {
  const [open, setOpen] = useState(!sessionStorage.getItem("delivery-fixture-closed"));
  if (!fixture) return null;
  if (!open) return (
    <button className="ghost" style={{ position: "fixed", bottom: 12, right: 18, zIndex: 101 }}
      onClick={() => { sessionStorage.removeItem("delivery-fixture-closed"); setOpen(true); }}>
      Test · {fixture.label}
    </button>
  );
  return (
    <section className="client-workspace" role="dialog" aria-label="Test delivery"
      style={{ position: "fixed", inset: "44px 12px 12px", zIndex: 500, background: "#222",
        border: "1px solid #444", borderRadius: 10, padding: 20, overflow: "auto" }}>
      <header style={{display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom: 12}}>
        <strong>{fixture.label} · Test delivery</strong>
        <button className="ghost" aria-label="Close test delivery"
          onClick={() => { sessionStorage.setItem("delivery-fixture-closed", "1"); setOpen(false); }}>
          <X size={16} />
        </button>
      </header>
      <ThumbnailEditor clientPath={fixture.client} advanced initialView="Description" />
    </section>
  );
}
