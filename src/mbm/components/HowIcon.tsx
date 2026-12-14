import type { ReactNode } from "react";

export type How = "walk" | "bike" | "bus" | "car";

// Small line icons for how a trip went (the map's pop-ups, the day bar's names).
export function HowIcon({ how, className = "size-5" }: { how: How; className?: string }) {
  const d: Record<How, ReactNode> = {
    walk: (
      <>
        <circle cx="13" cy="4" r="1.6" />
        <path d="M10 21l2.5-6 2.5 2v4M12.5 15l-1-5 3 1 2 2.5M11.5 10l-3 2.5v3" />
      </>
    ),
    bike: (
      <>
        <circle cx="5.5" cy="16.5" r="3.5" />
        <circle cx="18.5" cy="16.5" r="3.5" />
        <path d="M5.5 16.5l4-7h6l3 7M9.5 9.5l3 7h-7M14 6h3" />
      </>
    ),
    bus: (
      <>
        <rect x="5" y="3" width="14" height="15" rx="2.5" />
        <path d="M5 11h14M8 18v2.5M16 18v2.5M8.5 14.5h.01M15.5 14.5h.01" />
      </>
    ),
    car: (
      <>
        <path d="M4 16v-3.5L6.5 7h11l2.5 5.5V16z" />
        <path d="M4 12.5h16M7 16v2.5M17 16v2.5" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 24 24" aria-label={how} className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {d[how]}
    </svg>
  );
}
