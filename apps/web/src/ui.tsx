/** Small shared controls, shown in every state at `/#gallery` (PRJ-6007). */
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

/** Explains the thing it wraps on hover, tap or keyboard focus. Escape hides it. */
export function Tip({ text, children }: { text: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span className="tip" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        className="tip__trigger"
        aria-describedby={id}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !open) return;
          e.stopPropagation();
          setOpen(false);
        }}
      >
        {children}
      </button>
      <span role="tooltip" id={id} className="tip__text" hidden={!open}>
        {text}
      </span>
    </span>
  );
}

export interface Tab {
  id: string;
  label: ReactNode;
}

/** Tabs with arrow, Home and End keys. The page shows the matching panel itself, with id `${panelId}`. */
export function Tabs({ label, tabs, active, onChange, panelId }: { label: string; tabs: Tab[]; active: string | undefined; onChange: (id: string) => void; panelId: string }) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const at = tabs.findIndex((t) => t.id === active);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const index = (next + tabs.length) % tabs.length;
    onChange(tabs[index].id);
    (list.current?.children[index] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label={label} ref={list} onKeyDown={onKeyDown}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" className="tab" aria-selected={t.id === active} aria-controls={t.id === active ? panelId : undefined} tabIndex={t.id === active ? 0 : -1} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}
