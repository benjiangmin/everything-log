import "server-only";
import { cookies } from "next/headers";
import { AUTH_COOKIE, fingerprint, sameText } from "./auth";
import { getLockEpoch } from "./lock-epoch";

// Every everything-log server action starts with this: no unlock cookie, no action.
//
// The site password is checked by the proxy for the everything-log's pages, but a server action
// can be called on any page that has it in its code, and the side menu (in the root layout, on
// every page) brought letters, the budget inbox, subscriptions and more onto Minute by Minute's
// pages too, where the proxy never asks for the password. Its action IDs are in the public JS.
// So each action checks for itself (Dec 19).
export async function requireUnlocked(): Promise<void> {
  const password = process.env.SITE_PASSWORD;
  if (!password) {
    if (process.env.NODE_ENV !== "production") return; // (developing on your computer)
    throw new Error("Locked.");
  }
  const cookie = (await cookies()).get(AUTH_COOKIE)?.value;
  if (!cookie || !sameText(cookie, await fingerprint(password, await getLockEpoch()))) throw new Error("Locked.");
}
