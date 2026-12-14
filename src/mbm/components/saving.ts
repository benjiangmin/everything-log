"use client";

import { useSyncExternalStore } from "react";
import type { Day } from "@/mbm/data";

// Saving in the background: a panel closes as soon as you press Save, and what it changes shows a
// pulse (DayBar, home's card) until it's saved and the page has caught up. (The save itself waits
// for the page to be worked out again on the server, which takes a few seconds.) If it fails, a
// note says so (MbmPanels).
export type Saving = { id: number; label: string; kind: "now" | "span"; from?: number; to?: number };
type Failed = { id: number; label: string; message: string };
type Result = { ok: true } | { ok: false; message: string };

let saving: Saving[] = [];
let failed: Failed[] = [];
let n = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};

export function inBackground(what: Omit<Saving, "id">, work: () => Promise<Result>) {
  const id = ++n;
  saving = [...saving, { ...what, id }];
  emit();
  work()
    .catch((e: Error) => ({ ok: false as const, message: e?.message || "Check your connection." }))
    .then((res) => {
      saving = saving.filter((s) => s.id !== id);
      if (!res.ok) failed = [...failed.slice(-2), { id, label: what.label, message: res.message }];
      emit();
    });
}

// Something just started from the panel, still being saved (the panel's just closed).
export const savingNow = () => saving.some((s) => s.kind === "now");

export function dismissFailed(id: number) {
  failed = failed.filter((f) => f.id !== id);
  emit();
}

const NONE: never[] = [];
export const useSaving = () => useSyncExternalStore(subscribe, () => saving, () => NONE as Saving[]);
export const useFailed = () => useSyncExternalStore(subscribe, () => failed, () => NONE as Failed[]);

// The day the page has already loaded, so a panel opens with it straight away instead of asking the
// server for it again (that asks for the whole day to be worked out: seconds).
let shown: Day | null = null;
export function rememberDay(day: Day) {
  shown = day;
}
export const shownDay = (dayKey: string) => (shown && shown.dayKey === dayKey ? shown : null);
