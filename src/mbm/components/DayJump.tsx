"use client";

import { useRouter } from "next/navigation";
import { DatePicker } from "./DateTime";
import { clean } from "@/mbm/paths";

// The Day page's "go to a day": the app's own calendar, from a little calendar button by the
// arrows. Any day up to today.
export default function DayJump({ dayKey, today }: { dayKey: string; today: string }) {
  const router = useRouter();
  return <DatePicker compact className="" value={dayKey} max={today} label="Go to a day" onChange={(v) => v && router.push(clean(v === today ? "/mbm/day" : `/mbm/day?day=${v}`))} />;
}
