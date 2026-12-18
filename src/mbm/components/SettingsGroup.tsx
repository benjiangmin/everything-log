import type { ReactNode } from "react";

// A part of a settings page: its heading on a dark brown band across the top (like What others
// see), then what's in it. (actions: buttons on the band's right, if any.)
export default function SettingsGroup({ icon, title, note, actions, children }: { icon?: ReactNode; title: string; note?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-card border border-line bg-paper">
      <div className="flex items-start gap-3 bg-accent px-6 py-5 text-accent-ink sm:px-7">
        {icon && <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-accent-ink/15">{icon}</span>}
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-xl font-semibold">{title}</h2>
          {note && <p className="mt-0.5 text-sm text-accent-ink/75">{note}</p>}
        </div>
        {actions}
      </div>
      <div className="px-6 pb-6 pt-1 sm:px-7 sm:pb-7">{children}</div>
    </section>
  );
}

// Its icons: 24-px strokes.
export const groupIcon = (d: ReactNode) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
