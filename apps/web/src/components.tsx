import { CardTasks } from "./tasks";
import { EvidenceButton } from "./evidence";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MEMEABILITY_RISK_BLOCK_SCORE, MEMEABILITY_RISK_DEMOTE_SCORE, MEMEABILITY_RISK_DEMOTION, MEMEABILITY_WEIGHTS, PRESET_VERSION, wordingNotes } from "@biaslens/shared";
import { Icon, IconGallery, type IconName } from "./icons";
import { usePanelFocus } from "./panelFocus";
import { MyReports, ReportStory } from "./reports";
import { SourceControls } from "./sourcePrefs";
import { StoryHistory } from "./storyHistory";
import { ShareCard } from "./shareCard";
import { CompareTour } from "./firstRun";
import { asLoadError, Failure, getJson, type LoadError } from "./load";
import { useSwipe } from "./swipe";
import { AttributionBadge, AttributionLegend } from "./badges";
import { CollectionsPanel, MemeQueueBoard } from "./queue";
import { ReaderDataPanel } from "./readerDataPanel";
import {
  biasPlainLabel,
  biasSpectrumAria,
  biasToPercent,
  describeLean,
  headlineLang,
  formatClock,
  formatRelativeTime,
  lifecycleLabel,
  maskOutletName,
  riskTier,
  applyPortableImport,
  buildPortableBundle,
  buildSavedChangeDigest,
  detectSavedItemChanges,
  highlightParts,
  normalizeReadingQueue,
  memeabilityCalibration,
  previewPortableImport,
  readingQueueStats,
  reorderReadingQueue,
  SAVED_ALERT_THRESHOLDS,
  snapshotSavedItem,
  type ExplainedLabel,
  type FeedItem,
  type PortableImportPreview,
  type PortableState,
  type SavedItemChangeAlert,
} from "./lib";

function HighlightedText({ text, terms }: { text: string; terms?: string[] | null }) {
  const parts = highlightParts(text, terms ?? []);
  return (
    <>
      {parts.map((p, i) => (p.hit ? <mark key={i} className="search-hit">{p.text}</mark> : <span key={i}>{p.text}</span>))}
    </>
  );
}

export function Spectrum({
  bias,
  spread,
  found = true,
  ariaLabel,
  compact,
}: {
  bias: number;
  spread?: number;
  /** False leaves the marker out, because a marker in the middle would say "centre". */
  found?: boolean;
  ariaLabel: string;
  compact?: boolean;
}) {
  const marker = biasToPercent(bias);
  const left = spread !== undefined ? biasToPercent(bias - spread) : undefined;
  const width = spread !== undefined && left !== undefined ? biasToPercent(bias + spread) - left : undefined;
  return (
    <div className={`spectrum ${compact ? "spectrum--compact" : ""}`} role="img" aria-label={ariaLabel}>
      <div className="spectrum__track">
        {found && left !== undefined && width !== undefined && width > 0 && <div className="spectrum__spread" style={{ left: `${left}%`, width: `${width}%` }} />}
        <div className="spectrum__tick spectrum__tick--left" />
        <div className="spectrum__tick spectrum__tick--center" />
        <div className="spectrum__tick spectrum__tick--right" />
        {found && <div className="spectrum__marker" style={{ left: `${marker}%` }} />}
      </div>
      <div className="spectrum__labels" aria-hidden="true">
        <span>Left-leaning</span>
        <span>Centre</span>
        <span>Right-leaning</span>
      </div>
    </div>
  );
}

export function ScoreChip({ label, value, suffix = "", tone }: { label: string; value: number | string; suffix?: string; tone?: string }) {
  return (
    <span className={`chip ${tone ? `chip--${tone}` : ""}`}>
      <span className="chip__label">{label}</span>
      <strong className="chip__value">
        {value}
        {suffix}
      </strong>
    </span>
  );
}

export function LifecycleBadge({ lifecycle }: { lifecycle: string }) {
  return <span className={`badge badge--${lifecycle}`}>{lifecycleLabel(lifecycle)}</span>;
}

export function WhyOrder({ item }: { item: FeedItem }) {
  const maxContribution = Math.max(0.0001, ...item.contributions.map((c) => c.contribution));
  return (
    <details className="why">
      <summary>Why this order?</summary>
      <p className="why__text">{item.explanation}</p>
      <div className="why__bars">
        {item.contributions.map((c) => (
          <div className="why__row" key={c.factor}>
            <span className="why__factor">{c.factor}</span>
            <div className="why__bar-track" aria-hidden="true">
              <div className="why__bar" style={{ width: `${Math.max(2, (c.contribution / maxContribution) * 100)}%` }} />
            </div>
            <span className="why__num">
              {c.normalised.toFixed(0)} × {(c.weight * 100).toFixed(0)}% = {c.contribution.toFixed(1)}
            </span>
          </div>
        ))}
      </div>
      {item.yourTrust && (
        <p className="why__yours">
          <strong>Your setting, not BiasLens's:</strong>{" "}
          {item.yourTrust.points
            ? `your trust in ${item.sourceName} ${item.yourTrust.points > 0 ? "adds" : "takes away"} ${Math.abs(item.yourTrust.points)} points here. `
            : "your trust in other outlets moved this story. "}
          {item.yourTrust.rankBefore === item.rank ? "It would be in this place without it." : `Without your settings it would be number ${item.yourTrust.rankBefore}.`}
        </p>
      )}
      <p className="why__meta">
        Preset <strong>{item.preset}</strong> ({item.presetVersion}) · composite {item.composite.toFixed(1)} · {item.yourTrust ? "your outlet trust is on" : "personalisation off"} · computed {formatClock(item.computedAt)}.
        {item.riskAdjustment.multiplier < 1 ? ` Risk demotion ×${item.riskAdjustment.multiplier}.` : ""}
      </p>
      <EvidenceButton clusterId={item.clusterId} className="link-btn" />{" "}
      <button type="button" className="link-btn" onClick={() => window.dispatchEvent(new CustomEvent("biaslens:navigate", { detail: "methodology" }))}>
        How scores work (memeability factors, weights &amp; calibration)
      </button>
    </details>
  );
}

