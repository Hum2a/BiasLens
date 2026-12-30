/** Below the side-by-side headlines: how coverage changed, what some outlets leave out, and related stories (PRJ-5950, PRJ-5949, PRJ-5953). */
import { useEffect, useId, useState } from "react";
import { formatClock } from "./lib";

export interface CoverageEvent {
  at: string;
  kind: "report" | "headline_edit" | "correction" | "retraction";
  storyId: string;
  sourceId: string;
  sourceName: string;
  url: string;
  headline: string;
  was: string | null;
  reasons: string[];
  firstFromOutlet: boolean;
  wording: number | null;
}

export interface CoverageState {
  reports: number;
  outlets: number;
  /** Null until something is scored. */
  wording: { low: number; middle: number; high: number } | null;
}

/** What readers could see at a point in time. */
export function coverageAt(events: CoverageEvent[], at: string): CoverageState {
  const reports = events.filter((e) => e.kind === "report" && e.at <= at);
  const scores = reports.map((r) => r.wording).filter((n): n is number => n !== null).sort((a, b) => a - b);
  const mid = scores.length >> 1;
  return {
    reports: reports.length,
    outlets: new Set(reports.map((r) => r.sourceId)).size,
    wording: scores.length ? { low: scores[0], middle: Math.round(scores.length % 2 ? scores[mid] : (scores[mid - 1] + scores[mid]) / 2), high: scores[scores.length - 1] } : null,
  };
}

export const utcLabel = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function describeState(s: CoverageState): string {
  const base = `${plural(s.reports, "report")} from ${plural(s.outlets, "outlet")}.`;
  if (!s.wording) return base;
  return s.wording.low === s.wording.high ? `${base} Headline wording ${signed(s.wording.middle)}.` : `${base} Headline wording from ${signed(s.wording.low)} to ${signed(s.wording.high)}, middle ${signed(s.wording.middle)}.`;
}

function When({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={utcLabel(iso)}>
      {formatClock(iso)}
    </time>
  );
}

function useJson<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setData(null);
    setFailed(false);
    fetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => !cancelled && setData(j))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [url, tries]);
  return { data, failed, retry: () => setTries((n) => n + 1) };
}

function Waiting({ what, failed, retry }: { what: string; failed: boolean; retry: () => void }) {
  if (failed) {
    return (
      <p role="alert">
        {what} did not load.{" "}
        <button type="button" className="link-btn" onClick={retry}>
          Try again
        </button>
      </p>
    );
  }
  return (
    <div className="skeleton-lines" role="status" aria-label={`Loading ${what.toLowerCase()}`}>
      <div className="skeleton skeleton--line" />
      <div className="skeleton skeleton--line" />
      <div className="skeleton skeleton--line skeleton--short" />
    </div>
  );
}

const KIND = { report: "First report", headline_edit: "Headline changed", correction: "Correction", retraction: "Retraction" } as const;

function Timeline({ clusterId }: { clusterId: string }) {
  const { data, failed, retry } = useJson<{ coverage: CoverageEvent[] }>(`/api/v1/clusters/${encodeURIComponent(clusterId)}/timeline`);
  const [step, setStep] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const id = useId();
  if (!data) return <Waiting what="Timeline" failed={failed} retry={retry} />;
  const times = [...new Set(data.coverage.map((e) => e.at))];
  if (!times.length) return <p>No dated reports.</p>;
  const index = Math.min(step ?? times.length - 1, times.length - 1);
  const at = times[index];
  const state = describeState(coverageAt(data.coverage, at));
  const notable = data.coverage.filter((e) => e.kind !== "report" || e.firstFromOutlet);
  const shown = all ? data.coverage : notable;
  return (
    <>
      {times.length > 1 && (
        <div className="timeline__scrub">
          <label htmlFor={id}>Show the story as it stood at</label>
          <input id={id} type="range" min={0} max={times.length - 1} value={index} onChange={(e) => setStep(Number(e.target.value))} aria-valuetext={`${formatClock(at)}. ${state}`} />
        </div>
      )}
      <p>
        <strong>
          <When iso={at} />
        </strong>{" "}
        {state}
      </p>
      <ol className="timeline">
        {shown.map((e, i) => (
          <li key={`${e.kind}-${e.storyId}-${e.at}-${i}`} className={`timeline__item timeline__item--${e.kind}${e.at > at ? " is-later" : ""}`}>
            <span className="timeline__meta">
              <When iso={e.at} /> · {e.sourceName}
              {(e.kind !== "report" || e.firstFromOutlet) && <span className="tag">{KIND[e.kind]}</span>}
              {e.at > at && <span className="sr-only"> (after the time chosen)</span>}
            </span>
            {e.was && (
              <span>
                <span className="sr-only">Before: </span>
                <del>{e.was}</del>
              </span>
            )}
            {e.url ? (
              <a href={e.url} target="_blank" rel="noopener noreferrer">
                {e.headline}
              </a>
            ) : (
              <span>{e.headline}</span>
            )}
            {e.reasons.length > 0 && <small>{e.reasons.join(". ")}</small>}
          </li>
        ))}
      </ol>
      {notable.length < data.coverage.length && (
        <button type="button" className="link-btn" onClick={() => setAll(!all)}>
          {all ? "Show each outlet's first report only" : `Show all ${data.coverage.length}`}
        </button>
      )}
    </>
  );
}

