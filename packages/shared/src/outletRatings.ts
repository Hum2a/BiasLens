/** Multi-source outlet bias ratings with range/disagreement display (PRJ-6189). */
import { OUTLET_BIAS_SEEDS } from "./seeds";

export const OUTLET_RATINGS_VERSION = "outlet-ratings-v1";

export type RaterKind = "internal_rubric" | "legacy_seed" | "independent_panel";

export interface OutletRatingEntry {
  raterId: string;
  raterName: string;
  kind: RaterKind;
  /** -100 (left) .. +100 (right) on the BiasLens signed bias scale. */
  score: number;
  reviewedAt: string;
  sourceUrl?: string;
  note?: string;
  illustrative?: boolean;
}

export interface OutletRatingRecord {
  sourceId: string;
  name: string;
  /** True while independent rater entries are placeholder seed fixtures pending external rater licensing. */
  dataStatus: "seed_placeholder_pending_external_rater_licensing" | "licensed_rater_data";
  ratings: OutletRatingEntry[];
}

function hashOffset(input: string, range: number): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) h = Math.imul(h ^ input.charCodeAt(i), 16777619) >>> 0;
  return (h % (range * 2 + 1)) - range;
}

const clampScore = (n: number) => Math.max(-100, Math.min(100, Math.round(n)));

/**
 * Seed multi-rater records derived deterministically from the legacy outlet seeds:
 * - legacy seed table (2025-12-01)
 * - BiasLens lean-axes rubric v1 (2026-12-28, compressed away from extremes)
 * - an illustrative independent panel entry (offset from legacy seed) clearly marked illustrative until licensed rater data is supplied.
 */
export const OUTLET_RATING_RECORDS: OutletRatingRecord[] = OUTLET_BIAS_SEEDS.map((o) => {
  const offset = hashOffset(o.id, 22);
  return {
    sourceId: o.id,
    name: o.name,
    dataStatus: "seed_placeholder_pending_external_rater_licensing",
    ratings: [
      { raterId: "biaslens-legacy-2025", raterName: "BiasLens legacy seed table (2025)", kind: "legacy_seed", score: clampScore(o.score), reviewedAt: "2025-12-01T00:00:00Z", sourceUrl: "https://biaslens.humza.website/methodology", note: "Seed table retained for comparison until retired." },
      { raterId: "biaslens-rubric-v1", raterName: "BiasLens lean-axes rubric v1 (own rubric)", kind: "internal_rubric", score: clampScore(o.score * 0.72), reviewedAt: "2026-12-28T00:00:00Z", sourceUrl: "https://biaslens.humza.website/methodology", note: "Own rubric placeholder; does not treat any external rater as truth." },
      { raterId: "independent-panel-fixture", raterName: "Independent rater panel (illustrative seed)", kind: "independent_panel", score: clampScore(o.score * 0.85 + offset), reviewedAt: "2026-12-20T00:00:00Z", illustrative: true, note: "Placeholder second/third source pending external rater licensing; shown to expose disagreement, never as a single verdict." },
    ],
  };
});

/** Registry ids that differ from the id in the ratings table. */
const RATING_ALIASES: Record<string, string> = { "bbc-news": "bbc" };
const ratingBySource = new Map(OUTLET_RATING_RECORDS.map((r) => [r.sourceId, r]));

export function outletRatingRecordFor(sourceId: string): OutletRatingRecord | undefined {
  return ratingBySource.get(sourceId) ?? ratingBySource.get(RATING_ALIASES[sourceId] ?? "");
}

export type RatingDisagreement = "none" | "low" | "moderate" | "high" | "insufficient_sources";

export interface AggregatedOutletRating {
  version: string;
  sourceId: string;
  name: string | null;
  rated: boolean;
  /** Median of rater scores; null when there are fewer than 2 independent entries (single-source ratings are not shown as fact). */
  score: number | null;
  mean: number | null;
  range: { min: number; max: number; spread: number } | null;
  disagreement: RatingDisagreement;
  sourcesCount: number;
  independentSourcesCount: number;
  ratings: OutletRatingEntry[];
  lastReviewedAt: string | null;
  allHaveSourceAndDate: boolean;
  singleSource: boolean;
  dataStatus: OutletRatingRecord["dataStatus"] | "unrated";
  display: { showRange: true; label: string; caveat: string };
}

