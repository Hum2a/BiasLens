import { useEffect, useRef, useState } from "react";
import { formatClock } from "./lib";
import { Waiting, useJson } from "./storyHistory";

interface Line {
  storyId: string;
  sourceName: string;
  headline: string;
  url: string;
}
interface Voice {
  storyId: string;
  sourceName: string;
  quote: string;
}
interface Consensus {
  agreed: { statement: string; outlets: Voice[] }[];
  disputed: ({ kind: "figure"; about: string; latest: number; values: { value: number; qualifier: string | null; outlets: Voice[] }[] } | { kind: "claim"; statement: string; saysSo: Voice[]; saysNot: (Voice & { deniedBy: string | null })[] })[];
  note: string;
}
export interface Evidence {
  clusterId: string;
  headline: Line | null;
  grouping: { rule: string; confidence: number; note: string; keptApart?: (Line & { clusterId: string; rule: keyof typeof APART; ours: string[]; theirs: string[] })[]; items: (Line & { match: number; closest: Line | null; sharedNames: string[]; sharedWords: string[] })[] };
  scores: { rule: string; computedAt: string; items: { name: string; score: number; confidence: number; signals: { type: string; term: string | null; value: number | null; evidence: string | null }[] }[] } | null;
  variety?: { score: number | null; level: keyof typeof VARIETY; outlets: number; separateOrigins: number; parts: { wording: number }; different: (Line & { onlyHere: string[] })[]; settled: { statement: string; source: string; url: string } | null; note: string };
  headlineSupport?: { status: string; issues: { element: string; start: number; end: number; summarySays: string }[]; note: string };
  consensus?: Consensus;
  flags: { label: string; reason?: string; summary?: string }[];
  history: { at: string; by: "person" | "rule" | "model"; what: string; reason: string | null; state: string }[];
}

const APART = { storm_name: "a different storm", age: "someone of a different age", date: "a different date", name_swap: "a different name" } as const;
const VARIETY = { one_outlet: "one outlet", same_account: "mostly one account repeated", some_variety: "some variety", varied: "varied" } as const;
const WHO = { person: "A person", rule: "An automatic rule", model: "An AI model" } as const;
const COUNTED: Record<string, string> = { deaths: "people killed", injured: "people injured", missing: "people missing", arrests: "people arrested", rescued: "people rescued", evacuated: "people evacuated" };
const names = (list: Voice[]) => [...new Set(list.map((v) => v.sourceName))].join(", ");
const words = (s: string) => s.replace(/_/g, " ");

/** "absurdity 40", or "loaded word: slams". */
export const signalText = (s: { type: string; term: string | null; value: number | null }) =>
  s.term ? `${words(s.type)}: ${s.term}` : s.value === null ? words(s.type) : `${words(s.type)} ${Math.round(s.value * 100) / 100}`;

const Out = ({ to }: { to: Line }) => (
  <a href={to.url} target="_blank" rel="noopener noreferrer">
    {to.headline}
  </a>
);

/** The headline with the parts that go too far marked. */
const marked = (text: string, parts: { start: number; end: number }[]) =>
  parts.map((p, i) => (
    <span key={p.start}>
      {text.slice(i ? parts[i - 1]!.end : 0, p.start)}
      <mark>{text.slice(p.start, p.end)}</mark>
      {i === parts.length - 1 && text.slice(p.end)}
    </span>
  ));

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

      {data.headline && !!data.headlineSupport?.issues.length && (
        <>
          <h3>Headline says more than the summary</h3>
          <p>
            {data.headline.sourceName}: {marked(data.headline.headline, data.headlineSupport.issues)}
          </p>
          <ul className="evidence__list">
            {data.headlineSupport.issues.map((i) => (
              <li key={i.start}>
                The headline says “{i.element}”. The outlet’s summary says: “{i.summarySays}”
              </li>
            ))}
          </ul>
          <p className="panel__meta">{data.headlineSupport.note}</p>
        </>
      )}

      {!!data.consensus?.disputed.length && (
        <>
          <h3>Where outlets differ</h3>
          <ul className="evidence__list">
            {data.consensus.disputed.map((d, i) =>
              d.kind === "figure" ? (
                <li key={i}>
                  <strong>Number of {COUNTED[d.about] ?? d.about}:</strong>
                  {d.values.map((v) => (
                    <p key={v.value} className="panel__meta">
                      {v.qualifier} {v.value.toLocaleString("en-GB")}, says {names(v.outlets)}
                      {v.value === d.latest && " (most recent report)"}.
                    </p>
                  ))}
                </li>
              ) : (
                <li key={i}>
                  <strong>{d.statement}</strong>
                  <p className="panel__meta">Reported by {names(d.saysSo)}.</p>
                  {d.saysNot.map((v) => (
                    <p key={v.storyId} className="panel__meta">
                      {v.deniedBy ? `Denied by ${v.deniedBy}, reports ${v.sourceName}.` : `${v.sourceName} says this is not so.`}
                    </p>
                  ))}
                </li>
              ),
            )}
          </ul>
        </>
      )}

      {!!data.consensus?.agreed.length && (
        <>
          <h3>What outlets agree on</h3>
          <ul className="evidence__list">
            {data.consensus.agreed.map((a) => (
              <li key={a.statement}>
                {a.statement}
                <p className="panel__meta">{names(a.outlets)}.</p>
              </li>
            ))}
          </ul>
        </>
      )}
      {!!(data.consensus?.agreed.length || data.consensus?.disputed.length) && <p className="panel__meta">{data.consensus!.note}</p>}

      {data.variety && data.variety.score !== null && (
        <>
          <h3>How varied the coverage is</h3>
          <p>
            {data.variety.score} out of 100: {VARIETY[data.variety.level]}. {data.variety.outlets} outlets,{" "}
            {data.variety.separateOrigins === 1 ? "all sharing one owner, agency or text" : data.variety.separateOrigins === data.variety.outlets ? "with no shared owner, agency or text found" : `from ${data.variety.separateOrigins} separate owners or agencies`}. Their headlines
            differ in about {Math.round(data.variety.parts.wording * 100)}% of the main words.
          </p>
          {data.variety.different.length > 0 && (
            <ul className="evidence__list">
              {data.variety.different.map((d) => (
                <li key={d.storyId}>
                  <strong>{d.sourceName}:</strong> <Out to={d} />
                  <p className="panel__meta">Only this headline mentions: {d.onlyHere.join(", ")}.</p>
                </li>
              ))}
            </ul>
          )}
          <p className="panel__meta">{data.variety.note}</p>
        </>
      )}

      {data.variety?.settled && (
        <>
          <h3>What the evidence says</h3>
          <p>
            {data.variety.settled.statement} Source:{" "}
            <a href={data.variety.settled.url} target="_blank" rel="noopener noreferrer">
              {data.variety.settled.source}
            </a>
            . Lean scores describe how outlets write about this, not how strong the evidence is on each side.
          </p>
        </>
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