/** Explains misinformation/uncertainty labels strictly from fired signals (PRJ-5678). */
export function LabelExplanations({ labels }: { labels: ExplainedLabel[] }) {
  if (!labels.length) return null;
  return (
    <details className="label-explain" aria-label="Story labels and why they fired">
      <summary>
        Why this story is labelled ({labels.length}): {labels.map((l) => l.label).join("; ")}
      </summary>
      <ul className="label-explain__list">
        {labels.map((l) => (
          <li key={l.id} className={`label-explain__item label-explain__item--${l.severity}`}>
            <strong>{l.label}</strong> <span className="tag">{l.severity}</span>
            <p>{l.explanation}</p>
            <p className="label-explain__signals">
              Cited signals: {l.citedSignals.map((s) => `${s.type}${s.value !== undefined ? `=${s.value}` : ""}${s.evidence ? ` (${s.evidence})` : ""}`).join("; ")}
            </p>
            <p className="label-explain__links">
              {l.links.map((link) => (
                <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">
                  {link.label}
                </a>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function RiverCard({
  item,
  onCompare,
  onSendToMeme,
  activeBrief,
  focused,
  saved,
  copied,
  isNew,
  onToggleSave,
  onShare,
  mutedBySource,
  onShowMuted,
}: {
  item: FeedItem;
  onCompare: (item: FeedItem) => void;
  /** Left out when the reader has turned meme actions off. */
  onSendToMeme?: (item: FeedItem) => void;
  activeBrief: boolean;
  focused?: boolean;
  saved?: boolean;
  copied?: boolean;
  /** Added by the reader's last feed update. */
  isNew?: boolean;
  onToggleSave?: (item: FeedItem) => void;
  onShare?: (item: FeedItem) => void;
  /** The outlet is muted, so show one line instead of the card. */
  mutedBySource?: boolean;
  onShowMuted?: (item: FeedItem) => void;
}) {
  const risk = riskTier(item.scores.risk);
  const lean = describeLean(item.scores.bias, item.scores.leanBasis, item.scores.biasConfidence);
  const spread = item.otherHeadlines.length > 0;
  const card = useRef<HTMLElement>(null);
  useSwipe(card, onToggleSave ? { label: saved ? "Remove from saved" : "Save", run: () => onToggleSave(item) } : null, onSendToMeme ? { label: "Send to meme queue", run: () => onSendToMeme(item) } : null);
  if (mutedBySource)
    return (
      <article className={`card card--muted ${focused ? "card--focused" : ""}`} data-river-card data-story={item.clusterId} tabIndex={-1} aria-label={`Muted story from ${item.sourceName}`} aria-current={focused ? "true" : undefined}>
        <span>Story from {item.sourceName}, which you muted.</span>
        <button type="button" className="btn btn--ghost" onClick={() => onShowMuted?.(item)} aria-label={`Show anyway: story from ${item.sourceName}`}>
          Show anyway
        </button>
      </article>
    );
  return (
    <article ref={card} className={`card card--swipe ${focused ? "card--focused" : ""}`} data-river-card data-story={item.clusterId} tabIndex={-1} aria-labelledby={`headline-${item.storyId}`} aria-current={focused ? "true" : undefined}>
      <div className="card__top">
        <span className="rank">
          <span aria-hidden="true">#{item.rank}</span>
          <span className="sr-only">Rank {item.rank}</span>
        </span>
        <LifecycleBadge lifecycle={item.lifecycle} />
        {isNew && <span className="badge badge--coverage">New</span>}
        <AttributionBadge kind="imported" />
        {item.correctionBadge && (
          <span className={`badge badge--${item.correctionBadge}`} role="note">
            {item.correctionBadge === "retracted" ? "Retracted headline" : "Corrected headline"}
          </span>
        )}
        <span className="card__topic">{item.topics.slice(0, 2).join(" · ")}</span>
        {spread && <span className="badge badge--coverage">{item.otherHeadlines.length + 1} outlets</span>}
      </div>
      <h2 className="card__headline" dir="auto" lang={headlineLang(item.language)} id={`headline-${item.storyId}`}>
        <a href={item.url} target="_blank" rel="noopener noreferrer">
          <HighlightedText text={item.headline} terms={item.match?.terms} />
        </a>
      </h2>
      {item.match && (
        <p className="card__match">
          Matched in {item.match.fields.map((f) => f.field).join(" + ")} · relevance {item.match.score}
        </p>
      )}
      <p className="card__provenance">
        <span className="card__source">{item.sourceName}</span>
        <span aria-hidden="true"> · </span>
        <time dateTime={item.publishedAt ?? undefined} title={item.publishedAt ? formatClock(item.publishedAt) : "published time unknown"}>
          Published {item.publishedAt ? formatRelativeTime(item.publishedAt) : "time unknown"}
        </time>
        <span aria-hidden="true"> · </span>
        <span title="When BiasLens fetched the feed item">Fetched {formatClock(item.computedAt)}</span>
      </p>
      {item.electionNotice && (
        <p className="card__election" role="note">
          {item.electionNotice.label}
        </p>
      )}
      <p className="card__summary">
        {item.summary ? (
          <HighlightedText text={item.summary} terms={item.match?.terms} />
        ) : item.summaryStale ? (
          <span className="summary-stale" role="note">
            Summary refreshing — showing headline only{item.summaryAsOf ? ` (previous summary as of ${formatClock(item.summaryAsOf)})` : ""}.
          </span>
        ) : null}
      </p>
      {item.corrections && item.corrections.length > 0 && (
        <details className="card__corrections">
          <summary>
            {item.corrections.length} source {item.corrections.length === 1 ? "correction/retraction" : "corrections/retractions"}
          </summary>
          <ul>
            {item.corrections.map((c) => (
              <li key={c.id}>
                <strong>{c.type}</strong> ({c.severity}) — {c.note}
                {c.correctedHeadline ? ` Corrected headline: “${c.correctedHeadline}”` : ""}{" "}
                <small>
                  {c.sourceName ?? ""} · {formatRelativeTime(c.publishedAt)}
                  {c.responseTimeMinutes !== null ? ` · response ${c.responseTimeMinutes} min` : ""}
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="card__scores">
        <ScoreChip label="Meme potential" value={item.scores.memeability} suffix="/100" tone="accent" />
        <ScoreChip label="Freshness" value={item.scores.freshness} suffix="/100" />
        <ScoreChip label="Buzz" value={item.scores.virality} suffix="/100" />
        <ScoreChip label="Risk" value={item.scores.risk} suffix="/100" tone={risk.level !== "low" ? "warn" : undefined} />
        <ScoreChip label="Lean estimate" value={lean.value} />
      </div>

      <Spectrum
        bias={item.scores.bias}
        spread={spread ? item.bias.spread : undefined}
        found={item.scores.leanBasis !== "none"}
        ariaLabel={biasSpectrumAria(item)}
      />
      <p className="card__spectrum-note">
        <strong>{lean.label}</strong> · {lean.basis}
        {spread ? ` · framing spread ${item.bias.spread}/100 across ${item.otherHeadlines.length + 1} outlets` : ""} · <em>estimate, not a verdict</em>
      </p>

      {risk.level !== "low" && (
        <div className={`risk-note risk-note--${risk.level}`} role="note">
          <strong>{risk.label}</strong> (risk {item.scores.risk}/100).{" "}
          {risk.level === "high" ? "Needs review; stories 60–84 require allowRisky / human approval and are demoted in safe presets." : "Caution; check flags before making a meme."}
          {item.storyScores?.riskFlags?.length ? (
            <span className="risk-note__flags"> Flags: {[...new Set(item.storyScores.riskFlags.map((f) => f.type))].join(", ")}</span>
          ) : null}
        </div>
      )}
      {item.labels && item.labels.length > 0 && <LabelExplanations labels={item.labels} />}

      <div className="card__actions">
        {(spread || item.memberCount > 1) && (
          <button type="button" className="btn btn--ghost" onClick={() => onCompare(item)} aria-label={`Compare coverage (${item.otherHeadlines.length + 1}) for ${item.headline}`}>
            Compare coverage ({item.otherHeadlines.length + 1})
          </button>
        )}
        {onSendToMeme && (
          <button type="button" className="btn btn--primary" onClick={() => onSendToMeme(item)} aria-pressed={activeBrief}>
            {activeBrief ? "Brief open" : "Send to meme queue"}
          </button>
        )}
        {onToggleSave && (
          <button type="button" className="btn btn--ghost" onClick={() => onToggleSave(item)} aria-pressed={Boolean(saved)} aria-label={`${saved ? "Saved" : "Save"}: ${item.headline}`}>
            <Icon name={saved ? "bookmarkFilled" : "bookmark"} size={15} /> {saved ? "Saved" : "Save"}
          </button>
        )}
        {onShare && (
          <button type="button" className="btn btn--ghost" onClick={() => onShare(item)} aria-label={`${copied ? "Link copied" : "Share"}: ${item.headline}`}>
            {copied ? "Link copied" : "Share"}
          </button>
        )}
      </div>
      <SourceControls name={item.sourceName} />
      <WhyOrder item={item} />
      <CardTasks clusterId={item.clusterId} storyId={item.storyId} headline={item.headline} />
      <ReportStory storyId={item.storyId} headline={item.headline} />
    </article>
  );
}

/** The words in one headline that judge or leave someone out, with a plainer version beside the original (PRJ-5951). */
function PlainWording({ headline }: { headline: string }) {
  const { notes, plainer } = wordingNotes(headline);
  if (!notes.length) return null;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const n of notes) {
    parts.push(headline.slice(at, n.start), <mark key={n.start}>{n.original}</mark>);
    at = n.end;
  }
  parts.push(headline.slice(at));
  return (
    <details className="wording">
      <summary>Look at the wording ({notes.length})</summary>
      <p>
        <strong>Original:</strong> {parts}
      </p>
      {plainer && (
        <p>
          <strong>Plainer:</strong> {plainer}
        </p>
      )}
      <ul>
        {notes.map((n) => (
          <li key={n.start}>
            “{n.original}”{n.plainer === null ? "" : n.plainer === "" || /^an?$/i.test(n.plainer) ? " → left out" : ` → “${n.plainer}”`}. {n.why}
          </li>
        ))}
      </ul>
      <p className="panel__meta">Found by fixed rules, not checked by a person. The plainer version is ours, not the outlet's. Quoted words are left alone.</p>
    </details>
  );
}

export function ClusterCompare({ item, onClose, tour = false, offerTour = false, onTour }: { item: FeedItem; onClose: () => void; tour?: boolean; offerTour?: boolean; onTour?: (open: boolean) => void }) {
  const [blind, setBlind] = useState(false);
  const heading = usePanelFocus(item.clusterId);
  const rows = [
    { sourceName: item.sourceName, headline: item.headline, language: item.language, url: item.url, bias: (item.storyScores?.bias ?? item.scores.bias) as number | null, leanBasis: item.storyScores?.leanBasis, publishedAt: item.publishedAt, representative: true },
    ...item.otherHeadlines.map((h) => ({ sourceName: h.sourceName, headline: h.headline, language: h.language, url: h.url, bias: h.bias ?? null, leanBasis: h.leanBasis, publishedAt: h.publishedAt, representative: false })),
  ].sort((a, b) => (a.bias ?? 0) - (b.bias ?? 0));
  const spread = item.bias.spread;
  const basis = item.scores.leanBasis;
  const disagreement = basis === "none" ? "No lean found in these headlines" : basis === "outlet" ? "Differences reflect our estimates of the outlets, not these headlines" : spread >= 45 ? "High framing disagreement" : spread >= 20 ? "Moderate framing disagreement" : "Broadly similar framing";
  return (
    <section className="panel cluster-panel" aria-labelledby="cluster-panel-kind cluster-panel-title" aria-describedby="cluster-sr-table">
      <div className="panel__head">
        <div>
          <p className="eyebrow" id="cluster-panel-kind">One story, every framing</p>
          <h2 id="cluster-panel-title" ref={heading} tabIndex={-1}>{item.headline}</h2>
        </div>
        <div className="card__actions">
          <button type="button" className="btn btn--ghost" data-tour="blind" onClick={() => setBlind((b) => !b)} aria-pressed={blind}>
            {blind ? "Reveal outlets & leans" : "Blind comparison mode"}
          </button>
          <a className="btn btn--ghost" href={`/briefing/${encodeURIComponent(item.clusterId)}`}>
            Print or save
          </a>
          <EvidenceButton clusterId={item.clusterId} />
          {onTour && (
            <button type="button" className="btn btn--ghost" onClick={() => onTour(true)}>
              Tour
            </button>
          )}
          <button type="button" className="btn btn--ghost" onClick={onClose} aria-label="Close coverage comparison">
            Close
          </button>
        </div>
      </div>
      <p className="panel__meta">
        {rows.length} outlets · cluster confidence {(item.confidence * 100).toFixed(0)}% · {disagreement} (spread {spread}/100) · cluster {item.clusterId}
        {blind ? " · Blind mode: outlet names and lean estimates hidden — guess the framing, then reveal." : ""}
      </p>
      {offerTour && !tour && onTour && (
        <div className="banner" role="note">
          First comparison? A short tour shows what to look for.
          <div className="card__actions">
            <button type="button" className="btn btn--ghost" onClick={() => onTour(true)}>
              Start the tour
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => onTour(false)}>
              No thanks
            </button>
          </div>
        </div>
      )}
      {tour && onTour && <CompareTour key={item.clusterId} onClose={() => onTour(false)} />}
      <div data-tour="spectrum">
      <Spectrum bias={item.bias.median} spread={spread} found={item.scores.leanBasis !== "none"} ariaLabel={item.scores.leanBasis === "none" ? `No lean found in the ${rows.length} headlines. That is not the same as centre.` : `Framing spectrum for this cluster: median lean estimate ${item.bias.median}, spread ${spread} out of 100 across ${rows.length} outlets.`} />
      </div>
      <p className="sr-only" id="cluster-sr-table">
        Framing data for {rows.length} outlets.{" "}
        {rows.map((h, i) => `${blind ? maskOutletName(i) : h.sourceName}: ${h.headline}${blind ? ", lean estimate hidden in blind mode" : h.bias === null ? ", not scored" : h.leanBasis === "none" ? ", no lean found" : `, lean estimate ${h.bias > 0 ? `+${h.bias}` : h.bias} (${biasPlainLabel(h.bias)}${h.leanBasis === "outlet" ? ", from the outlet, not this headline" : ""})`}.`).join(" ")}
      </p>
      <div className="compare-wrap" data-tour="headlines">
        <table className="compare">
          <caption className="sr-only">Headlines covering the same story, side by side</caption>
          <thead>
            <tr>
              <th scope="col">Outlet</th>
              <th scope="col">Headline</th>
              <th scope="col">Lean estimate</th>
              <th scope="col">Published</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((h, i) => (
              <tr key={`${h.url}-${i}`}>
                <th scope="row" data-label="Outlet">
                  {blind ? maskOutletName(i) : h.sourceName}
                  {!blind && <SourceControls name={h.sourceName} />}
                </th>
                <td data-label="Headline">
                  <a href={h.url} lang={headlineLang(h.language)} target="_blank" rel="noopener noreferrer">
                    {h.headline}
                  </a>
                  {!blind && h.representative && <span className="tag">representative</span>}
                  <PlainWording headline={h.headline} />
                </td>
                <td data-label="Lean estimate">
                  {blind ? (
                    <span className="lean-pill">
                      <span aria-hidden="true">? ? ?</span>
                      <span className="sr-only">Lean estimate hidden in blind mode</span>
                    </span>
                  ) : h.bias === null ? (
                    "Not scored"
                  ) : h.leanBasis === "none" ? (
                    "None found"
                  ) : (
                    <>
                      <span className="lean-pill">{h.bias > 0 ? `+${h.bias}` : h.bias}</span> <small>{biasPlainLabel(h.bias)}{h.leanBasis === "outlet" ? " (outlet, not this headline)" : ""}</small>
                    </>
                  )}
                </td>
                <td data-label="Published">{h.publishedAt ? formatRelativeTime(h.publishedAt) : "unknown"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="panel__note">
        Lean estimates are not verdicts on truth. “None found” means no words pointed left or right, which is not the same as centre. “Outlet” means the number is only our estimate of that outlet. Spread shows how far apart the numbers are.
      </p>
      {blind ? (
        <p className="panel__note">The timeline, related stories and share picture give the answer away, so they are hidden in blind mode.</p>
      ) : (
        <>
          <ShareCard key={item.clusterId} item={item} />
          <StoryHistory clusterId={item.clusterId} />
        </>
      )}
    </section>
  );
}

interface BriefResponse {
  brief: {
    briefId: string;
    headline: string;
    angles: { id: string; label: string; description: string; safety: string }[];
    facts: { text: string; citation: { sourceId: string; url: string; field: string } }[];
    captionDrafts: { text: string; style: string; passesGuardrails: boolean }[];
    suggestedFormats: string[];
    risk: { level: string; flags: string[]; requiresReview: boolean; allowRiskyRequired: boolean };
    rights: { headlineUse: string; excerptMaxChars: number; imageRights: string; allowedAssetSources: string[] };
    attributionLine: string;
    sourceCredit: string;
    altText: string;
    deepLink?: string;
    provenance: { storyId: string; clusterId: string; briefId: string; claimId: string | null; handoffId: string | null; rubricVersion: string; preset: string };
    expiresAt: string;
    labels?: ExplainedLabel[];
    summaryStatus?: { stale: boolean; summaryAsOf: string | null; summaryVersion: string; fallback: "headline_only" | null; summary: string | null };
  };
  claim: { claimId: string; expiresAt: string; agent: string } | null;
  labels?: ExplainedLabel[];
  summaryStatus?: { stale: boolean; summaryAsOf: string | null; summaryVersion: string; fallback: "headline_only" | null; summary: string | null };
}

export function BriefDrawer({ item, onClose }: { item: FeedItem; onClose: () => void }) {
  const heading = usePanelFocus(item.storyId);
  const [data, setData] = useState<BriefResponse | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const [tries, setTries] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [selectedAngleId, setSelectedAngleId] = useState<string | null>(null);
  const [selectedCaptionIdx, setSelectedCaptionIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    getJson<BriefResponse>(`/api/v1/stories/${encodeURIComponent(item.storyId)}/brief?preset=${encodeURIComponent(item.preset)}`).then(
      (j) => !cancelled && setData(j),
      (e) => !cancelled && setError(asLoadError(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [item.storyId, item.preset, tries]);

  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied("copy failed — select and copy manually");
    }
  };

  const contextPacket = data
    ? {
        ...data.brief,
        preset: item.preset,
        clusterId: item.clusterId,
        sourceUrl: item.url,
        overrideReason: data.brief.risk.allowRiskyRequired && overrideReason.trim() ? overrideReason.trim() : undefined,
        note: "Attach this packet to the meme queue; include attributionLine and sourceCredit; automated captions must contain no personal names.",
      }
    : null;

  return (
    <section className="panel brief-panel" aria-labelledby="brief-panel-kind brief-panel-title">
      <p className="sr-only" role="status">{data ? "Brief loaded" : ""}</p>
      <div className="panel__head">
        <div>
          <p className="eyebrow" id="brief-panel-kind">
            Meme queue packet · MemeBrief v1 <AttributionBadge kind="agent" label="Agent brief" />
          </p>
          <h2 id="brief-panel-title" ref={heading} tabIndex={-1}>{item.headline}</h2>
        </div>
        <button type="button" className="btn btn--ghost" onClick={onClose} aria-label="Close meme brief">
          Close
        </button>
      </div>
      {error && (
        <Failure what="The brief" error={error} onRetry={() => setTries((n) => n + 1)}>
          <a className="btn btn--ghost" href={item.url} target="_blank" rel="noopener noreferrer">
            Open the story at {item.sourceName}
          </a>
        </Failure>
      )}
      {!data && !error && (
        <div className="skeleton-lines" role="status" aria-label="Loading brief">
          <div className="skeleton skeleton--line" />
          <div className="skeleton skeleton--line" />
          <div className="skeleton skeleton--line skeleton--short" />
        </div>
      )}
      {data && contextPacket && (
        <>
          {data.summaryStatus?.stale && (
            <p className="summary-stale" role="note">
              Cluster summary is refreshing — headline-only fallback in use{data.summaryStatus.summaryAsOf ? ` (previous summary as of ${formatClock(data.summaryStatus.summaryAsOf)})` : ""}.
            </p>
          )}
          {(data.labels ?? data.brief.labels ?? []).length > 0 && <LabelExplanations labels={data.labels ?? data.brief.labels ?? []} />}
          {data.brief.risk.allowRiskyRequired && (
            <div className="risk-note risk-note--high" role="alert">
              <strong>Needs human review.</strong> This story has risk {item.scores.risk}/100 ({data.brief.risk.flags.join(", ") || "sensitive"}). Record an override reason before
              queueing; never use risk ≥ 85.
              <label className="override-label">
                Override reason (required for queue packet)
                <input type="text" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="e.g. human approved, framing-contrast explainer only" />
              </label>
            </div>
          )}
          <div className="brief-grid">
            <div>
              <h3>Angles — pick one to draft with</h3>
              <ul className="plain-list angle-list">
                {data.brief.angles.map((a) => {
                  const active = (selectedAngleId ?? data.brief.angles[0]?.id) === a.id;
                  return (
                    <li key={a.id}>
                      <button type="button" className={`angle-btn ${active ? "angle-btn--active" : ""}`} aria-pressed={active} onClick={() => setSelectedAngleId(a.id)}>
                        <strong>{a.label}</strong> <span className={`tag tag--${a.safety}`}>{a.safety}</span>
                      </button>
                      <br />
                      <small>{a.description}</small>
                    </li>
                  );
                })}
              </ul>
              <p className="panel__note">
                Selected angle: <strong>{data.brief.angles.find((a) => (selectedAngleId ?? data.brief.angles[0]?.id) === a.id)?.label ?? "—"}</strong> (agent drafts, human picks).
              </p>
            </div>
            <div>
              <h3>Facts (cited)</h3>
              <ul className="plain-list">
                {data.brief.facts.map((f, i) => (
                  <li key={i}>
                    {f.text}{" "}
                    <a href={f.citation.url} target="_blank" rel="noopener noreferrer">
                      source
                    </a>
                  </li>
                ))}
              </ul>
              <h3>Suggested formats</h3>
              <p className="tag-row">
                {data.brief.suggestedFormats.map((f) => (
                  <span className="tag" key={f}>
                    {f}
                  </span>
                ))}
              </p>
            </div>
            <div>
              <h3>Caption drafts (guardrail-checked) — pick one</h3>
              <ul className="plain-list">
                {data.brief.captionDrafts.map((c, i) => (
                  <li key={i}>
                    <label className="caption-option">
                      <input type="radio" name="caption-draft" checked={selectedCaptionIdx === i} onChange={() => setSelectedCaptionIdx(i)} /> <span className="tag">{c.style}</span> {c.text}
                    </label>
                  </li>
                ))}
              </ul>
              <p className="panel__note">No personal names · label satire/commentary · no defamatory claims · include source credit.</p>
            </div>
            <div>
              <h3>Rights &amp; credit</h3>
              <ul className="plain-list">
                <li>
                  Attribution: <code>{data.brief.attributionLine}</code>
                </li>
                <li>Image rights: {data.brief.rights.imageRights === "none" ? "no publisher images — use original/CC0/generated assets only" : data.brief.rights.imageRights}</li>
                <li>Allowed assets: {data.brief.rights.allowedAssetSources.join(", ")}</li>
                <li>Alt text: {data.brief.altText}</li>
                <li>Brief expires {formatClock(data.brief.expiresAt)}</li>
              </ul>
            </div>
          </div>
          <div className="card__actions">
            {data.brief.deepLink && (
              <a className="btn btn--primary" href={data.brief.deepLink} target="_blank" rel="noopener noreferrer">
                Open in meme editor
              </a>
            )}
            <button type="button" className="btn btn--ghost" onClick={() => copy("packet", JSON.stringify(contextPacket, null, 2))}>
              {copied === "packet" ? "Context packet copied" : "Copy meme queue packet"}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => copy("credit", data.brief.attributionLine)}>
              {copied === "credit" ? "Credit copied" : "Copy attribution"}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => copy("chosen", `${data.brief.captionDrafts[selectedCaptionIdx]?.text ?? ""}\n\n${data.brief.attributionLine}`)}
            >
              {copied === "chosen" ? "Caption + credit copied" : "Copy picked caption + credit"}
            </button>
          </div>
          {copied === "copy failed — select and copy manually" && <p role="status">Clipboard unavailable — select the packet text manually.</p>}
        </>
      )}
    </section>
  );
}

export function Onboarding({ onSetup, onTour, onDismiss }: { onSetup: () => void; onTour: (() => void) | null; onDismiss: () => void }) {
  return (
    <aside className="onboarding" aria-label="How to read BiasLens">
      <div>
        <strong>New here?</strong> BiasLens groups the same story across outlets and shows <em>estimates</em> of lean, not verdicts.
      </div>
      <ul>
        <li>
          <strong>Lean estimate</strong> is a signed −100 (left) to +100 (right) guess from framing cues and a low-confidence outlet seed. The bar shows confidence and the range across outlets.
        </li>
        <li>
          <strong>Meme potential</strong>, <strong>freshness</strong>, <strong>buzz</strong> and <strong>risk</strong> are 0–100. Risk 60+ needs review; 85+ is blocked.
        </li>
      </ul>
      <div className="onboarding__legend">
        <AttributionLegend compact />
      </div>
      <div className="card__actions">
        <button type="button" className="btn btn--primary" onClick={onSetup}>
          Set up my feed
        </button>
        {onTour && (
          <button type="button" className="btn btn--ghost" onClick={onTour}>
            Tour a comparison
          </button>
        )}
        <button type="button" className="btn btn--ghost" onClick={onDismiss}>
          Skip
        </button>
      </div>
    </aside>
  );
}

function batchItemToFeedLike(it: any, id: string): FeedItem | null {
  if (!it?.ok || !it.story || !it.cluster) return null;
  const st = it.story;
  const cl = it.cluster;
  const sourceCount = Math.max(1, cl.sourceIds?.length ?? cl.sourceNames?.length ?? cl.memberCount ?? 1);
  const median = cls(cl.bias?.median);
  const spread = cls(cl.bias?.spread);
  const score = st.scores ?? {};
  return {
    rank: 0,
    clusterId: cl.id ?? id,
    storyId: st.id,
    headline: st.title,
    sourceName: st.sourceName ?? st.sourceId,
    url: st.url,
    publishedAt: st.publishedAt ?? null,
    preset: "balanced",
    composite: 0,
    scores: {
      bias: cls(score.bias),
      biasConfidence: cls(score.biasConfidence),
      biasSpread: spread,
      virality: cls(score.virality),
      memeability: cls(score.memeability),
      freshness: cls(score.freshness),
      risk: cls(score.risk),
      diversity: 0,
    },
    explanation: "",
    contributions: [],
    riskAdjustment: { included: true, multiplier: 1 },
    computedAt: st.fetchedAt ?? "",
    presetVersion: PRESET_VERSION,
    weights: {},
    memberCount: cl.memberCount ?? sourceCount,
    lifecycle: "active",
    topics: cl.topics ?? st.topics ?? [],
    summary: cl.summary ?? "",
    confidence: cls(cl.confidence),
    bias: { median, min: median, max: median, spread, bySource: {} },
    otherHeadlines: Array.from({ length: Math.max(0, sourceCount - 1) }, (_, i) => ({
      storyId: `member_${i}`,
      sourceId: `member_${i}`,
      sourceName: `member ${i + 1}`,
      headline: "",
      url: "",
      publishedAt: null,
      bias: null,
    })),
    storyScores: null,
    rights: st.rights ?? null,
    attribution: st.attribution ?? st.sourceName ?? st.sourceId ?? "",
  } as unknown as FeedItem;
}

/** Load one story by cluster id, for a shared link. Returns null when it has gone or was removed (PRJ-5975). */
export async function loadSharedStory(clusterId: string): Promise<FeedItem | null> {
  const id = encodeURIComponent(clusterId);
  const [batch, bundle] = await Promise.all([
    getJson("/api/v1/stories/batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [clusterId] }) }),
    getJson(`/api/v1/clusters/${id}/bundle?limit=50`).catch((e) => {
      if (["NOT_FOUND", "HTTP_404", "HTTP_410", "TAKEDOWN", "GONE"].includes(asLoadError(e).code)) return null;
      throw e;
    }),
  ]);
  const item = batchItemToFeedLike(batch?.items?.[0], clusterId);
  if (!item || !bundle) return null;
  const others = (bundle.members?.items ?? []).filter((m: any) => m.id !== item.storyId);
  return {
    ...item,
    otherHeadlines: others.map((m: any) => ({ storyId: m.id, sourceId: m.sourceId, sourceName: m.sourceName, headline: m.title, url: m.url, publishedAt: m.publishedAt, bias: m.bias?.score ?? null })),
  };
}

function cls(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function lsRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function lsWrite(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage disabled */
  }
}

export function SavedLibrary({
  firstTab = "queue",
  savedIds,
  searchHistory,
  hiddenSources,
  readingOrder,
  readIds,
  onReadingOrder,
  onToggleRead,
  onRemove,
  onClear,
  onImportBundle,
  onBack,
}: {
  firstTab?: "queue" | "board";
  savedIds: string[];
  searchHistory: string[];
  hiddenSources: string[];
  readingOrder: string[];
  readIds: string[];
  onReadingOrder: (next: string[]) => void;
  onToggleRead: (id: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onImportBundle: (next: PortableState) => void;
  onBack: () => void;
}) {
  const [items, setItems] = useState<any[] | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [preview, setPreview] = useState<PortableImportPreview | null>(null);
  const [alertOpts, setAlertOpts] = useState<string[]>(() => lsRead<string[]>("biaslens_saved_alert_opts", []));
  const [alertBatched, setAlertBatched] = useState<boolean>(() => lsRead<boolean>("biaslens_saved_alert_batched", true));
  const [changeDigest, setChangeDigest] = useState<ReturnType<typeof buildSavedChangeDigest> | null>(null);
  const [savedTab, setSavedTab] = useState<"queue" | "board" | "collections">(firstTab);

  useEffect(() => {
    if (savedIds.length === 0) {
      setItems([]);
      setError(null);
      return;
    }
    let cancelled = false;
    setError(null);
    getJson("/api/v1/stories/batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: savedIds, mode: "compact" }) }).then(
      (j) => !cancelled && setItems(j.items ?? []),
      (e) => !cancelled && setError(asLoadError(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [savedIds, tries]);

  // Detect saved-item changes against locally stored snapshots (opt-in alerts; batched digest by default) (PRJ-5997).
  useEffect(() => {
    if (!items) return;
    try {
      const prevAll = lsRead<Record<string, any>>("biaslens_saved_snapshots", {});
      const optedIn = lsRead<string[]>("biaslens_saved_alert_opts", alertOpts);
      const next: Record<string, any> = {};
      const detected: SavedItemChangeAlert[] = [];
      items.forEach((it, i) => {
        const id = savedIds[i] ?? it.id;
        if (!id) return;
        const feedLike = batchItemToFeedLike(it, id);
        if (!feedLike) return;
        const alert = detectSavedItemChanges(prevAll[id], feedLike);
        if (alert) detected.push(alert);
        next[id] = snapshotSavedItem(feedLike);
      });
      lsWrite("biaslens_saved_snapshots", next);
      if (detected.length > 0 && optedIn.length > 0) {
        const digest = buildSavedChangeDigest(detected, optedIn, alertBatched);
        if (digest.count > 0) setChangeDigest(digest);
      }
    } catch {
      /* ignore storage/snapshot errors */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, alertBatched]);

  const queue = normalizeReadingQueue(savedIds, readingOrder);
  const stats = readingQueueStats(queue, readIds);
  const itemById = new Map<string, any>();
  if (items) items.forEach((it, i) => itemById.set(savedIds[i] ?? it.id, it));

  const toggleAlertOpt = (id: string) => {
    setAlertOpts((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      lsWrite("biaslens_saved_alert_opts", next);
      return next;
    });
  };
  const toggleBatched = (checked: boolean) => {
    setAlertBatched(checked);
    lsWrite("biaslens_saved_alert_batched", checked);
  };

  const download = (name: string, text: string, type: string) => {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };
  const exportJson = () => {
    const bundle = buildPortableBundle({ savedIds, searchHistory, hiddenSources });
    download("biaslens-saved.json", JSON.stringify(bundle, null, 2), "application/json");
    setStatus(`Exported ${bundle.savedClusterIds.length} saved item(s), ${bundle.searchHistory.length} search(es), ${bundle.hiddenSources.length} muted source(s).`);
  };
  const exportMarkdown = () => {
    const lines = ["# BiasLens saved headlines", "", ...(items ?? []).filter((x) => x.ok && x.story).map((x) => `- [${x.story.title}](${x.story.url}) — ${x.story.sourceName ?? x.story.sourceId} (\`${x.story.id}\`)`)];
    if (searchHistory.length > 0) lines.push("", "## Saved searches", "", ...searchHistory.map((s) => `- ${s}`));
    download("biaslens-saved.md", lines.join("\n") + "\n", "text/markdown");
  };
  const chooseImport = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const p = previewPortableImport(parsed, { savedIds, searchHistory, hiddenSources });
      setPreview(p);
      setStatus(`Preview ready for ${file.name}: review duplicates before importing.`);
    } catch (e) {
      setPreview(null);
      setStatus(`Import failed: ${(e as Error).message}`);
    }
  };
  const confirmImport = () => {
    if (!preview) return;
    const merged = applyPortableImport(preview, { savedIds, searchHistory, hiddenSources });
    onImportBundle(merged);
    setStatus(`Imported ${preview.newSavedIds.length} new saved item(s) (${preview.duplicateSavedIds.length} duplicate(s) skipped), ${preview.newSearchHistory.length} new search(es), ${preview.newHiddenSources.length} muted source(s).`);
    setPreview(null);
  };

  const renderQueueRow = (id: string) => {
    const idx = queue.indexOf(id);
    const it = itemById.get(id);
    const ok = it?.ok && it.story;
    const read = readIds.includes(id);
    const head = ok ? it.story.title : `${id} (unavailable)`;
    const url = ok ? it.story.url : undefined;
    return (
      <li key={id} className={`queue-item ${read ? "queue-item--read" : ""}`}>
        <div className="queue-item__main">
          <span className="queue-item__pos">
            <span className="sr-only">Queue position </span>
            {idx + 1}
          </span>
          <div>
            {url ? (
              <a href={url} target="_blank" rel="noopener noreferrer" className="saved-item__headline">
                {head}
              </a>
            ) : (
              <span>{head}</span>
            )}
            {ok && (
              <div className="health-card__meta">
                {it.story.sourceName ?? it.story.sourceId} · ~2 min read
              </div>
            )}
          </div>
        </div>
        <div className="queue-item__actions">
          <button type="button" className="btn btn--ghost" onClick={() => onReadingOrder(reorderReadingQueue(queue, id, -1))} disabled={idx <= 0} aria-label={`Move ${head} up`}>
            <Icon name="arrowUp" size={14} /> Up
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => onReadingOrder(reorderReadingQueue(queue, id, 1))} disabled={idx < 0 || idx >= queue.length - 1} aria-label={`Move ${head} down`}>
            <Icon name="arrowDown" size={14} /> Down
          </button>
          <button type="button" className="btn btn--ghost" onClick={() => onToggleRead(id)} aria-pressed={read} aria-label={`${read ? "Mark unread" : "Mark read"}: ${head}`}>
            <Icon name={read ? "refresh" : "check"} size={14} /> {read ? "Unread" : "Mark read"}
          </button>
          <label className="checkbox queue-item__alert" title={`Alert on new outlets, headline corrections, or lean shift ≥ ${SAVED_ALERT_THRESHOLDS.spectrumMedianShift} pts / spread ≥ ${SAVED_ALERT_THRESHOLDS.spectrumSpreadShift} pts`}>
            <input type="checkbox" checked={alertOpts.includes(id)} onChange={() => toggleAlertOpt(id)} />
            <span>Alert me</span>
          </label>
        </div>
      </li>
    );
  };

  const unreadQueue = queue.filter((id) => !readIds.includes(id));
  const readQueue = queue.filter((id) => readIds.includes(id));
  const resumeIt = stats.resumeId ? itemById.get(stats.resumeId) : null;
  const resumeUrl = resumeIt?.ok && resumeIt.story ? resumeIt.story.url : null;

  return (
    <>
    <MyReports />
    <section className="panel" aria-labelledby="saved-library-title">
      <div className="panel__head">
        <div>
          <p className="eyebrow">Your library · stored in this browser only</p>
          <h2 id="saved-library-title">Saved headlines &amp; queues ({savedIds.length})</h2>
        </div>
        <div className="card__actions">
          <button type="button" className="btn btn--ghost" onClick={onBack}>
            Back to river
          </button>
        </div>
      </div>
      <div className="card__actions">
        <button type="button" className="btn btn--ghost" onClick={exportJson}>
          Export bundle (JSON)
        </button>
        <button type="button" className="btn btn--ghost" onClick={exportMarkdown} disabled={!items || items.length === 0}>
          Export markdown
        </button>
        <a className="btn btn--ghost" href="/api/v1/sources/opml" download="biaslens-sources.opml">
          Export followed sources (OPML)
        </a>
        <label className="btn btn--ghost">
          Import bundle (JSON)
          <input type="file" accept="application/json,.json" hidden onChange={(e) => void chooseImport(e.target.files?.[0] ?? null)} />
        </label>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => {
            onClear();
            setStatus("Saved library cleared.");
          }}
          disabled={savedIds.length === 0}
        >
          Clear library
        </button>
      </div>
      {status && (
        <p className="panel__meta" role="status">
          {status}
        </p>
      )}
      {preview && (
        <div className="portable-preview" role="region" aria-label="Import preview">
          <h3>Import preview (nothing applied yet)</h3>
          <ul>
            <li>
              Saved items: <strong>{preview.newSavedIds.length}</strong> new, <strong>{preview.duplicateSavedIds.length}</strong> duplicate(s) already saved
            </li>
            <li>
              Searches: <strong>{preview.newSearchHistory.length}</strong> new, <strong>{preview.duplicateSearchHistory.length}</strong> duplicate(s)
            </li>
            <li>
              Muted sources: <strong>{preview.newHiddenSources.length}</strong> new, <strong>{preview.duplicateHiddenSources.length}</strong> duplicate(s)
            </li>
            {preview.invalidCount > 0 && <li>{preview.invalidCount} invalid/oversized entr{preview.invalidCount === 1 ? "y" : "ies"} ignored</li>}
          </ul>
          {preview.newSavedIds.length > 0 && (
            <p className="panel__meta">
              New saved IDs: <code>{preview.newSavedIds.slice(0, 8).join(", ")}{preview.newSavedIds.length > 8 ? "…" : ""}</code>
            </p>
          )}
          {preview.duplicateSavedIds.length > 0 && (
            <p className="panel__meta">
              Duplicates skipped: <code>{preview.duplicateSavedIds.slice(0, 8).join(", ")}{preview.duplicateSavedIds.length > 8 ? "…" : ""}</code>
            </p>
          )}
          <div className="card__actions">
            <button type="button" className="btn btn--primary" onClick={confirmImport}>
              Confirm import
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setPreview(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <Failure what="Your saved stories" error={error} onRetry={() => setTries((n) => n + 1)} />
      )}
      {!error && items === null && <div className="skeleton skeleton--line" />}

      <nav className="saved-tabs" aria-label="Saved views">
        <button type="button" className={`seg-btn ${savedTab === "queue" ? "is-active" : ""}`} aria-pressed={savedTab === "queue"} onClick={() => setSavedTab("queue")}>
          <Icon name="bookmark" size={14} /> Reading queue &amp; saved
        </button>
        <button type="button" className={`seg-btn ${savedTab === "board" ? "is-active" : ""}`} aria-pressed={savedTab === "board"} onClick={() => setSavedTab("board")}>
          <Icon name="grid" size={14} /> Meme queue board
        </button>
        <button type="button" className={`seg-btn ${savedTab === "collections" ? "is-active" : ""}`} aria-pressed={savedTab === "collections"} onClick={() => setSavedTab("collections")}>
          <Icon name="cluster" size={14} /> Collections
        </button>
      </nav>

      {!error && items && savedTab === "board" && <MemeQueueBoard items={items} savedIds={savedIds} />}
      {!error && items && savedTab === "collections" && <CollectionsPanel items={items} savedIds={savedIds} />}

      {!error && items && savedTab === "queue" && items.length > 0 && (
        <section className="reading-queue" aria-labelledby="reading-queue-title">
          <div className="reading-queue__head">
            <div className="reading-ring" role="img" aria-label={`Reading progress: ${stats.read} of ${stats.total} read (${stats.percent}%)`}>
              <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
                <circle cx="22" cy="22" r="18" fill="none" stroke="var(--line)" strokeWidth="4" />
                <circle cx="22" cy="22" r="18" fill="none" stroke="var(--accent)" strokeWidth="4" strokeDasharray={`${stats.percent} 100`} pathLength={100} strokeLinecap="round" transform="rotate(-90 22 22)" />
              </svg>
              <span aria-hidden="true">{stats.percent}%</span>
            </div>
            <div>
              <h3 id="reading-queue-title">Reading queue</h3>
              <p className="panel__meta">
                {stats.read} of {stats.total} read · {stats.unread} unread · ~{stats.estimatedMinutes} min left · order and progress saved in this browser.
              </p>
            </div>
            <div className="card__actions">
              {resumeUrl ? (
                <a className="btn btn--primary" href={resumeUrl} target="_blank" rel="noopener noreferrer" onClick={() => stats.resumeId && onToggleRead(stats.resumeId)}>
                  <Icon name="external" size={14} /> Resume next unread
                </a>
              ) : (
                <button type="button" className="btn btn--primary" disabled>
                  <Icon name="check" size={14} /> Queue complete
                </button>
              )}
            </div>
          </div>
          <ul className="queue-list">{unreadQueue.map(renderQueueRow)}</ul>
          {unreadQueue.length === 0 && <p className="state state--empty">All saved items are read. Collapse/expand read items below or save more from the river.</p>}
          {readQueue.length > 0 && (
            <details className="queue-read">
              <summary>Read items ({readQueue.length})</summary>
              <ul className="queue-list">{readQueue.map(renderQueueRow)}</ul>
            </details>
          )}
          <div className="saved-alerts-settings">
            <span className="density-row__label">Saved-item change alerts:</span>
            <label className="checkbox">
              <input type="checkbox" checked={alertBatched} onChange={(e) => toggleBatched(e.target.checked)} />
              <span>Batch alerts into one digest</span>
            </label>
            <span className="panel__meta">
              Opt-in per item ("Alert me"). Triggers: new outlet covering the story, representative headline correction, or lean estimate shift ≥ {SAVED_ALERT_THRESHOLDS.spectrumMedianShift} points (spread shift ≥ {SAVED_ALERT_THRESHOLDS.spectrumSpreadShift} points). Old snapshots are stored only in this browser.
            </span>
          </div>
          {changeDigest && changeDigest.count > 0 && (
            <div className="banner banner--saved-change" role="status">
              <strong>Saved item updates:</strong> {changeDigest.summary}
              <ul className="saved-change-list">
                {changeDigest.items.map((a) => (
                  <li key={a.clusterId}>
                    <a href={a.url} target="_blank" rel="noopener noreferrer">
                      {a.headline}
                    </a>
                    <details>
                      <summary>{a.changes.length} change{a.changes.length === 1 ? "" : "s"} — view diff</summary>
                      <ul>
                        {a.changes.map((c, i) => (
                          <li key={i}>
                            <strong>{c.type.replace("_", " ")}:</strong> {c.summary}
                            {c.type === "correction" ? (
                              <span className="saved-change-diff">
                                {" "}
                                before: “{String(c.before)}” → after: “{String(c.after)}”
                              </span>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn btn--ghost" onClick={() => setChangeDigest(null)}>
                Dismiss updates
              </button>
            </div>
          )}
        </section>
      )}

      {!error && items && savedTab === "queue" && items.length === 0 && (
        <div className="state state--empty">
          <h2>Nothing saved yet</h2>
          <p>Use the Save button on any river card (or import a BiasLens saved JSON bundle) to build your library.</p>
        </div>
      )}
      {!error && items && savedTab === "queue" && items.length > 0 && (
        <>
          <h3 className="saved-list-title">All saved items ({savedIds.length})</h3>
          <ul className="saved-list">
            {items.map((it, i) => {
              const id = savedIds[i] ?? it.id;
              if (!it.ok || !it.story) {
                return (
                  <li key={id} className="saved-item saved-item--missing">
                    <span>
                      <code>{id}</code> — unavailable ({it.error?.code ?? "NOT_FOUND"})
                    </span>
                    <button type="button" className="btn btn--ghost" onClick={() => onRemove(id)}>
                      Remove
                    </button>
                  </li>
                );
              }
              const st = it.story;
              const sc = st.scores ?? {};
              return (
                <li key={id} className="saved-item">
                  <div>
                    <a href={st.url} target="_blank" rel="noopener noreferrer" className="saved-item__headline">
                      {st.title}
                    </a>
                    <div className="health-card__meta">
                      {st.sourceName ?? st.sourceId} · {st.topics?.join(", ") ?? ""} · meme {sc.memeability ?? "?"} · risk {sc.risk ?? "?"} · lean {sc.bias ?? "?"}{" "}
                      <AttributionBadge kind="human" label="Human · saved locally" />
                    </div>
                  </div>
                  <button type="button" className="btn btn--ghost" onClick={() => onRemove(id)} aria-label={`Remove ${st.title} from saved`}>
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <ReaderDataPanel onDownload={download} />
    </section>
    </>
  );
}

export function SourceHealth({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<any>(null);
  const [pipeline, setPipeline] = useState<any>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const [tick, setTick] = useState(0);
  const [corrections, setCorrections] = useState<any[]>([]);
  const [corrType, setCorrType] = useState("");
  const [corrSource, setCorrSource] = useState("");
  useEffect(() => {
    const params = new URLSearchParams({ limit: "100" });
    if (corrType) params.set("type", corrType);
    if (corrSource.trim()) params.set("sourceId", corrSource.trim());
    fetch(`/api/v1/corrections?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((j) => setCorrections(j.items ?? []))
      .catch(() => setCorrections([]));
  }, [corrType, corrSource, tick]);
  useEffect(() => {
    let cancelled = false;
    setError(null);
    Promise.all([
      getJson("/api/v1/sources/health"),
      fetch("/api/v1/health/pipeline").then(async (r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
      .then(([s, p]) => {
        if (cancelled) return;
        setData(s);
        setPipeline(p);
      })
      .catch((e) => {
        if (!cancelled) setError(asLoadError(e));
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  const feeds: any[] = data?.feeds ?? [];
  return (
    <section className="panel" aria-labelledby="source-health-title">
      <div className="panel__head">
        <div>
          <p className="eyebrow">Operator view · source &amp; pipeline health</p>
          <h2 id="source-health-title">Source health dashboard</h2>
        </div>
        <div className="card__actions">
          <button type="button" className="btn btn--ghost" onClick={() => setTick((t) => t + 1)}>
            Refresh
          </button>
          <button type="button" className="btn btn--ghost" onClick={onBack}>
            Back to river
          </button>
        </div>
      </div>
      {error && (
        <Failure what="Outlet health" error={error} onRetry={() => setTick((t) => t + 1)} />
      )}
      {!data && !error && <div className="skeleton skeleton--line" />}
      {data && (
        <>
          <p className="panel__meta">
            Generated {formatClock(data.generatedAt)} · enabled {data.counts.enabled}/{data.counts.total} · ok {data.counts.ok} · degraded {data.counts.degraded} · down {data.counts.down} · stale{" "}
            {data.counts.stale} · pending {data.counts.pending}
          </p>
          <div className="health-grid">
            {feeds.map((f) => (
              <div className={`health-card health-card--${f.status}`} key={f.feedId}>
                <div className="health-card__top">
                  <strong>{f.sourceName}</strong>
                  <span className={`badge health-badge--${f.status}`}>{f.status}</span>
                </div>
                <div className="health-card__meta">{f.feedId} · {f.kind} · every {f.cadenceMinutes}m · priority {f.priority}</div>
                <div className="health-card__meta">
                  Last success: {f.lastSuccessAt ? formatRelativeTime(f.lastSuccessAt) : "never"}
                  {f.lagMinutes !== null ? ` (${f.lagMinutes} min lag)` : ""} · Items: {f.lastItems ?? "—"}
                </div>
                <div className="health-card__meta">
                  Failures: {f.consecutiveFailures}
                  {f.lastErrorAt ? ` · last error ${formatRelativeTime(f.lastErrorAt)} (${f.lastErrorClass ?? "error"})` : ""}
                </div>
                <div className="health-card__meta">
                  Licence: {f.licenceStatus}
                  {f.paywall ? " · paywall" : ""} · {f.enabled ? `next due ${formatClock(f.nextDueAt)}` : "disabled"}
                </div>
                {f.enabled && (f.status === "down" || f.status === "degraded" || f.status === "stale") && (
                  <p className="health-card__help">
                    {f.status === "stale" ? "Nothing new has arrived for longer than usual." : "The last update could not read this feed."} BiasLens tries again at the next update. <a href={`/sources/${encodeURIComponent(f.sourceId)}`}>See its earlier stories</a>
                    {f.lastErrorClass && (
                      <>
                        . Error code: <code>{`${f.feedId} ${f.lastErrorClass}`}</code>
                      </>
                    )}
                  </p>
                )}
                <SourceControls name={f.sourceName} />
              </div>
            ))}
          </div>
          {pipeline && (
            <p className="panel__note">
              Pipeline: {pipeline.mode} · runs recorded {pipeline.counts?.runs ?? 0} · last run {pipeline.lastRunAt ? formatClock(pipeline.lastRunAt) : "none"}
              {pipeline.lastRun ? ` (${pipeline.lastRun.feedsOk} ok, ${pipeline.lastRun.feedsError} error, ${pipeline.lastRun.rawItems} raw → ${pipeline.lastRun.clusters} clusters)` : ""}. Queue: {pipeline.queue?.note}
            </p>
          )}
          <section className="corrections-feed" aria-labelledby="corrections-title">
            <h3 id="corrections-title">Source corrections &amp; retractions ({corrections.length})</h3>
            <p className="panel__meta">Per-source and global correction feed linked to affected clusters (severity, response time, original/corrected headline). Retracted/corrected headlines are badged in the river and cluster dossier.</p>
            <div className="corrections-feed__filters">
              <label className="field">
                <span>Type</span>
                <select value={corrType} onChange={(e) => setCorrType(e.target.value)}>
                  <option value="">All</option>
                  <option value="correction">Corrections</option>
                  <option value="retraction">Retractions</option>
                </select>
              </label>
              <label className="field">
                <span>Source id</span>
                <input type="text" value={corrSource} onChange={(e) => setCorrSource(e.target.value)} placeholder="e.g. bbc-news" />
              </label>
            </div>
            {corrections.length === 0 ? (
              <p className="panel__meta">No corrections or retractions recorded for this filter.</p>
            ) : (
              <ul className="corrections-list">
                {corrections.map((c) => (
                  <li key={c.id} className={`correction-item correction-item--${c.type}`}>
                    <div className="correction-item__head">
                      <span className={`badge badge--${c.type}`}>{c.type === "retraction" ? "Retraction" : "Correction"}</span>
                      <span className={`badge badge--severity-${c.severity}`}>{c.severity}</span>
                      <strong>{c.sourceName ?? c.sourceId}</strong>
                      <small>
                        {formatRelativeTime(c.publishedAt)}
                        {c.responseTimeMinutes !== null ? ` · response ${c.responseTimeMinutes} min` : ""}
                      </small>
                    </div>
                    <p className="correction-item__headline">
                      Original: “{c.originalHeadline}”{c.correctedHeadline ? ` → Corrected: “${c.correctedHeadline}”` : ""}
                    </p>
                    <p>{c.note}</p>
                    <div className="card__actions">
                      {c.links?.cluster && (
                        <a className="btn btn--ghost" href={c.links.cluster} target="_blank" rel="noopener noreferrer">
                          <Icon name="cluster" size={14} /> Affected cluster dossier
                        </a>
                      )}
                      {c.links?.correctionsForCluster && (
                        <a className="btn btn--ghost" href={c.links.correctionsForCluster} target="_blank" rel="noopener noreferrer">
                          Corrections for cluster (JSON)
                        </a>
                      )}
                      {c.sourceUrl && (
                        <a className="btn btn--ghost" href={c.sourceUrl} target="_blank" rel="noopener noreferrer">
                          <Icon name="external" size={14} /> Source notice
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}

export function Methodology({ onBack, onTour }: { onBack: () => void; onTour: (() => void) | null }) {
  const calibration = (() => {
    try {
      const board = JSON.parse(localStorage.getItem("biaslens_queue_board") ?? "{}");
      return memeabilityCalibration(board ?? {});
    } catch {
      return memeabilityCalibration({});
    }
  })();
  return (
    <section className="panel methodology" aria-labelledby="methodology-title">
      <div className="panel__head">
        <div>
          <p className="eyebrow">Methodology hub</p>
          <h2 id="methodology-title">How BiasLens scores and orders stories</h2>
        </div>
        <div className="card__actions">
          {onTour && (
            <button type="button" className="btn btn--ghost" onClick={onTour}>
              Tour a comparison
            </button>
          )}
          <button type="button" className="btn btn--ghost" onClick={onBack}>
            Back to river
          </button>
        </div>
      </div>
      <h3>Bias / lean estimate (signed −100 … +100)</h3>
      <p>
        A directional estimate of how left- or right-leaning the <em>framing</em> of a headline is, not the truth of a claim or anyone's personal politics. It combines a low-confidence outlet seed
        prior (at most 25%) with matched framing cues in the headline/excerpt (e.g. "tax relief" vs "slash benefits"). Every score shows confidence and the matched evidence. With no cues, the
        score stays near zero with low confidence. The seeded outlet table maps Left ≈ −60, Centre 0, Right ≈ +60 and is labelled "seeded estimate" until better multi-source ratings exist.
      </p>
      <p>
        The spectrum uses a colour-blind-safe blue → grey → amber palette with text labels, so you never have to rely on colour. Framing spread shows how far apart outlets covering the same
        story are; high spread means the same facts are being framed very differently.
      </p>
      <h3>Other scores (0–100)</h3>
      <ul>
        <li>
          <strong>Freshness</strong> halves every few hours depending on topic (breaking 6h, politics/sport 12h, tech 18h, evergreen 48h). Missing published times are capped at 50 with low confidence.
        </li>
        <li>
          <strong>Buzz (virality)</strong> rewards multiple independent outlets, recency and headline excitement cues.
        </li>
        <li>
          <strong>Meme potential</strong> blends absurdity, framing contrast, relatability, captionability and sensationalism, capped by risk.
        </li>
        <li>
          <strong>Risk</strong> flags defamation/legal, graphic violence, self-harm, hate targeting, election/health misinformation and sensitive topics. 60–84 is demoted/needs review; 85+ is blocked.
        </li>
      </ul>
      <h3>Ranking and "Why this order?"</h3>
      <p>
        Each preset (Balanced, Breaking, Meme hunt, Lore drop, Shitpost, Wholesome, Safe viral, Deep dive) combines these factors with fixed, versioned weights (shown in "Why this order?" with
        every contribution). Ranking is non-personalised by default. You can tune the sliders; custom weights are clamped and normalised, and safe presets always keep a risk floor. Outlet trust
        that you set is added in your browser, moves stories in your list only, and is named as yours in every explanation.
      </p>
      <h3>Sources, rights and honesty</h3>
      <p>
        BiasLens stores headlines, links and short excerpts (≤280 characters; ≤160 for paywalled/metadata-only sources) from permitted RSS/Atom feeds and official APIs (BBC, Guardian, GDELT in v1).
        It never stores full article text, never bypasses paywalls, and never uses publisher images in memes. Each source carries its licence/ToS/robots record; paywalled or licensed wire sources
        stay disabled until a written licence exists. AI spend is $0 in v1; scoring is deterministic.
      </p>
      <h3 id="memeability">Memeability explainability &amp; calibration</h3>
      <p>
        Meme potential is a transparent composite of five deterministic signals (live config in shared rubrics; scoring version <code>scores-v1</code>, preset profile <code>{PRESET_VERSION}</code>):
      </p>
      <ul>
        <li><strong>Absurdity</strong> — {MEMEABILITY_WEIGHTS.absurdity * 100}% weight: absurdity/weird cues such as unusual animal/record/stunt words in headline/excerpt.</li>
        <li><strong>Framing contrast</strong> — {MEMEABILITY_WEIGHTS.framingContrast * 100}% weight: 3× the cluster framing spread (how differently outlets headline the same story).</li>
        <li><strong>Relatability</strong> — {MEMEABILITY_WEIGHTS.relatability * 100}% weight: everyday-life cues (commute, rent, work, weather, parents, students).</li>
        <li><strong>Captionability</strong> — {MEMEABILITY_WEIGHTS.captionability * 100}% weight: punchy, quotable phrasing and reaction potential.</li>
        <li><strong>Sensationalism</strong> — {MEMEABILITY_WEIGHTS.sensationalism * 100}% weight: sensational language cues (scaled so it helps virality but not outright clickbait).</li>
      </ul>
      <p>
        <strong>Risk modifiers:</strong> risk ≥ {MEMEABILITY_RISK_BLOCK_SCORE} forces meme potential to 0 (never returned for memes); risk {MEMEABILITY_RISK_DEMOTE_SCORE}–{MEMEABILITY_RISK_BLOCK_SCORE - 1} multiplies it by {MEMEABILITY_RISK_DEMOTION} (demoted and needs <code>allowRisky</code>/human review). Confidence starts at 0.35 and rises with absurdity ≥40, cluster spread known, and captionability ≥60 (max 0.85).
      </p>
      <h4>Known failure modes (honest limits)</h4>
      <ul>
        <li>Keyword/cue heuristics miss sarcasm, irony, subtle cultural references and image-only jokes.</li>
        <li>Absurdity cues can over-score tragedy-adjacent phrasing; risk rules catch many but not all cases — human review remains required for risk 60–84.</li>
        <li>Framing contrast depends on multi-outlet clusters; single-source stories use a default spread of 25 and may be under- or over-scored.</li>
        <li>Non-English headlines and regional slang have weaker cue coverage; scores should be read with confidence.</li>
        <li>Memeability estimates "potential" from headline/excerpt metadata only, not whether a specific audience will find it funny.</li>
        <li>Outcome feedback is sparse and self-selected; posted-vs-dropped averages are directional, not causal.</li>
      </ul>
      <p>
        <strong>Recent calibration (local):</strong> {calibration.note} {calibration.postedCount > 0 || calibration.droppedCount > 0 ? `Posted: ${calibration.postedCount} (mean predicted ${calibration.postedAvg ?? "n/a"}); dropped: ${calibration.droppedCount} (mean predicted ${calibration.droppedAvg ?? "n/a"}); delta ${calibration.delta ?? "n/a"}.` : ""} Ranking-level precision@10 and calibration-set evaluation are specified in <code>docs/product/METRICS_ROADMAP_RISK.md</code>.
      </p>
      <h3>Attribution badges</h3>
      <AttributionLegend />
      <h3>Icon set</h3>
      <IconGallery />
      <p className="panel__note">Full docs: docs/product/PRD.md, docs/legal/OUTLET_BIAS_METHODOLOGY.md, docs/legal/SOURCE_AUDIT.md, docs/legal/LICENSING_POSTURE.md in the GitHub repo.</p>
    </section>
  );
}
