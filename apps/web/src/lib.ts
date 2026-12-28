/** Pure helpers for the reader UI (unit-tested without a DOM). */

export interface FeedItem {
  rank: number;
  clusterId: string;
  storyId: string;
  headline: string;
  sourceName: string;
  url: string;
  publishedAt: string | null;
  preset: string;
  composite: number;
  scores: {
    bias: number;
    biasConfidence: number;
    biasSpread: number;
    virality: number;
    memeability: number;
    freshness: number;
    risk: number;
    diversity: number;
  };
  explanation: string;
  contributions: { factor: string; raw: number; normalised: number; weight: number; contribution: number }[];
  riskAdjustment: { included: boolean; multiplier: number; reason?: string };
  computedAt: string;
  presetVersion: string;
  weights: Record<string, number>;
  memberCount: number;
  lifecycle: "breaking" | "developing" | "settled" | "archived" | "takedown" | "quarantined";
  topics: string[];
  summary: string;
  confidence: number;
  bias: { median: number; min: number; max: number; spread: number; bySource: Record<string, number> };
  otherHeadlines: { storyId: string; sourceId: string; sourceName: string; headline: string; url: string; publishedAt: string | null; bias: number | null }[];
  storyScores: {
    biasSignals: { type: string; term?: string; direction?: number; weight?: number; evidence?: string }[];
    riskFlags: { type: string; term?: string; weight?: number }[];
    sensitiveness: number;
  } | null;
  rights: { licenceStatus: string; excerptLimit: number; imageRights: string; paywall: boolean; attributionText?: string } | null;
  attribution: string;
}

export interface RecoverySuggestion {
  clusterId: string | null;
  storyId: string;
  headline: string;
  sourceName: string;
}

export interface FeedRecovery {
  suggestions: RecoverySuggestion[];
  fallbackRecent?: boolean;
}

export interface FeedResponse {
  preset: string;
  weights: Record<string, number>;
  presetVersion: string;
  generatedAt: string;
  excludedCount: number;
  items: FeedItem[];
  recovery?: FeedRecovery;
}

export interface HealthResponse {
  status: string;
  freshness: { latestFetchedAt: string | null; lagMinutes: number | null; stale: boolean; targetMinutes: number };
  counts: { stories: number; clusters: number; activeClaims: number };
  killSwitches: { ingestionEnabled: boolean; mcpWritesEnabled: boolean; blockedPresets: string[] };
}

export const PRESETS: { id: string; label: string; description: string }[] = [
  { id: "balanced", label: "Balanced", description: "Fresh, spread across sources, a little meme potential, low risk." },
  { id: "breaking", label: "Breaking", description: "Newest stories with fastest pickup." },
  { id: "meme-hunt", label: "Meme hunt", description: "Best stories to turn into a meme right now." },
  { id: "lore-drop", label: "Lore drop", description: "Fandom and deep-cut lore potential." },
  { id: "shitpost", label: "Shitpost", description: "Absurd, fast and chaotic — risk-capped." },
  { id: "wholesome", label: "Wholesome", description: "Uplifting stories with low risk." },
  { id: "safe-viral", label: "Safe viral", description: "Viral and memeable but aggressively risk-capped." },
  { id: "deep-dive", label: "Deep dive", description: "Wide, diverse coverage to compare across outlets." },
];

export const SLIDER_FACTORS = [
  { id: "freshness", label: "Freshness" },
  { id: "virality", label: "Buzz" },
  { id: "memeability", label: "Meme potential" },
  { id: "diversity", label: "Source diversity" },
  { id: "riskInverse", label: "Low risk" },
] as const;

