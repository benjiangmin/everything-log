"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

// Your Minute by Minute database, straight from the browser (signed in as you; row level security
// keeps it to your rows). For the heavy reads, like a day's dots, so they don't go through the
// website's server first (that was most of its server time). The address and key are public by
// design; the layout passes them in.
const Db = createContext<SupabaseClient | null>(null);

export function MbmDbProvider({ db, children }: { db: { url: string; key: string } | null; children: ReactNode }) {
  const url = db?.url;
  const key = db?.key;
  const client = useMemo(() => (url && key ? createBrowserClient(url, key) : null), [url, key]);
  return <Db.Provider value={client}>{children}</Db.Provider>;
}

export const useMbmDb = () => useContext(Db);