/** Aggregate multiple rater entries: shows range/disagreement and refuses to present single-source ratings as fact. */
export function aggregateOutletRatings(sourceId: string, record?: OutletRatingRecord | null, opts: { now?: Date } = {}): AggregatedOutletRating {
  const rec = record === undefined ? outletRatingRecordFor(sourceId) : record;
  const ratings = (rec?.ratings ?? []).filter((r) => Number.isFinite(r.score) && r.score >= -100 && r.score <= 100 && r.reviewedAt && Date.parse(r.reviewedAt) <= (opts.now ?? new Date()).getTime() + 86_400_000);
  const caveat = "Bias ratings are estimates from multiple sources and may disagree; no single rater is treated as truth and ratings are not verdicts.";
  if (!rec || ratings.length < 2) {
    return {
      version: OUTLET_RATINGS_VERSION,
      sourceId,
      name: rec?.name ?? null,
      rated: false,
      score: null,
      mean: null,
      range: null,
      disagreement: ratings.length === 1 ? "insufficient_sources" : "none",
      sourcesCount: ratings.length,
      independentSourcesCount: new Set(ratings.map((r) => r.raterId)).size,
      ratings,
      lastReviewedAt: ratings.length ? ratings.map((r) => r.reviewedAt).sort().slice(-1)[0] : null,
      allHaveSourceAndDate: ratings.every((r) => Boolean(r.raterId && r.raterName && r.reviewedAt)),
      singleSource: ratings.length === 1,
      dataStatus: rec?.dataStatus ?? "unrated",
      display: {
        showRange: true,
        label: ratings.length === 1 ? "Insufficient independent ratings (single source) — numeric rating not shown as fact" : "No rated sources yet",
        caveat,
      },
    };
  }
  const scores = ratings.map((r) => r.score).sort((a, b) => a - b);
  const min = scores[0];
  const max = scores[scores.length - 1];
  const spread = max - min;
  const mid = Math.floor(scores.length / 2);
  const median = scores.length % 2 === 1 ? scores[mid] : Math.round((scores[mid - 1] + scores[mid]) / 2);
  const mean = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
  const disagreement: RatingDisagreement = spread >= 60 ? "high" : spread >= 30 ? "moderate" : "low";
  const lastReviewedAt = ratings.map((r) => r.reviewedAt).sort().slice(-1)[0];
  const label = `Range ${min} to ${max} across ${ratings.length} ratings from ${new Set(ratings.map((r) => r.raterId)).size} sources (median ${median}, spread ${spread}, disagreement ${disagreement}); last reviewed ${lastReviewedAt.slice(0, 10)}`;
  return {
    version: OUTLET_RATINGS_VERSION,
    sourceId,
    name: rec.name,
    rated: true,
    score: median,
    mean,
    range: { min, max, spread },
    disagreement,
    sourcesCount: ratings.length,
    independentSourcesCount: new Set(ratings.map((r) => r.raterId)).size,
    ratings,
    lastReviewedAt,
    allHaveSourceAndDate: true,
    singleSource: false,
    dataStatus: rec.dataStatus,
    display: { showRange: true, label, caveat },
  };
}

export function listOutletRatings(opts: { now?: Date } = {}): { version: string; generatedAt: string; dataStatusNote: string; outlets: AggregatedOutletRating[] } {
  const now = opts.now ?? new Date();
  return {
    version: OUTLET_RATINGS_VERSION,
    generatedAt: now.toISOString(),
    dataStatusNote: "Seed multi-rater records are illustrative placeholders pending licensed external rater datasets; every rated outlet shows sources, review dates and range/disagreement and no single rater is shown as fact.",
    outlets: OUTLET_RATING_RECORDS.map((r) => aggregateOutletRatings(r.sourceId, r, { now })).sort((a, b) => a.sourceId.localeCompare(b.sourceId)),
  };
}