export function formatRelativeTime(iso: string | null | undefined, nowMs: number = Date.now()): string {
  if (!iso) return "time unknown";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "time unknown";
  const diff = Math.max(0, nowMs - t);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function formatClock(iso: string | null | undefined): string {
  if (!iso) return "unknown";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown";
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** Map signed bias (-100..100) to 0..100 position on the spectrum. */
export function biasToPercent(score: number): number {
  return Math.max(0, Math.min(100, ((score + 100) / 200) * 100));
}

export function biasPlainLabel(score: number): string {
  const abs = Math.abs(score);
  if (abs < 8) return "near centre";
  const dir = score < 0 ? "left-leaning" : "right-leaning";
  if (abs < 25) return `slightly ${dir}`;
  if (abs < 55) return `moderately ${dir}`;
  return `strongly ${dir}`;
}

export function confidenceLabel(c: number): string {
  if (c < 0.35) return "low confidence — seeded estimate";
  if (c < 0.65) return "medium confidence";
  return "higher confidence";
}

export function riskTier(risk: number): { label: string; level: "low" | "medium" | "high" | "blocked" } {
  if (risk >= 85) return { label: "Blocked", level: "blocked" };
  if (risk >= 60) return { label: "Needs review", level: "high" };
  if (risk >= 30) return { label: "Caution", level: "medium" };
  return { label: "Low risk", level: "low" };
}

export function lifecycleLabel(lifecycle: string): string {
  switch (lifecycle) {
    case "breaking":
      return "Breaking";
    case "developing":
      return "Developing";
    case "settled":
      return "Settled";
    case "archived":
      return "Archived";
    case "takedown":
      return "Removed";
    case "quarantined":
      return "Quarantined";
    default:
      return lifecycle;
  }
}

export function biasSpectrumAria(item: Pick<FeedItem, "sourceName" | "scores">): string {
  const { bias, biasConfidence, biasSpread } = item.scores;
  const dir = bias < 0 ? "left" : bias > 0 ? "right" : "centre";
  return `Lean estimate for ${item.sourceName}: ${Math.abs(Math.abs(bias))} out of 100 toward the ${dir} (${biasPlainLabel(bias)}), ${confidenceLabel(biasConfidence)}. Framing spread ${biasSpread} of 100. Estimate only, not a verdict.`;
}

export function sliderDefaults(weights: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of SLIDER_FACTORS) out[f.id] = Math.round((weights[f.id] ?? 0) * 100);
  return out;
}

/** Turn slider percentages into weights object; includes any preset-only factors at their preset values. */
export function slidersToWeights(presetWeights: Record<string, number>, sliders: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = { ...presetWeights };
  for (const f of SLIDER_FACTORS) {
    if (typeof sliders[f.id] === "number") out[f.id] = Math.max(0, Math.min(100, sliders[f.id])) / 100;
  }
  return out;
}

export function buildFeedQuery(opts: {
  preset: string;
  q?: string;
  topic?: string;
  sourceId?: string;
  minMeme?: number;
  hideRisky?: boolean;
  weights?: Record<string, number> | null;
}): string {
  const p = new URLSearchParams();
  p.set("preset", opts.preset);
  if (opts.q?.trim()) p.set("q", opts.q.trim());
  if (opts.topic) p.set("topic", opts.topic);
  if (opts.sourceId) p.set("sourceId", opts.sourceId);
  if (opts.minMeme && opts.minMeme > 0) p.set("minMeme", String(opts.minMeme));
  if (opts.hideRisky) p.set("maxRisk", "59");
  if (opts.weights) p.set("weights", JSON.stringify(opts.weights));
  return p.toString();
}

/** Locale-aware number formatting (PRJ-6232). */
export function formatNumber(value: number, locale?: string, options?: Intl.NumberFormatOptions): string {
  try {
    return new Intl.NumberFormat(locale, options).format(value);
  } catch {
    return String(value);
  }
}

const RTL_LANGS = new Set(["ar", "he", "fa", "ur", "ps", "yi", "dv", "ku", "ckb"]);

/** Text direction for a BCP-47 language tag (RTL readiness, PRJ-6232). */
export function localeDirection(locale: string | undefined | null): "rtl" | "ltr" {
  const base = (locale ?? "en").toLowerCase().split("-")[0];
  return RTL_LANGS.has(base) ? "rtl" : "ltr";
}

/** Keyboard river navigation step (PRJ-5941): wraps at ends, clamps when list is empty. */
export function nextFocusIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return delta > 0 ? 0 : count - 1;
  return (current + delta + count) % count;
}

export const DENSITY_MODES = ["scan", "standard", "deep-read"] as const;
export type RiverDensity = (typeof DENSITY_MODES)[number];

export interface FeedDiff {
  newItems: FeedItem[];
  updatedItems: FeedItem[];
  totalChanged: number;
}

/** Diff feeds for live updates/catch-up digest (PRJ-5937, PRJ-5940) without touching the reader's scroll. */
export function diffFeedItems(current: FeedItem[], next: FeedItem[]): FeedDiff {
  const prev = new Map(current.map((i) => [i.clusterId, i]));
  const newItems: FeedItem[] = [];
  const updatedItems: FeedItem[] = [];
  for (const item of next) {
    const old = prev.get(item.clusterId);
    if (!old) {
      newItems.push(item);
      continue;
    }
    const changed =
      old.composite !== item.composite ||
      old.headline !== item.headline ||
      old.otherHeadlines.length !== item.otherHeadlines.length ||
      JSON.stringify(old.scores) !== JSON.stringify(item.scores) ||
      old.lifecycle !== item.lifecycle;
    if (changed) updatedItems.push(item);
  }
  return { newItems, updatedItems, totalChanged: newItems.length + updatedItems.length };
}

/** Blind comparison label for an outlet in the compare table (PRJ-5955). */
export function maskOutletName(index: number): string {
  return `Outlet ${String.fromCharCode(65 + (index % 26))}`;
}

