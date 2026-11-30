"use client";

import { useEffect } from "react";
import { saveTheme } from "@/app/mbm/actions";
import { whenModeSet } from "@/components/ui/theme";
import { syncDisplay } from "@/mbm/mapLook";

// Settings → Display is saved to your account, so every browser shows the same: on each visit
// this browser picks up what you chose (on another one, maybe), and Day / Night flips are saved.
export default function DisplaySync({ signedIn }: { signedIn: boolean }) {
  useEffect(() => {
    if (!signedIn) return;
    syncDisplay();
    whenModeSet((app, mode) => {
      if (app === "mbm") void saveTheme(mode).catch(() => {});
    });
    return () => whenModeSet(() => {});
  }, [signedIn]);
  return null;
}
