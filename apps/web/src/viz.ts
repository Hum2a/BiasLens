/**
 * Pure data-shaping helpers for the Insights visualisations (PRJ-6022..6027).
 * No DOM access: unit-tested in viz.test.ts.
 */
import { LOADED_TERMS } from "@biaslens/shared";
import type { FeedItem } from "./lib";

export const VIZ_COLORS = {
  left: "var(--spectrum-left)",
  mid: "var(--spectrum-mid)",
  right: "var(--spectrum-right)",
  caution: "var(--warn)",
  accent: "var(--accent)",
  ink: "var(--ink)",
  faint: "var(--ink-faint)",
  line: "var(--line)",
  paper: "var(--paper)",
} as const;

export const OPPORTUNITY_THRESHOLDS = { minSpread: 25, minMeme: 60 } as const;

/** Caption included under every chart and in exported PNGs (PRJ-6027). */
export function vizCaption(title: string, sampleSize: number, generatedAt: string): string {
  return `${title} — BiasLens, ${generatedAt} — n=${sampleSize} stories in the current river view. Scores are explainable estimates, not verdicts.`;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * Math.max(0, Math.min(1, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export interface IqrSummary {
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  iqr: number;
}

export function iqrSummary(values: number[]): IqrSummary | null {
  if (values.length === 0) return null;
  const q1 = quantile(values, 0.25)!;
  const med = median(values)!;
  const q3 = quantile(values, 0.75)!;
  return { min: Math.min(...values), q1, median: med, q3, max: Math.max(...values), iqr: q3 - q1 };
}

export interface SpectrumDot {
  sourceId: string;
  sourceName: string;
  bias: number;
  y: number;
  label: string;
  url: string;
}

const DOTS = [-0.3, 0.05, 0.32, -0.16, 0.2, -0.36, 0.14];

/** Outlets with nothing pointing left or right. They get no dot: a dot at 0, or at the group's average, would claim a lean we did not find. */
export function outletsWithoutLean(item: FeedItem): string[] {
  const placed = new Set(spectrumDots(item).map((d) => d.sourceName));
  return [...new Set([item.sourceName, ...(item.otherHeadlines ?? []).map((h) => h.sourceName)])].filter((n) => !placed.has(n));
}

/** Per-cluster strip plot points: one dot per outlet, with deterministic beeswarm y offsets (PRJ-6022). */
export function spectrumDots(item: FeedItem): SpectrumDot[] {
  const bySource = new Map<string, { sourceId: string; sourceName: string; bias: number; url: string }>();
  // The story's own score. `scores.bias` is the average of the whole group.
  const own = item.storyScores?.bias ?? item.scores.bias;
  if (item.storyScores?.leanBasis !== "none") bySource.set("rep", { sourceId: "rep", sourceName: item.sourceName, bias: own, url: item.url });
  for (const h of item.otherHeadlines ?? []) {
    const key = h.sourceId || h.sourceName;
    if (h.sourceName === item.sourceName || typeof h.bias !== "number" || h.leanBasis === "none") continue;
    if (!bySource.has(key)) bySource.set(key, { sourceId: h.sourceId, sourceName: h.sourceName, bias: h.bias, url: h.url });
  }
  const sorted = [...bySource.values()].sort((a, b) => a.bias - b.bias || a.sourceName.localeCompare(b.sourceName));
  return sorted.map((d, i) => ({
    ...d,
    y: DOTS[i % DOTS.length],
    label: `${d.sourceName}: ${d.bias > 0 ? "+" : ""}${d.bias} (${d.bias <= -8 ? "left-leaning" : d.bias >= 8 ? "right-leaning" : "centre-ish"} estimate)`,
  }));
}

export function biasZone(bias: number): "left" | "centre" | "right" {
  return bias <= -8 ? "left" : bias >= 8 ? "right" : "centre";
}

export interface TopicPoint {
  topic: string;
  medianBias: number;
  volume: number;
  memeability: number;
  spread: number;
  quadrant: string;
}

/** Topic-level scatter: x = mean median lean, y = coverage volume, size = mean memeability (PRJ-6023). */
export function topicScatter(items: FeedItem[]): TopicPoint[] {
  const groups = new Map<string, FeedItem[]>();
  for (const it of items) {
    const t = (it.topics?.[0] ?? "general").toLowerCase();
    const list = groups.get(t) ?? [];
    list.push(it);
    groups.set(t, list);
  }
  const avgVolume = items.length / Math.max(1, groups.size);
  const points: TopicPoint[] = [];
  for (const [topic, list] of groups) {
    const medBias = list.reduce((s, x) => s + x.bias.median, 0) / list.length;
    const meme = list.reduce((s, x) => s + x.scores.memeability, 0) / list.length;
    const spread = list.reduce((s, x) => s + x.bias.spread, 0) / list.length;
    const zone = biasZone(medBias);
    const highVolume = list.length >= avgVolume;
    const leanLabel = zone === "left" ? "left-leaning" : zone === "right" ? "right-leaning" : "balanced";
    points.push({
      topic,
      medianBias: Math.round(medBias * 10) / 10,
      volume: list.length,
      memeability: Math.round(meme),
      spread: Math.round(spread),
      quadrant: `${highVolume ? "High" : "Lower"}-volume ${leanLabel} coverage`,
    });
  }
  return points.sort((a, b) => b.volume - a.volume || a.topic.localeCompare(b.topic));
}

export interface HeatCell {
  topic: string;
  loaded: number;
  sample: number;
  rate: number | null;
  examples: { storyId: string; clusterId: string; headline: string }[];
}

export interface HeatRow {
  sourceName: string;
  total: number;
  loaded: number;
  rate: number | null;
  cells: HeatCell[];
}

const LOADED_TERM_SET = new Set(LOADED_TERMS.map((c) => c.term.toLowerCase()));

export function isLoadedLanguage(item: FeedItem): boolean {
  const terms = [item.headline, item.summary, ...(item.otherHeadlines ?? []).map((h) => h.headline)].join(" ").toLowerCase();
  for (const t of LOADED_TERM_SET) {
    if (new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(terms)) return true;
  }
  const signals = item.storyScores?.biasSignals ?? [];
  if (signals.some((s) => s.type !== "attributed_cue" && s.term && LOADED_TERM_SET.has(s.term.toLowerCase()))) return true;
  return false;
}

/** Loaded-language rate heatmap by source × topic with sample sizes and example headlines (PRJ-6024). */
export function languageHeatmap(items: FeedItem[], maxSources = 8, maxTopics = 6): { topics: string[]; rows: HeatRow[] } {
  const topicCounts = new Map<string, number>();
  const sourceCounts = new Map<string, number>();
  const bucket = new Map<string, { sample: number; loaded: number; examples: HeatCell["examples"] }>();
  for (const it of items) {
    const topic = (it.topics?.[0] ?? "general").toLowerCase();
    const src = it.sourceName || "unknown";
    topicCounts.set(topic, (topicCounts.get(topic) ?? 0) + 1);
    sourceCounts.set(src, (sourceCounts.get(src) ?? 0) + 1);
    const key = `${src}\u0000${topic}`;
    const cell = bucket.get(key) ?? { sample: 0, loaded: 0, examples: [] };
    const loaded = isLoadedLanguage(it);
    cell.sample++;
    if (loaded) {
      cell.loaded++;
      if (cell.examples.length < 2) cell.examples.push({ storyId: it.storyId, clusterId: it.clusterId, headline: it.headline });
    }
    bucket.set(key, cell);
  }
  const topics = [...topicCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, maxTopics).map(([t]) => t);
  const sources = [...sourceCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, maxSources).map(([s]) => s);
  const rows: HeatRow[] = sources.map((sourceName) => {
    let total = 0;
    let loaded = 0;
    const cells: HeatCell[] = topics.map((topic) => {
      const b = bucket.get(`${sourceName}\u0000${topic}`);
      const sample = b?.sample ?? 0;
      const loadedN = b?.loaded ?? 0;
      total += sample;
      loaded += loadedN;
      return { topic, sample, loaded: loadedN, rate: sample > 0 ? Math.round((loadedN / sample) * 100) / 100 : null, examples: b?.examples ?? [] };
    });
    return { sourceName, total, loaded, rate: total > 0 ? Math.round((loaded / total) * 100) / 100 : null, cells };
  });
  return { topics, rows };
}

export interface PulseBucket {
  startIso: string;
  hourLabel: string;
  total: number;
  left: number;
  centre: number;
  right: number;
  breaking: number;
  spike: boolean;
}

/** 24-hour river pulse bucketed by local hour (timezone-aware via tzOffsetMinutes east-of-UTC) (PRJ-6025). */
export function riverPulse(items: FeedItem[], nowMs: number, tzOffsetMinutes: number = -new Date(nowMs).getTimezoneOffset()): PulseBucket[] {
  const HOUR = 3_600_000;
  const tzMs = tzOffsetMinutes * 60_000;
  const localNowHourStart = Math.floor((nowMs + tzMs) / HOUR) * HOUR;
  const firstLocal = localNowHourStart - 23 * HOUR;
  const buckets: PulseBucket[] = [];
  const indexByLocalHour = new Map<number, number>();
  for (let i = 0; i < 24; i++) {
    const localHourStart = firstLocal + i * HOUR;
    const startUtcMs = localHourStart - tzMs;
    const hour = new Date(localHourStart).getUTCHours();
    buckets.push({
      startIso: new Date(startUtcMs).toISOString(),
      hourLabel: `${String(hour).padStart(2, "0")}:00`,
      total: 0,
      left: 0,
      centre: 0,
      right: 0,
      breaking: 0,
      spike: false,
    });
    indexByLocalHour.set(localHourStart, i);
  }
  for (const it of items) {
    const raw = it.publishedAt ?? it.computedAt;
    const t = raw ? Date.parse(raw) : NaN;
    if (!Number.isFinite(t)) continue;
    const localHourStart = Math.floor((t + tzMs) / HOUR) * HOUR;
    const idx = indexByLocalHour.get(localHourStart);
    if (idx === undefined) continue;
    const b = buckets[idx];
    b.total++;
    const zone = biasZone(it.bias.median);
    if (zone === "left") b.left++;
    else if (zone === "right") b.right++;
    else b.centre++;
    if (it.lifecycle === "breaking") b.breaking++;
  }
  const totals = buckets.map((b) => b.total);
  const mean = totals.reduce((s, n) => s + n, 0) / totals.length;
  const variance = totals.reduce((s, n) => s + (n - mean) ** 2, 0) / totals.length;
  const threshold = mean + 2 * Math.sqrt(variance);
  for (const b of buckets) {
    b.spike = b.breaking > 0 || (b.total >= 3 && b.total >= threshold && b.total > mean);
  }
  return buckets;
}

export interface OpportunityPoint {
  clusterId: string;
  storyId: string;
  headline: string;
  sourceName: string;
  spread: number;
  memeability: number;
  risk: number;
  flagged: boolean;
  opportunity: boolean;
}

/** Memeability vs spectrum-spread scatter points with risk flags and opportunity zone (PRJ-6026). */
export function opportunityPoints(items: FeedItem[]): OpportunityPoint[] {
  return items
    .map((it) => {
      const flagged = it.scores.risk >= 60;
      return {
        clusterId: it.clusterId,
        storyId: it.storyId,
        headline: it.headline,
        sourceName: it.sourceName,
        spread: it.bias.spread,
        memeability: it.scores.memeability,
        risk: it.scores.risk,
        flagged,
        opportunity: it.bias.spread >= OPPORTUNITY_THRESHOLDS.minSpread && it.scores.memeability >= OPPORTUNITY_THRESHOLDS.minMeme && !flagged,
      };
    })
    .sort((a, b) => Number(b.opportunity) - Number(a.opportunity) || b.spread - a.spread || b.memeability - a.memeability || a.clusterId.localeCompare(b.clusterId));
}

export type ChartKind = "pulse" | "spectrum" | "scatter" | "heatmap" | "opportunity";

export interface ChartCardMeta {
  id: ChartKind;
  title: string;
  question: string;
  emptyMessage: string;
}

export const CHART_META: ChartCardMeta[] = [
  { id: "pulse", title: "River pulse", question: "When did stories land in the last 24h, and how balanced were they?", emptyMessage: "No dated stories in the last 24 hours — the pulse fills in as feeds ingest." },
  { id: "spectrum", title: "Spectrum distribution", question: "How do outlets split across the lean estimate for one cluster?", emptyMessage: "No story here has an outlet with a lean estimate." },
  { id: "scatter", title: "Coverage vs spectrum by topic", question: "Which topics get high-volume one-sided coverage?", emptyMessage: "No topic data yet — ingest stories to plot topics." },
  { id: "heatmap", title: "Loaded-language heatmap", question: "Where does loaded language concentrate by source and topic?", emptyMessage: "Not enough stories to estimate loaded-language rates." },
  { id: "opportunity", title: "Memeability vs spectrum spread", question: "Which high-spread, low-risk clusters are meme opportunities?", emptyMessage: "No stories in the current river to plot." },
];

/** Empty/sparse-data rule: cells need n>=2 for a rate; sample 1 is shown as sparse. */
export function isSparseCell(sample: number): boolean {
  return sample > 0 && sample < 2;
}
