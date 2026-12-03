"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createBrowserClient } from "@supabase/ssr";

// Keeps Minute by Minute up to date with the phone. Every 30 seconds while the page is on screen
// (and right away when you come back to it), it asks the database straight from your browser
// "has anything changed?" (117_change_stamp.sql: one tiny row), and only then fetches the page
// again. It used to rebuild the whole page every 30 seconds whether or not anything was new, and
// that was most of the website's server time (Dec 3: the free plan's 4 hours, used up).
// Waits while you're typing, so nothing you're in the middle of jumps.
// (Without the database's address, or before 117 is run: every 5 minutes, the old way.)
export default function LiveRefresh({ db, every = 30 }: { db?: { url: string; key: string } | null; every?: number }) {
  const router = useRouter();
  useEffect(() => {
    const client = db ? createBrowserClient(db.url, db.key) : null;
    let seen: string | null = null;
    let blind = !client; // (no change stamp to go by)
    let last = Date.now();
    let busy = false;
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (el.matches("input, textarea, select") || el.isContentEditable);
    };
    const check = async () => {
      if (busy || document.visibilityState !== "visible" || typing()) return;
      last = Date.now();
      if (blind) {
        router.refresh();
        return;
      }
      busy = true;
      try {
        const { data, error } = await client!.from("mbm_changes").select("at").maybeSingle();
        // (117 not run yet, or not signed in from this browser's point of view: no stamp to go by.)
        if (error || !data) {
          blind = true;
          return;
        }
        const at = (data as { at?: string } | null)?.at ?? "";
        if (seen !== null && at !== seen) router.refresh();
        seen = at;
      } catch {
        // offline: next time
      } finally {
        busy = false;
      }
    };
    void check();
    const tick = setInterval(() => Date.now() - last >= (blind ? Math.max(every, 300) : every) * 1000 && void check(), 5000);
    const back = () => Date.now() - last > 5000 && void check();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
    };
  }, [router, every, db]);
  return null;
}
