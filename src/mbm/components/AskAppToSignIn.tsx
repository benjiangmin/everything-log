"use client";

import { useEffect } from "react";

// The phone app's map, found signed out: its sign-in here is the phone's (an hour at a time), and
// it had run out. Rather than "Sign in on the phone first" (on the phone), ask the app to sign this
// page in again (MapCard.swift reloads it), and show the map's loading look meanwhile.
export default function AskAppToSignIn() {
  useEffect(() => {
    (window as unknown as { webkit?: { messageHandlers?: { mbm?: { postMessage: (m: string) => void } } } }).webkit?.messageHandlers?.mbm?.postMessage("signin");
  }, []);
  return <div className="size-full animate-pulse bg-surface" aria-label="Signing in" />;
}
