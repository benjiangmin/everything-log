"use client";

import { useEffect, useState, type ReactNode } from "react";

// The Stats header: stays at the top as you scroll, and once you've scrolled down it folds to
// one line (the date, then Jump to and the arrows): the span above the date and the button
// beside it fade away. (A little slack each way, so it doesn't flicker at the edge.)
export default function ShrinkHeader({ top, controls, title, extra }: { top: ReactNode; controls: ReactNode; title: ReactNode; extra?: ReactNode }) {
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const on = () => setSmall((was) => (was ? window.scrollY > 24 : window.scrollY > 72));
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  const fold = `grid transition-[grid-template-rows,opacity] duration-300 ease-out ${small ? "pointer-events-none grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"}`;
  return (
    <div className={`sticky top-16 z-20 -mx-2 bg-paper/95 px-2 backdrop-blur transition-[padding] duration-300 ${small ? "py-2" : "pb-3 pt-3"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className={fold} aria-hidden={small}>
            <div className="min-h-0 overflow-hidden">
              <div className="pb-2">{top}</div>
            </div>
          </div>
          <div className={`transition-[padding] duration-300 [&_h1]:transition-[font-size] [&_h1]:duration-300 ${small ? "pt-1.5 [&_h1]:!text-xl sm:[&_h1]:!text-2xl" : ""}`}>
            {title}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end">
          {controls}
          {extra && (
            <div className={fold} aria-hidden={small}>
              {/* (Room around it inside the fold, so the button's shadow and its hover grow aren't cut off.) */}
              <div className="-mx-4 -mb-5 min-h-0 overflow-hidden px-4 pb-5">
                <div className="pt-2">{extra}</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
