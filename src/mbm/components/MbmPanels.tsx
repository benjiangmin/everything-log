"use client";

import { useEffect, useState } from "react";
import { DEFAULT_TZ, dayKeyOf, isDayKey } from "@/mbm/time";
import EntryPanel from "./EntryPanel";
import NowPanel from "./NowPanel";
import { MBM_OPEN, type MbmPanel } from "./open";
import { clean } from "@/mbm/paths";
import { dismissFailed, useFailed } from "./saving";

// Lives in the sidebar: slides in whichever Minute by Minute panel was asked for (see open.ts).
export default function MbmPanels() {
  return (
    <>
      <Panel />
      <Failed />
    </>
  );
}

// A save done in the background (the panel already closed) that didn't go through: said here.
function Failed() {
  const failed = useFailed();
  if (!failed.length) return null;
  return (
    <div className="fixed bottom-5 left-1/2 z-[80] flex w-[min(92vw,26rem)] -translate-x-1/2 flex-col gap-2">
      {failed.map((f) => (
        <div key={f.id} role="alert" className="flex items-start gap-3 rounded-card bg-ink px-4 py-3 text-sm text-paper shadow-xl">
          <p className="min-w-0 flex-1">
            <span className="font-semibold">Couldn&rsquo;t {f.label}.</span> {f.message}
          </p>
          <button type="button" onClick={() => dismissFailed(f.id)} aria-label="Dismiss" className="shrink-0 opacity-70 hover:opacity-100">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

function Panel() {
  const [panel, setPanel] = useState<MbmPanel | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => setPanel((e as CustomEvent<MbmPanel>).detail);
    window.addEventListener(MBM_OPEN, onOpen);
    return () => window.removeEventListener(MBM_OPEN, onOpen);
  }, []);

  if (!panel) return null;
  const close = () => {
    setPanel(null);
    window.dispatchEvent(new Event("mbm:panel-closed")); // (home's pinned signs: let go)
  };
  if (panel.kind === "now") return <NowPanel key={panel.name ?? ""} switching={Boolean(panel.switch)} initial={panel.name} onClose={close} />;
  // Adding: on the day you're looking at (?day=…), otherwise today.
  const viewing = new URLSearchParams(window.location.search).get("day");
  const dayKey = panel.dayKey ?? (clean(window.location.pathname) === "/day" && isDayKey(viewing) ? viewing : dayKeyOf(new Date(), DEFAULT_TZ));
  return (
    <EntryPanel
      key={`${panel.kind}-${dayKey}`}
      dayKey={dayKey}
      blockId={panel.kind === "edit" ? panel.blockId : undefined}
      side={panel.kind === "edit" ? panel.side : undefined}
      span={panel.kind === "add" && panel.from && panel.to ? { from: panel.from, to: panel.to } : undefined}
      onClose={close}
    />
  );
}