/** Text size preference steps (PRJ-6021); root font-size scales in CSS, rem layout reflows. */
export const TEXT_SIZES = ["normal", "large", "xlarge", "xxlarge"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const TEXT_SIZE_LABELS: Record<TextSize, string> = {
  normal: "100%",
  large: "112.5%",
  xlarge: "125%",
  xxlarge: "150%",
};

export function isTextSize(v: string | null | undefined): v is TextSize {
  return typeof v === "string" && (TEXT_SIZES as readonly string[]).includes(v);
}

/** Step text size up (+1) or down (-1), clamped to the allowed steps. */
export function textSizeStep(current: TextSize, dir: 1 | -1): TextSize {
  const i = TEXT_SIZES.indexOf(current);
  return TEXT_SIZES[Math.max(0, Math.min(TEXT_SIZES.length - 1, i + dir))];
}

export const GROUP_BY_MODES = ["none", "time", "cluster", "source", "topic"] as const;
export type GroupByMode = (typeof GROUP_BY_MODES)[number];

export interface FeedGroup {
  key: string;
  label: string;
  items: FeedItem[];
}

/** Group river cards by time, cluster, source or topic (PRJ-5942). "none" handled by caller. */
export function groupFeedItems(items: FeedItem[], mode: GroupByMode, nowMs: number = Date.now()): FeedGroup[] {
  if (mode === "none") return [{ key: "all", label: "", items }];
  if (mode === "time") {
    const buckets: Record<string, FeedItem[]> = { hour: [], today: [], week: [], old: [] };
    for (const it of items) {
      const t = it.publishedAt ? Date.parse(it.publishedAt) : NaN;
      if (!Number.isFinite(t)) {
        buckets.old.push(it);
        continue;
      }
      const age = Math.max(0, nowMs - t);
      if (age < 3600_000) buckets.hour.push(it);
      else if (age < 24 * 3600_000) buckets.today.push(it);
      else if (age < 7 * 86400_000) buckets.week.push(it);
      else buckets.old.push(it);
    }
    return [
      { key: "last-hour", label: "Last hour", items: buckets.hour },
      { key: "today", label: "Today", items: buckets.today },
      { key: "this-week", label: "This week", items: buckets.week },
      { key: "older", label: "Older / time unknown", items: buckets.old },
    ].filter((g) => g.items.length > 0);
  }
  const map = new Map<string, { label: string; items: FeedItem[] }>();
  for (const it of items) {
    let key: string;
    let label: string;
    if (mode === "cluster") {
      key = it.clusterId;
      label = it.headline;
    } else if (mode === "source") {
      key = it.sourceName;
      label = it.sourceName;
    } else {
      key = (it.topics[0] ?? "general").toLowerCase();
      label = key.charAt(0).toUpperCase() + key.slice(1);
    }
    const entry = map.get(key) ?? { label, items: [] };
    entry.items.push(it);
    map.set(key, entry);
  }
  const groups = [...map.entries()].map(([key, v]) => ({ key, label: v.label, items: v.items }));
  if (mode === "cluster") return groups;
  return groups.sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label));
}

/** Chronological purity mode (PRJ-5965): strict recency, no ranking applied. Undated items go last. */
export function chronologicalSort(items: FeedItem[]): FeedItem[] {
  return [...items].sort((a, b) => {
    const ta = a.publishedAt ? Date.parse(a.publishedAt) : NaN;
    const tb = b.publishedAt ? Date.parse(b.publishedAt) : NaN;
    const fa = Number.isFinite(ta);
    const fb = Number.isFinite(tb);
    if (fa && fb && tb !== ta) return tb - ta;
    if (fa !== fb) return fa ? -1 : 1;
    return a.rank - b.rank || a.clusterId.localeCompare(b.clusterId);
  });
}

export interface DiversityWarning {
  topSource: string;
  share: number;
  uniqueSources: number;
  message: string;
}

/** Anti-bubble guardrail (PRJ-5962): warn when view is dominated by one outlet or too few outlets. */
export function diversityWarning(items: FeedItem[], opts: { minSources?: number; maxShare?: number } = {}): DiversityWarning | null {
  if (items.length < 3) return null;
  const minSources = opts.minSources ?? 3;
  const maxShare = opts.maxShare ?? 0.5;
  const counts = new Map<string, number>();
  for (const it of items) counts.set(it.sourceName, (counts.get(it.sourceName) ?? 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const [topSource, topCount] = sorted[0];
  const share = topCount / items.length;
  if (sorted.length < minSources || share > maxShare) {
    const pct = Math.round(share * 100);
    const message =
      sorted.length < minSources
        ? `Only ${sorted.length} outlet${sorted.length === 1 ? "" : "s"} in this view (${topSource} has ${pct}%). Try clearing source filters or the Deep dive preset for wider coverage.`
        : `${pct}% of stories in this view come from ${topSource}. Try the Deep dive preset or clear source filters for a wider mix.`;
    return { topSource, share, uniqueSources: sorted.length, message };
  }
  return null;
}

export function uniqueFrom<T>(items: T[], key: (x: T) => string | undefined | null): string[] {
  const set = new Set<string>();
  for (const it of items) {
    const v = key(it);
    if (v) set.add(v);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}
