/**
 * Predictive / future-claim tracking with due dates, owner attribution, due resurfacing
 * feed and outcome-article linking (PRJ-5658). Deterministic/offline; metadata-only.
 */
import { hashText64 } from "./memeDedupe";
import { parseEventDate } from "./timelineUpdates";

export const PREDICTION_TRACKING_VERSION = "prediction-tracking-v1";
export const PREDICTION_OVERDUE_GRACE_DAYS = 7;

export type PredictionStatus = "pending" | "due" | "overdue" | "resolved";
export type PredictionResolution = "happened" | "did_not_happen" | "partial" | "outcome_reported";

export interface PredictionRecord {
  version: string;
  predictionId: string;
  storyId: string;
  clusterId: string;
  claimText: string;
  condition: string;
  owner: string;
  dueDate: string;
  dueBasis: string;
  publishedAt: string;
  status: PredictionStatus;
  resolution: PredictionResolution | null;
  outcomeLinks: string[];
  resolvedAt: string | null;
  provenance: { version: string; rule: string; inputHash: string; confidence: number };
  notes: string[];
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function lastDayOfMonth(year: number, monthIndex0: number): string {
  return isoDate(new Date(Date.UTC(year, monthIndex0 + 1, 0)));
}
const MONTHS: Record<string, number> = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11, jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

/** Parse a resolution due date from claim text; falls back to 30 days after publication. */
export function parseDueDateFromText(text: string, publishedAt: string | Date = new Date()): { dueDate: string; basis: string } {
  const s = String(text ?? "");
  const pub = typeof publishedAt === "string" ? new Date(publishedAt) : publishedAt;
  const pubMs = Number.isFinite(pub.getTime()) ? pub.getTime() : Date.now();
  const iso = s.match(/\b(?:by|before|on or before)\s+(20\d{2}-\d{2}-\d{2})\b/i);
  if (iso && parseEventDate(iso[1])) return { dueDate: parseEventDate(iso[1])!, basis: "explicit_iso_date" };
  const dm = s.match(/\b(?:by|before|on or before)\s+(\d{1,2}\s+[A-Za-z]{3,9}\.?,?\s+20\d{2})\b/i);
  if (dm) {
    const d = parseEventDate(dm[1]);
    if (d) return { dueDate: d, basis: "explicit_day_month" };
  }
  const md = s.match(/\b(?:by|before|on or before)\s+([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+20\d{2})\b/i);
  if (md) {
    const d = parseEventDate(md[1]);
    if (d) return { dueDate: d, basis: "explicit_month_day" };
  }
  const endMonth = s.match(/\bby\s+(?:the\s+end\s+of\s+)?([A-Za-z]{3,9})\.?\s+(20\d{2})\b/i);
  if (endMonth && MONTHS[endMonth[1].toLowerCase()] !== undefined) {
    return { dueDate: lastDayOfMonth(Number(endMonth[2]), MONTHS[endMonth[1].toLowerCase()]), basis: "month_end" };
  }
  const year = s.match(/\bby\s+(?:the\s+end\s+of\s+)?(20\d{2})\b/i);
  if (year) return { dueDate: `${year[1]}-12-31`, basis: "year_end" };
  const q = s.match(/\bby\s+Q([1-4])\s+(20\d{2})\b/i);
  if (q) return { dueDate: lastDayOfMonth(Number(q[2]), Number(q[1]) * 3 - 1), basis: "quarter_end" };
  if (/\bnext week\b/i.test(s)) return { dueDate: isoDate(new Date(pubMs + 7 * 86_400_000)), basis: "relative_next_week" };
  if (/\bnext month\b/i.test(s)) {
    const d = new Date(pubMs);
    return { dueDate: lastDayOfMonth(d.getUTCFullYear(), d.getUTCMonth() + 1), basis: "relative_next_month" };
  }
  if (/\bnext year\b/i.test(s)) return { dueDate: `${new Date(pubMs).getUTCFullYear() + 1}-12-31`, basis: "relative_next_year" };
  const inN = s.match(/\bin\s+(\d{1,3})\s+(day|days|week|weeks|month|months|year|years)\b/i);
  if (inN) {
    const n = Number(inN[1]);
    const unit = inN[2].toLowerCase();
    const mult = unit.startsWith("day") ? 86_400_000 : unit.startsWith("week") ? 7 * 86_400_000 : unit.startsWith("month") ? 30 * 86_400_000 : 365 * 86_400_000;
    return { dueDate: isoDate(new Date(pubMs + n * mult)), basis: `relative_in_${n}_${unit}` };
  }
  return { dueDate: isoDate(new Date(pubMs + 30 * 86_400_000)), basis: "default_30d" };
}

const PREDICTION_CUE = /\b(will|won't|expected to|is set to|are set to|plans? to|is due to|are due to|forecast to|predicts?|projected to|by (?:the end of )?(?:20\d{2}|Q[1-4]|[A-Za-z]{3,9}\s+20\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\s+20\d{2}))\b/i;
const OWNER_RE = /\b([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,2})\s+(?:will|is expected to|is set to|plans to|is due to|expects|predicts|forecasts)\b/;

function splitSentences(text: string): string[] {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function predictionStatusAt(dueDate: string, now: Date, resolved = false): PredictionStatus {
  if (resolved) return "resolved";
  const dueMs = Date.parse(dueDate);
  if (!Number.isFinite(dueMs)) return "pending";
  if (now.getTime() < dueMs) return "pending";
  if (now.getTime() >= dueMs + PREDICTION_OVERDUE_GRACE_DAYS * 86_400_000) return "overdue";
  return "due";
}

/** Extract predictive claims with due dates/conditions/owner from headline/excerpt metadata. */
export function extractPredictions(input: { storyId: string; clusterId: string; headline: string; excerpt?: string | null; publishedAt: string }): PredictionRecord[] {
  const text = `${input.headline ?? ""}. ${input.excerpt ?? ""}`.trim();
  const published = new Date(input.publishedAt);
  const pubIso = Number.isFinite(published.getTime()) ? published.toISOString() : new Date().toISOString();
  const seen = new Set<string>();
  const out: PredictionRecord[] = [];
  for (const sentence of splitSentences(text)) {
    if (!PREDICTION_CUE.test(sentence)) continue;
    if (sentence.length > 600) continue;
    const key = sentence.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const { dueDate, basis } = parseDueDateFromText(sentence, input.publishedAt);
    const ownerMatch = OWNER_RE.exec(sentence);
    const owner = ownerMatch ? ownerMatch[1].trim() : "unspecified";
    const predictionId = `pred_${hashText64(`${input.storyId}|${input.clusterId}|${key}`).slice(0, 16)}`;
    out.push({
      version: PREDICTION_TRACKING_VERSION,
      predictionId,
      storyId: input.storyId,
      clusterId: input.clusterId,
      claimText: sentence.slice(0, 300),
      condition: `Resolve when evidence for/against "${sentence.slice(0, 160)}" appears after ${pubIso.slice(0, 10)}.`,
      owner,
      dueDate,
      dueBasis: basis,
      publishedAt: pubIso,
      status: "pending",
      resolution: null,
      outcomeLinks: [],
      resolvedAt: null,
      provenance: { version: PREDICTION_TRACKING_VERSION, rule: "predictive cue + resolution date parse (explicit/relative/default 30d) + owner pattern", inputHash: hashText64(`${input.storyId}|${key}`).slice(0, 16), confidence: owner === "unspecified" ? 0.55 : 0.8 },
      notes: ["Prediction resurfacing is scheduled from dueDate; outcomes link when coverage appears.", "Unresolved predictions do not assert truth."],
    });
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.predictionId.localeCompare(b.predictionId));
}

export function refreshPredictionStatuses(predictions: PredictionRecord[], now: Date = new Date()): PredictionRecord[] {
  return predictions.map((p) => ({ ...p, status: p.status === "resolved" ? "resolved" : predictionStatusAt(p.dueDate, now, false) }));
}

export interface PredictionFeed {
  version: string;
  generatedAt: string;
  counts: { total: number; due: number; overdue: number; pending: number; resolved: number; resurfaced: number };
  items: (PredictionRecord & { dueInDays: number })[];
  resolved: PredictionRecord[];
  notes: string[];
}

/** Feeds due/overdue unresolved predictions (resurfaced) with due dates and outcome links. */
export function buildPredictionFeed(predictions: PredictionRecord[], now: Date = new Date()): PredictionFeed {
  const refreshed = refreshPredictionStatuses(predictions, now);
  const dueItems = refreshed
    .filter((p) => p.status === "due" || p.status === "overdue")
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.predictionId.localeCompare(b.predictionId))
    .map((p) => ({ ...p, dueInDays: Math.round(((Date.parse(p.dueDate) + 86_400_000 - now.getTime()) / 86_400_000) * 100) / 100 }));
  return {
    version: PREDICTION_TRACKING_VERSION,
    generatedAt: now.toISOString(),
    counts: {
      total: refreshed.length,
      due: refreshed.filter((p) => p.status === "due").length,
      overdue: refreshed.filter((p) => p.status === "overdue").length,
      pending: refreshed.filter((p) => p.status === "pending").length,
      resolved: refreshed.filter((p) => p.status === "resolved").length,
      resurfaced: dueItems.length,
    },
    items: dueItems,
    resolved: refreshed.filter((p) => p.status === "resolved"),
    notes: ["Due/overdue predictions resurface in the feed automatically on schedule.", "Resolved predictions keep outcome article links."],
  };
}

export interface OutcomeArticleInput {
  outcomeId: string;
  storyId?: string | null;
  clusterId?: string | null;
  text: string;
  publishedAt: string;
  resolution?: PredictionResolution;
}

/** Link resolved outcome articles to due/pending predictions; returns updated predictions + links. */
export function linkPredictionOutcomes(predictions: PredictionRecord[], outcomes: OutcomeArticleInput[], now: Date = new Date()): { predictions: PredictionRecord[]; links: { predictionId: string; outcomeId: string; matchedBy: string; resolution: PredictionResolution }[] } {
  const refreshed = refreshPredictionStatuses(predictions, now);
  const links: { predictionId: string; outcomeId: string; matchedBy: string; resolution: PredictionResolution }[] = [];
  const tokenSet = (s: string) => new Set(String(s).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 3));
  const overlap = (a: string, b: string) => {
    const A = tokenSet(a);
    const B = tokenSet(b);
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const x of A) if (B.has(x)) inter++;
    return inter / (A.size + B.size - inter);
  };
  const updated = refreshed.map((p) => {
    if (p.status === "resolved") return p;
    let best: { outcome: OutcomeArticleInput; matchedBy: string; score: number } | null = null;
    for (const o of outcomes) {
      if (Date.parse(o.publishedAt) < Date.parse(p.publishedAt)) continue;
      let matchedBy = "";
      let score = 0;
      if (o.storyId && o.storyId === p.storyId) { matchedBy = "story_id"; score = 1; }
      else if (o.clusterId && o.clusterId === p.clusterId) { matchedBy = "cluster_id"; score = 0.9; }
      else {
        const ov = overlap(p.claimText, o.text);
        if (ov >= 0.45) { matchedBy = "text_overlap"; score = ov; }
      }
      if (matchedBy && (!best || score > best.score)) best = { outcome: o, matchedBy, score };
    }
    if (!best) return p;
    const resolution: PredictionResolution = best.outcome.resolution ?? "outcome_reported";
    links.push({ predictionId: p.predictionId, outcomeId: best.outcome.outcomeId, matchedBy: best.matchedBy, resolution });
    return { ...p, status: "resolved" as const, resolution, outcomeLinks: [...new Set([...p.outcomeLinks, best.outcome.outcomeId])], resolvedAt: new Date(best.outcome.publishedAt).toISOString() };
  });
  return { predictions: updated, links };
}
