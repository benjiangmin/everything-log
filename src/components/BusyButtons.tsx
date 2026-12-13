"use client";

import { useEffect } from "react";
import { isMbmHost } from "@/mbm/paths";

// Every button shows that it's working: the one you pressed turns into a spinner (in its own
// color; in Minute by Minute it fades and pulses instead, a light sweeping across it) while what
// it set off is still talking to the server, through to the page catching up.
// Done once, here, for the whole site, instead of in each of its few hundred buttons: it watches
// the requests that change things (the website's actions, saves to the database, the page
// refreshing after), and the button you last pressed.
//
// What counts: a request that isn't a plain read (a POST/PATCH/DELETE: actions, saves, database
// functions) or the page fetching its new state. Map tiles, building lookups and other reads
// don't. A request counts if it starts within a moment of the press, or while the button's
// already busy (an action, then the refresh after it).
const GRACE = 600; // ms after a press that a request still counts as the press's
const LONGEST = 30_000; // (never spins forever, if something never answers)

export default function BusyButtons() {
  useEffect(() => {
    let pressed: HTMLElement | null = null;
    let pressedAt = 0;
    let busySince = 0;
    let inFlight = 0;
    let settle: ReturnType<typeof setTimeout> | null = null;

    const start = () => {
      if (!pressed || !pressed.isConnected) return;
      if (!busySince) {
        busySince = Date.now();
        const mbm = isMbmHost(location.host) || location.pathname === "/mbm" || location.pathname.startsWith("/mbm/");
        if (mbm) {
          // (Positioned ones keep their place; others get a place for the pulse to sit in.)
          if (getComputedStyle(pressed).position === "static") pressed.classList.add("is-busy-static");
          pressed.classList.add("is-busy-pulse");
        } else {
          pressed.style.setProperty("--busy-color", getComputedStyle(pressed).color);
          pressed.classList.add("is-busy");
        }
        pressed.setAttribute("aria-busy", "true");
      }
    };
    const stop = () => {
      if (pressed) {
        pressed.classList.remove("is-busy", "is-busy-pulse", "is-busy-static");
        pressed.removeAttribute("aria-busy");
      }
      busySince = 0;
    };
    const press = (el: Element | null) => {
      const b = el?.closest("button, [role='button'], input[type='submit']") as HTMLElement | null;
      if (!b) return;
      if (pressed && pressed !== b) stop();
      pressed = b;
      pressedAt = Date.now();
    };
    const onClick = (e: MouseEvent) => press(e.target as Element);
    const onSubmit = (e: SubmitEvent) => press((e.submitter as Element | null) ?? (e.target as HTMLFormElement).querySelector("button[type='submit']"));
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);

    const counts = (input: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      return method !== "GET" || headers.has("rsc") || headers.has("next-action");
    };
    const realFetch = window.fetch;
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const ours = counts(input, init) && pressed && (busySince ? Date.now() - busySince < LONGEST : Date.now() - pressedAt < GRACE);
      if (!ours) return realFetch(input, init);
      inFlight++;
      if (settle) clearTimeout(settle);
      start();
      try {
        return await realFetch(input, init);
      } finally {
        inFlight--;
        // (A moment's grace before stopping: the refresh after an action starts just after.)
        if (inFlight === 0) settle = setTimeout(() => inFlight === 0 && stop(), 250);
      }
    };
    const cap = setInterval(() => busySince && Date.now() - busySince > LONGEST && stop(), 2000);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      window.fetch = realFetch;
      clearInterval(cap);
      stop();
    };
  }, []);
  return null;
}