interface OmissionItem {
  name: string;
  confidence: "clear" | "less_certain";
  mentionedBy: { sourceId: string; sourceName: string; headline: string; url: string }[];
  notMentionedBy: { sourceId: string; sourceName: string; headline: string; url: string }[];
}

function Omissions({ clusterId }: { clusterId: string }) {
  const { data, failed, retry } = useJson<{ items: OmissionItem[]; note: string }>(`/api/v1/clusters/${encodeURIComponent(clusterId)}/omissions`);
  const [unsure, setUnsure] = useState(false);
  if (!data) return <Waiting what="What some leave out" failed={failed} retry={retry} />;
  const less = data.items.filter((i) => i.confidence === "less_certain").length;
  const shown = data.items.filter((i) => unsure || i.confidence === "clear");
  const links = (list: OmissionItem["mentionedBy"]) =>
    list.map((o, i) => (
      <span key={o.sourceId}>
        {i > 0 && ", "}
        <a href={o.url} target="_blank" rel="noopener noreferrer" title={o.headline}>
          {o.sourceName}
        </a>
      </span>
    ));
  return (
    <>
      {less > 0 && (
        <label className="check">
          <input type="checkbox" checked={unsure} onChange={(e) => setUnsure(e.target.checked)} /> Include {less} less certain
        </label>
      )}
      {shown.length === 0 ? (
        <p>Nothing clear. The outlets name much the same people and places.</p>
      ) : (
        <ul className="omissions">
          {shown.map((o) => (
            <li key={o.name} className={o.confidence === "clear" ? "" : "is-unsure"}>
              <strong>{o.name}</strong>
              {o.confidence !== "clear" && <span className="tag">Less certain</span>}
              <br />
              Named by {links(o.mentionedBy)}. Not named by {links(o.notMentionedBy)}.
            </li>
          ))}
        </ul>
      )}
      <p className="panel__meta">{data.note}</p>
    </>
  );
}

interface RelatedItem {
  toClusterId: string;
  label: string;
  sharedEntities: string[];
  story: { headline: string; page: string; firstSeenAt: string; outletCount: number; wordingDifference: number | null };
}

function Related({ clusterId }: { clusterId: string }) {
  const { data, failed, retry } = useJson<{ links: RelatedItem[] }>(`/api/v1/clusters/${encodeURIComponent(clusterId)}/related?includeWeak=false&limit=6`);
  if (!data) return <Waiting what="Related stories" failed={failed} retry={retry} />;
  if (!data.links.length) return <p>No related stories found.</p>;
  return (
    <ul className="related">
      {data.links.map((l) => (
        <li key={l.toClusterId}>
          <span className="tag">{l.label}</span>
          <a href={l.story.page}>{l.story.headline}</a>
          <small>
            <When iso={l.story.firstSeenAt} />, {plural(l.story.outletCount, "outlet")}. Both name {l.sharedEntities.slice(0, 3).map((n) => n.replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase()).replace(/^(Us|Uk|Un|Eu)$/, (c) => c.toUpperCase())).join(", ")}.
            {l.story.wordingDifference !== null && Math.abs(l.story.wordingDifference) >= 10 && ` Headlines lean ${Math.abs(l.story.wordingDifference)} points further ${l.story.wordingDifference > 0 ? "right" : "left"}.`}
          </small>
        </li>
      ))}
    </ul>
  );
}

export function StoryHistory({ clusterId }: { clusterId: string }) {
  return (
    <div className="story-history">
      <section aria-labelledby="history-timeline">
        <h3 id="history-timeline">How coverage changed</h3>
        <Timeline key={clusterId} clusterId={clusterId} />
      </section>
      <section aria-labelledby="history-omissions">
        <h3 id="history-omissions">Named by some, not by others</h3>
        <Omissions key={clusterId} clusterId={clusterId} />
      </section>
      <section aria-labelledby="history-related">
        <h3 id="history-related">Related stories</h3>
        <Related key={clusterId} clusterId={clusterId} />
      </section>
    </div>
  );
}
