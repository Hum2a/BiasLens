import { useEffect, useRef, useState } from "react";
import { formatClock } from "./lib";
import { Waiting, useJson } from "./storyHistory";

interface Line {
  storyId: string;
  sourceName: string;
  headline: string;
  url: string;
}
export interface Evidence {
  clusterId: string;
  headline: Line | null;
  grouping: { rule: string; confidence: number; note: string; keptApart?: (Line & { clusterId: string; rule: keyof typeof APART; ours: string[]; theirs: string[] })[]; items: (Line & { match: number; closest: Line | null; sharedNames: string[]; sharedWords: string[] })[] };
  scores: { rule: string; computedAt: string; items: { name: string; score: number; confidence: number; signals: { type: string; term: string | null; value: number | null; evidence: string | null }[] }[] } | null;
  flags: { label: string; reason?: string; summary?: string }[];
  history: { at: string; by: "person" | "rule" | "model"; what: string; reason: string | null; state: string }[];
}

const APART = { storm_name: "a different storm", age: "someone of a different age", date: "a different date", name_swap: "a different name" } as const;
const WHO = { person: "A person", rule: "An automatic rule", model: "An AI model" } as const;
const words = (s: string) => s.replace(/_/g, " ");

/** "absurdity 40", or "loaded word: slams". */
export const signalText = (s: { type: string; term: string | null; value: number | null }) =>
  s.term ? `${words(s.type)}: ${s.term}` : s.value === null ? words(s.type) : `${words(s.type)} ${Math.round(s.value * 100) / 100}`;

const Out = ({ to }: { to: Line }) => (
  <a href={to.url} target="_blank" rel="noopener noreferrer">
    {to.headline}
  </a>
);

export function EvidenceBody({ data }: { data: Evidence }) {
  const several = data.grouping.items.length > 1;
  return (
    <>
      <h3>Why these headlines are together</h3>
      {several ? (
        <>
          <ul className="evidence__list">
            {data.grouping.items.map((g) => (
              <li key={g.storyId}>
                <strong>{g.sourceName}:</strong> <Out to={g} />
                {g.closest && (
                  <p className="panel__meta">
                    {g.match}% match with {g.closest.sourceName}, "<Out to={g.closest} />".
                    {g.sharedNames.length > 0 && ` Same names: ${g.sharedNames.join(", ")}.`}
                    {g.sharedWords.length > 0 && ` Same words: ${g.sharedWords.join(", ")}.`}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <p className="panel__meta">
            {data.grouping.note} Rule: {data.grouping.rule}.
          </p>
        </>
      ) : (
        <p>Only one report so far, so nothing was grouped.</p>
      )}

      {!!data.grouping.keptApart?.length && (
        <>
          <h3>Similar stories kept separate</h3>
          <ul className="evidence__list">
            {data.grouping.keptApart.map((k) => (
              <li key={k.clusterId}>
                <strong>{k.sourceName}:</strong> <Out to={k} />
                <p className="panel__meta">
                  Worded alike, but about {APART[k.rule]}: {k.ours.join(", ")} here, {k.theirs.join(", ")} there.
                </p>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>What the scores rest on</h3>
      {data.scores ? (
        <>
          <ul className="evidence__list">
            {data.scores.items.map((s) => (
              <li key={s.name}>
                <strong>
                  {s.name} {s.name === "Lean estimate" && s.score > 0 ? "+" : ""}
                  {s.score}
                </strong>{" "}
                ({Math.round(s.confidence * 100)}% sure)
                <p className="panel__meta">{s.signals.length ? s.signals.map(signalText).join(" · ") : "No signals found in the text."}</p>
              </li>
            ))}
          </ul>
          <p className="panel__meta">
            Rule: {data.scores.rule}. Worked out {formatClock(data.scores.computedAt)}. No AI model wrote these scores.
          </p>
        </>
      ) : (
        <p>This story has not been scored yet.</p>
      )}

      <h3>Changes made after the automatic result</h3>
      {data.history.length ? (
        <ul className="evidence__list">
          {data.history.map((h, i) => (
            <li key={i}>
              <strong>{WHO[h.by]}:</strong> {h.what} <span className="tag">{h.state}</span>
              <p className="panel__meta">
                {formatClock(h.at)}
                {h.reason && ` · ${words(h.reason)}`}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p>None. What you see is the automatic result, and no person has checked it.</p>
      )}
    </>
  );
}

function Drawer({ clusterId, onClose }: { clusterId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { data, error, retry } = useJson<Evidence>(`/api/v1/clusters/${encodeURIComponent(clusterId)}/evidence`);
  // The browser's own dialog closes on Escape, keeps Tab inside and gives focus back to the button.
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog
      ref={dialog}
      className="dialog evidence"
      aria-labelledby={`evidence-${clusterId}`}
      onClose={onClose}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.target === dialog.current && dialog.current?.close()}
    >
      <div className="evidence__inner">
        <div className="panel__head">
          <h2 id={`evidence-${clusterId}`}>How this was decided</h2>
          <button type="button" className="btn btn--ghost" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        {data?.headline && <p>{data.headline.headline}</p>}
        {data ? <EvidenceBody data={data} /> : <Waiting what="The evidence" error={error} retry={retry} />}
      </div>
    </dialog>
  );
}

export function EvidenceButton({ clusterId, className = "btn btn--ghost" }: { clusterId: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        How this was decided
      </button>
      {open && <Drawer clusterId={clusterId} onClose={() => setOpen(false)} />}
    </>
  );
}
