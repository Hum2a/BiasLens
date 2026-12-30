/** Ranking sliders with a before/after preview, and each reader's own outlet trust (PRJ-5961, PRJ-5963, PRJ-5964). */
import { useEffect, useState } from "react";
import { getJson, asLoadError, Failure, type LoadError } from "./load";
import { SLIDER_FACTORS, slidersToWeights, type FeedItem } from "./lib";
import { applyTrust, compareRankings, rankingLink, type RankingMove } from "./rankingProfiles";
import { TRUST_LIMIT, TRUST_STEP } from "./sourcePrefs";

const TOP = 10;

function MoveList({ title, rows }: { title: string; rows: RankingMove[] }) {
  return (
    <div>
      <h4>{title}</h4>
      <ol>
        {rows.map((r) => (
          <li key={r.clusterId} className={r.moved === 0 ? undefined : "is-moved"}>
            {r.headline} <small>({r.sourceName})</small> <strong className="move">{r.text}</strong>
          </li>
        ))}
      </ol>
    </div>
  );
}

export interface RankingTunerProps {
  preset: string;
  presetWeights: Record<string, number>;
  /** The slider positions now in use. */
  applied: Record<string, number>;
  /** The full weights now in use, for the link. */
  weights: Record<string, number>;
  custom: boolean;
  /** The reader's list as it is now, before outlet trust. */
  current: FeedItem[];
  trust: Record<string, number>;
  buildQuery: (weights: Record<string, number>) => string;
  onApply: (sliders: Record<string, number>) => void;
  onReset: () => void;
}

/** Moving a slider only changes the preview. The list and saved views stay as they are until "Use this ranking". */
export function RankingTuner({ preset, presetWeights, applied, weights, custom, current, trust, buildQuery, onApply, onReset }: RankingTunerProps) {
  const [draft, setDraft] = useState(applied);
  const [preview, setPreview] = useState<{ query: string; items: FeedItem[] } | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const [tick, setTick] = useState(0);
  const [link, setLink] = useState<{ url: string; copied: boolean } | null>(null);
  const appliedKey = JSON.stringify([preset, applied]);
  useEffect(() => {
    setDraft(applied);
    setPreview(null);
    setError(null);
    setLink(null);
  }, [appliedKey]);

  const changed = SLIDER_FACTORS.some((f) => (draft[f.id] ?? 0) !== (applied[f.id] ?? 0));
  const query = changed ? buildQuery(slidersToWeights(presetWeights, draft)) : null;
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const t = setTimeout(() => {
      setError(null);
      getJson<{ items: FeedItem[] }>(`/api/v1/feed?${query}`, { signal: controller.signal })
        .then((j) => setPreview({ query, items: j.items }))
        .catch((e) => {
          if (!controller.signal.aborted) setError(asLoadError(e));
        });
    }, 400);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [query, tick]);

  const ready = preview !== null && preview.query === query;
  const moves = preview && changed ? compareRankings(applyTrust(current, trust), applyTrust(preview.items, trust), TOP) : null;
  const copyLink = async () => {
    const url = rankingLink(window.location.origin, preset, weights);
    let copied = false;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      /* the link is shown to copy by hand */
    }
    setLink({ url, copied });
  };

  return (
    <>
      <div className="tuner__grid">
        {SLIDER_FACTORS.map((f) => (
          <label className="field" key={f.id}>
            <span>
              {f.label}: {draft[f.id] ?? 0}%
            </span>
            <input type="range" min={0} max={100} step={5} value={draft[f.id] ?? 0} onChange={(e) => setDraft({ ...draft, [f.id]: Number(e.target.value) })} />
          </label>
        ))}
      </div>
      <p className="panel__note">Moving a slider shows a preview first. Your list and saved views stay the same until you choose "Use this ranking". Presets marked safe always keep some weight on low risk.</p>
      {changed && (
        <section className="rank-preview" aria-label="Ranking preview">
          <p role="status">
            {error ? "" : !ready || !moves ? "Working out the new order…" : moves.changed === 0 ? `The top ${TOP} would stay the same.` : `${moves.changed} of the top ${moves.after.length} would change.`}
          </p>
          {error && <Failure what="The preview" error={error} onRetry={() => setTick((n) => n + 1)} />}
          {moves && !error && (
            <div className="rank-preview__lists" aria-busy={!ready}>
              <MoveList title="Now" rows={moves.before} />
              <MoveList title="With these weights" rows={moves.after} />
            </div>
          )}
          <div className="card__actions">
            <button type="button" className="btn btn--primary" onClick={() => onApply(draft)}>
              Use this ranking
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setDraft(applied)}>
              Discard
            </button>
          </div>
        </section>
      )}
      <div className="card__actions">
        <button type="button" className="btn btn--ghost" onClick={onReset} disabled={!custom}>
          Reset to preset weights
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => void copyLink()}>
          Copy a link to this ranking
        </button>
      </div>
      {link && (
        <p className="panel__note" role="status">
          {link.copied ? "Copied. " : "Copy this link: "}
          The link holds the preset and its weights only, nothing about you. <code className="rank-link">{link.url}</code>
        </p>
      )}
    </>
  );
}

export interface TrustOutlet {
  id: string;
  name: string;
  trustTier?: number;
  ownership?: string;
  active?: boolean;
}

/** BiasLens's own rating for each outlet beside the reader's setting, which is always labelled as theirs. */
export function OutletTrust({ outlets, trust, onTrust, onMethodology }: { outlets: TrustOutlet[]; trust: Record<string, number>; onTrust: (name: string, value: number | null) => void; onMethodology: () => void }) {
  const set = Object.keys(trust).length;
  const shown = outlets.filter((o) => o.active !== false || trust[o.name]);
  return (
    <details className="tuner" id="outlet-trust">
      <summary>Outlet trust{set > 0 && ` (${set} set by you)`}</summary>
      <p className="panel__note">
        <strong>BiasLens's rating</strong> runs from 1 (highest) to 5. We set it by hand from who owns the outlet and what kind of publisher it is. It is not measured from corrections yet; those are listed on each outlet's page. It changes the order in "Deep dive" only, and helps choose which
        outlet's headline leads a group. <strong>Your setting</strong> adds or takes away points for stories led by that outlet, in your list only. It stays in this browser.{" "}
        <button type="button" className="link-btn" onClick={onMethodology}>
          How scores work
        </button>
      </p>
      <ul className="trust-list">
        {shown.map((o) => {
          const points = trust[o.name] ?? 0;
          return (
            <li key={o.id}>
              <span>
                <a href={`/sources/${encodeURIComponent(o.id)}`}>{o.name}</a>
                <small>
                  BiasLens's rating: {o.trustTier ?? "?"} of 5{o.ownership ? ` · ${o.ownership}` : ""}
                </small>
              </span>
              <label>
                <span>
                  Yours: {points > 0 ? `+${points}` : points < 0 ? `−${-points}` : "not set"}
                </span>
                <input
                  type="range"
                  min={-TRUST_LIMIT}
                  max={TRUST_LIMIT}
                  step={TRUST_STEP}
                  value={points}
                  aria-label={`Your trust in ${o.name}`}
                  aria-valuetext={points === 0 ? "not set" : `${points > 0 ? "plus" : "minus"} ${Math.abs(points)} points`}
                  onChange={(e) => onTrust(o.name, Number(e.target.value) || null)}
                />
              </label>
              <button type="button" className="btn btn--ghost" disabled={points === 0} aria-label={`Reset your trust in ${o.name}`} onClick={() => onTrust(o.name, null)}>
                Reset
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
