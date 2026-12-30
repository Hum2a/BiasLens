/** Pure helpers for the reader UI (unit-tested without a DOM). */
import { PREVIOUS_RANKING_PROFILE } from "@biaslens/shared";

/** Previous ranking profile weights for a preset (PRJ-5966 opt-out), or null when unchanged. */
export function previousProfileWeights(preset: string): Record<string, number> | null {
  const w = PREVIOUS_RANKING_PROFILE.weightsByPreset[preset as keyof typeof PREVIOUS_RANKING_PROFILE.weightsByPreset];
  return w ? { ...w } : null;
}

export interface ExplainedLabel {
  id: string;
  label: string;
  explanation: string;
  severity: "info" | "caution" | "warning";
  citedSignals: { type: string; value?: number; evidence?: string }[];
  links: { label: string; url: string }[];
  labelVersion?: string;
}

export interface FeedItem {
  rank: number;
  clusterId: string;
  storyId: string;
  headline: string;
  /** Missing in copies saved by an older version. */
  language?: string | null;
  sourceName: string;
  url: string;
  publishedAt: string | null;
  preset: string;
  composite: number;
  scores: {
    bias: number;
    biasConfidence: number;
    biasSpread: number;
    /** Missing in copies saved by an older version. */
    leanBasis?: LeanBasis;
    virality: number;
    memeability: number;
    freshness: number;
    risk: number;
    diversity: number;
  };
  explanation: string;
  contributions: { factor: string; raw: number; normalised: number; weight: number; contribution: number }[];
  riskAdjustment: { included: boolean; multiplier: number; reason?: string };
  /** Added in the browser from the reader's own outlet trust; never comes from BiasLens. */
  yourTrust?: { points: number; rankBefore: number };
  computedAt: string;
  presetVersion: string;
  weights: Record<string, number>;
  memberCount: number;
  lifecycle: "breaking" | "developing" | "settled" | "archived" | "takedown" | "quarantined";
  topics: string[];
  summary: string | null;
  summaryStale?: boolean;
  summaryAsOf?: string | null;
  summaryVersion?: string;
  summaryFallback?: string | null;
  labels?: ExplainedLabel[];
  confidence: number;
  bias: { median: number; min: number; max: number; spread: number; bySource: Record<string, number> };
  otherHeadlines: { language?: string; storyId: string; sourceId: string; sourceName: string; headline: string; url: string; publishedAt: string | null; bias: number | null; leanBasis?: LeanBasis }[];
  storyScores: {
    bias?: number;
    leanBasis?: LeanBasis;
    biasSignals: { type: string; term?: string; direction?: number; weight?: number; evidence?: string }[];
    riskFlags: { type: string; term?: string; weight?: number }[];
    sensitiveness: number;
  } | null;
  rights: { licenceStatus: string; excerptLimit: number; imageRights: string; paywall: boolean; attributionText?: string } | null;
  attribution: string;
  /** Search match explanation when a text query is active (PRJ-5986). */
  match?: { terms: string[]; fields: { field: string; terms: string[] }[]; score: number } | null;
  /** Source corrections/retractions attached to this cluster (PRJ-5980). */
  /** Set only while election mode is on (PRJ-6185). */
  electionNotice?: { topic: string; label: string } | null;
  correctionBadge?: "retracted" | "corrected" | null;
  corrections?: {
    id: string;
    type: "correction" | "retraction";
    severity: "minor" | "major" | "critical";
    originalHeadline: string;
    correctedHeadline: string | null;
    note: string;
    publishedAt: string;
    responseTimeMinutes: number | null;
    sourceName?: string;
    links?: { cluster: string | null; correctionsForCluster: string | null; self: string };
  }[];
}

/* ---------- Reading queue (PRJ-5993) ---------- */

export interface ReadingQueueStats {
  total: number;
  read: number;
  unread: number;
  percent: number;
  estimatedMinutes: number;
  resumeId: string | null;
}

/** Queue order follows saved ids: keep persisted order for still-saved ids, drop stale, append new saves. */
export function normalizeReadingQueue(savedIds: string[], order: string[]): string[] {
  const saved = new Set(savedIds);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of order) {
    if (saved.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  for (const id of savedIds) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** Move an item up (-1) or down (+1) in the reading queue; out-of-range moves are no-ops. */
export function reorderReadingQueue(queue: string[], id: string, direction: -1 | 1): string[] {
  const i = queue.indexOf(id);
  if (i < 0) return [...queue];
  const j = i + direction;
  if (j < 0 || j >= queue.length) return [...queue];
  const next = [...queue];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export function readingQueueStats(queue: string[], readIds: string[], minutesPerUnread = 1.5): ReadingQueueStats {
  const readSet = new Set(readIds);
  const total = queue.length;
  const read = queue.filter((id) => readSet.has(id)).length;
  const unread = total - read;
  return {
    total,
    read,
    unread,
    percent: total > 0 ? Math.round((read / total) * 100) : 0,
    estimatedMinutes: Math.ceil(unread * minutesPerUnread),
    resumeId: queue.find((id) => !readSet.has(id)) ?? null,
  };
}

/* ---------- Saved searches + alert opt-in (PRJ-5985) ---------- */

export type AlertFrequency = "daily" | "weekly";
export const ALERT_INTERVALS_MS: Record<AlertFrequency, number> = { daily: 86_400_000, weekly: 7 * 86_400_000 };
export const ALERT_FREQUENCIES: AlertFrequency[] = ["daily", "weekly"];

export interface SavedSearch {
  id: string;
  name: string;
  createdAt: string;
  preset: string;
  q: string;
  topic: string;
  sourceId: string;
  minMeme: number;
  hideRisky: boolean;
  sort: string;
  groupBy: GroupByMode;
  chronological: boolean;
  weights: Record<string, number> | null;
  alerts: { enabled: boolean; frequency: AlertFrequency; lastRunAt: string | null };
}

export interface SavedSearchInput {
  preset: string;
  q: string;
  topic: string;
  sourceId: string;
  minMeme: number;
  hideRisky: boolean;
  sort: string;
  groupBy: GroupByMode;
  chronological: boolean;
  weights?: Record<string, number> | null;
}

export function createSavedSearch(name: string, input: SavedSearchInput, now: Date = new Date(), id?: string): SavedSearch {
  return {
    id: id ?? `ss_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim().slice(0, 60) || "Untitled view",
    createdAt: now.toISOString(),
    preset: input.preset,
    q: input.q,
    topic: input.topic,
    sourceId: input.sourceId,
    minMeme: input.minMeme,
    hideRisky: input.hideRisky,
    sort: input.sort,
    groupBy: input.groupBy,
    chronological: input.chronological,
    weights: input.weights ? { ...input.weights } : null,
    alerts: { enabled: false, frequency: "daily", lastRunAt: null },
  };
}

/** Reproduces the exact feed query (filters + sort + weights) for a saved view. */
export function savedSearchQuery(s: Pick<SavedSearch, "preset" | "q" | "topic" | "sourceId" | "minMeme" | "hideRisky" | "sort" | "weights">): string {
  return buildFeedQuery({
    preset: s.preset,
    q: s.q || undefined,
    topic: s.topic || undefined,
    sourceId: s.sourceId || undefined,
    minMeme: s.minMeme || undefined,
    hideRisky: s.hideRisky,
    sort: s.sort || undefined,
    weights: s.weights ?? undefined,
  });
}

export function describeSavedSearch(s: SavedSearch): string {
  const parts = [s.preset];
  if (s.q) parts.push(`“${s.q}”`);
  if (s.topic) parts.push(`topic ${s.topic}`);
  if (s.sourceId) parts.push(s.sourceId.includes(",") ? `${s.sourceId.split(",").length} outlets` : `source ${s.sourceId}`);
  if (s.minMeme > 0) parts.push(`meme ≥ ${s.minMeme}`);
  if (s.hideRisky) parts.push("hide risk ≥ 60");
  if (s.sort) parts.push(`sort ${s.sort}`);
  if (s.groupBy !== "none") parts.push(`group ${s.groupBy}`);
  if (s.chronological) parts.push("chronological");
  if (s.weights) parts.push("custom weights");
  return parts.join(" · ");
}

/** Client-side preview of what a saved-search alert would include (off by default; preview before enabling). */
export function savedSearchMatchesItems(s: Pick<SavedSearch, "q" | "topic" | "sourceId" | "minMeme" | "hideRisky">, items: FeedItem[]): FeedItem[] {
  const sources = s.sourceId.split(",").map((x) => x.trim()).filter(Boolean);
  const terms = s.q
    .toLowerCase()
    .replace(/\b(source|before|after|spectrum):\S+/gi, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  return items.filter((it) => {
    if (s.topic && !it.topics.map((t) => t.toLowerCase()).includes(s.topic.toLowerCase())) return false;
    if (sources.length > 0 && !sources.includes(it.sourceName) && !sources.some((src) => it.otherHeadlines.some((h) => h.sourceId === src))) {
      // Fall back to sourceName matching when ids are not exposed on the item.
      if (!sources.some((src) => it.sourceName.toLowerCase().includes(src.replace(/-/g, " ")))) return false;
    }
    if (s.minMeme > 0 && it.scores.memeability < s.minMeme) return false;
    if (s.hideRisky && it.scores.risk >= 60) return false;
    if (terms.length > 0) {
      const hay = `${it.headline} ${it.summary} ${it.sourceName} ${it.topics.join(" ")} ${it.otherHeadlines.map((h) => h.headline).join(" ")}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
}

export function savedSearchAlertPreview(s: SavedSearch, items: FeedItem[], topN = 3) {
  const matches = savedSearchMatchesItems(s, items);
  return {
    enabled: s.alerts.enabled,
    frequency: s.alerts.frequency,
    matchCount: matches.length,
    topMatches: matches.slice(0, topN).map((it) => ({ clusterId: it.clusterId, storyId: it.storyId, headline: it.headline, sourceName: it.sourceName, url: it.url })),
    summary: `Preview: ${matches.length} matching stor${matches.length === 1 ? "y" : "ies"} in the current river; top ${Math.min(topN, matches.length)} would be included in each ${s.alerts.frequency} in-app alert.`,
  };
}

export function setSavedSearchAlert(s: SavedSearch, enabled: boolean, frequency?: AlertFrequency, now: Date = new Date()): SavedSearch {
  return {
    ...s,
    alerts: { enabled, frequency: frequency ?? s.alerts.frequency, lastRunAt: enabled ? (s.alerts.lastRunAt ?? now.toISOString()) : s.alerts.lastRunAt },
  };
}

/** Enabled alerts whose interval has elapsed (or first run after creation interval). */
export function dueSavedSearchAlerts(searches: SavedSearch[], now: Date = new Date()): SavedSearch[] {
  return searches.filter((s) => {
    if (!s.alerts.enabled) return false;
    const anchor = Date.parse(s.alerts.lastRunAt ?? s.createdAt);
    if (!Number.isFinite(anchor)) return true;
    return now.getTime() - anchor >= ALERT_INTERVALS_MS[s.alerts.frequency];
  });
}

export function markSavedSearchAlertRun(s: SavedSearch, now: Date = new Date()): SavedSearch {
  return { ...s, alerts: { ...s.alerts, lastRunAt: now.toISOString() } };
}

export interface DeletedSearchRecord {
  search: SavedSearch;
  index: number;
}

export function removeSavedSearch(list: SavedSearch[], id: string): { list: SavedSearch[]; removed: DeletedSearchRecord | null } {
  const index = list.findIndex((s) => s.id === id);
  if (index < 0) return { list, removed: null };
  const removed = { search: list[index], index };
  return { list: list.filter((s) => s.id !== id), removed };
}

export function restoreSavedSearch(record: DeletedSearchRecord, list: SavedSearch[]): SavedSearch[] {
  if (list.some((s) => s.id === record.search.id)) return list;
  const next = [...list];
  next.splice(Math.min(record.index, next.length), 0, record.search);
  return next;
}

/* ---------- Saved-item change alerts (PRJ-5997) ---------- */

export const SAVED_ALERT_THRESHOLDS = { spectrumMedianShift: 8, spectrumSpreadShift: 15 } as const;

export interface SavedSnapshot {
  clusterId: string;
  headline: string;
  memberCount: number;
  sourceCount: number;
  biasMedian: number;
  biasSpread: number;
  risk: number;
  savedAt: string;
}

export function snapshotSavedItem(item: FeedItem, at: string = new Date().toISOString()): SavedSnapshot {
  return {
    clusterId: item.clusterId,
    headline: item.headline,
    memberCount: item.memberCount,
    sourceCount: item.otherHeadlines.length + 1,
    biasMedian: item.bias.median,
    biasSpread: item.bias.spread,
    risk: item.scores.risk,
    savedAt: at,
  };
}

export interface SavedItemChange {
  type: "new_source" | "correction" | "spectrum_shift";
  summary: string;
  before: string | number;
  after: string | number;
}

export interface SavedItemChangeAlert {
  clusterId: string;
  storyId: string;
  headline: string;
  url: string;
  changes: SavedItemChange[];
  generatedAt: string;
}

/**
 * Compare a saved cluster snapshot with the latest copy. Thresholds: new outlet(s) when source count grows,
 * correction when the representative headline changes, spectrum shift when |median| moves >= 8 points
 * or |spread| moves >= 15 points.
 */
export function detectSavedItemChanges(prev: SavedSnapshot | undefined, item: FeedItem, at: string = new Date().toISOString()): SavedItemChangeAlert | null {
  if (!prev) return null;
  const changes: SavedItemChange[] = [];
  const sourceCount = item.otherHeadlines.length + 1;
  if (sourceCount > prev.sourceCount || item.memberCount > prev.memberCount) {
    changes.push({
      type: "new_source",
      summary: `New coverage: ${prev.sourceCount} → ${sourceCount} outlet${sourceCount === 1 ? "" : "s"}`,
      before: prev.sourceCount,
      after: sourceCount,
    });
  }
  if (item.headline !== prev.headline) {
    changes.push({ type: "correction", summary: "Representative headline changed", before: prev.headline, after: item.headline });
  }
  if (Math.abs(item.bias.median - prev.biasMedian) >= SAVED_ALERT_THRESHOLDS.spectrumMedianShift) {
    changes.push({
      type: "spectrum_shift",
      summary: `Lean estimate moved ${prev.biasMedian > 0 ? "+" : ""}${prev.biasMedian} → ${item.bias.median > 0 ? "+" : ""}${item.bias.median} (threshold ${SAVED_ALERT_THRESHOLDS.spectrumMedianShift} points)`,
      before: prev.biasMedian,
      after: item.bias.median,
    });
  } else if (Math.abs(item.bias.spread - prev.biasSpread) >= SAVED_ALERT_THRESHOLDS.spectrumSpreadShift) {
    changes.push({
      type: "spectrum_shift",
      summary: `Framing spread moved ${prev.biasSpread} → ${item.bias.spread} (threshold ${SAVED_ALERT_THRESHOLDS.spectrumSpreadShift} points)`,
      before: prev.biasSpread,
      after: item.bias.spread,
    });
  }
  if (changes.length === 0) return null;
  return { clusterId: item.clusterId, storyId: item.storyId, headline: item.headline, url: item.url, changes, generatedAt: at };
}

/** Batch opted-in changes into one digest (or individual alerts) for the saved view. */
export function buildSavedChangeDigest(alerts: SavedItemChangeAlert[], optedInIds: string[], batched = true) {
  const opted = new Set(optedInIds);
  const items = alerts.filter((a) => opted.has(a.clusterId));
  return {
    count: items.length,
    mode: (batched ? "digest" : "individual") as "digest" | "individual",
    generatedAt: new Date().toISOString(),
    items,
    summary: items.length === 0 ? "No changes for your opted-in saved items." : `${items.length} saved item${items.length === 1 ? "" : "s"} changed${batched ? " (batched digest)" : ""}.`,
  };
}

/* ---------- Meme queue board (PRJ-5994) ---------- */

export const QUEUE_COLUMNS = [
  { id: "candidate", label: "Candidate" },
  { id: "drafting", label: "Drafting" },
  { id: "posted", label: "Posted" },
  { id: "dropped", label: "Dropped" },
] as const;
export type QueueColumn = (typeof QUEUE_COLUMNS)[number]["id"];
export type QueueAssignee = "unassigned" | "agent" | "human";

export interface QueueCard {
  clusterId: string;
  column: QueueColumn;
  assignee: QueueAssignee;
  postedUrl: string | null;
  dropReason: string | null;
  addedAt: string;
  updatedAt: string;
  memeability: number | null;
  risk: number | null;
}

export type QueueBoard = Record<string, QueueCard>;

/** Ensure every saved cluster has a board card; drop cards for removed items. */
export function normalizeQueueBoard(
  savedIds: string[],
  board: QueueBoard,
  scores: Record<string, { memeability?: number; risk?: number }> = {},
  now: Date = new Date(),
): QueueBoard {
  const next: QueueBoard = {};
  for (const id of savedIds) {
    const existing = board[id];
    if (existing) {
      next[id] = { ...existing, memeability: existing.memeability ?? scores[id]?.memeability ?? null, risk: existing.risk ?? scores[id]?.risk ?? null };
    } else {
      const ts = now.toISOString();
      next[id] = {
        clusterId: id,
        column: "candidate",
        assignee: "unassigned",
        postedUrl: null,
        dropReason: null,
        addedAt: ts,
        updatedAt: ts,
        memeability: scores[id]?.memeability ?? null,
        risk: scores[id]?.risk ?? null,
      };
    }
  }
  return next;
}

function isHttpUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Move a card between columns; dropping requires a reason and posting requires a valid URL. */
export function moveQueueCard(
  board: QueueBoard,
  clusterId: string,
  column: QueueColumn,
  opts: { reason?: string; postedUrl?: string; now?: Date } = {},
): { board: QueueBoard; error?: string } {
  const card = board[clusterId];
  if (!card) return { board, error: "Card not found" };
  const nowIso = (opts.now ?? new Date()).toISOString();
  if (column === "dropped" && !(opts.reason ?? "").trim()) {
    return { board, error: "A reason is required to drop a queue item." };
  }
  if (column === "posted") {
    const url = (opts.postedUrl ?? card.postedUrl ?? "").trim();
    if (!isHttpUrl(url)) return { board, error: "A valid posted link (https://…) is required to mark a card posted." };
    return { board: { ...board, [clusterId]: { ...card, column, postedUrl: url, dropReason: null, updatedAt: nowIso } } };
  }
  const next: QueueCard = { ...card, column, updatedAt: nowIso };
  if (column === "dropped") {
    next.dropReason = (opts.reason ?? "").trim();
  } else {
    next.dropReason = null;
  }
  return { board: { ...board, [clusterId]: next } };
}

export function assignQueueCard(board: QueueBoard, clusterId: string, assignee: QueueAssignee, now: Date = new Date()): QueueBoard {
  const card = board[clusterId];
  if (!card) return board;
  return { ...board, [clusterId]: { ...card, assignee, updatedAt: now.toISOString() } };
}

export function setQueueCardPostedUrl(board: QueueBoard, clusterId: string, url: string, now: Date = new Date()): { board: QueueBoard; error?: string } {
  const card = board[clusterId];
  if (!card) return { board, error: "Card not found" };
  const clean = url.trim();
  if (clean && !isHttpUrl(clean)) return { board, error: "Enter a valid http(s) link." };
  return { board: { ...board, [clusterId]: { ...card, postedUrl: clean || null, updatedAt: now.toISOString() } } };
}

export interface QueueAgeTint {
  level: "fresh" | "aging" | "stale" | "cold";
  hours: number;
  label: string;
}

/** Ageing tint relative to last update: <2h fresh, 2–12h aging, 12–24h stale, >=24h cold. */
export function queueCardAgeTint(card: Pick<QueueCard, "updatedAt">, now: Date = new Date()): QueueAgeTint {
  const t = Date.parse(card.updatedAt);
  const hours = Number.isFinite(t) ? Math.max(0, (now.getTime() - t) / 3_600_000) : 0;
  if (hours >= 24) return { level: "cold", hours: Math.round(hours), label: `Cold ${Math.round(hours / 24)}d` };
  if (hours >= 12) return { level: "stale", hours: Math.round(hours), label: `Stale ${Math.round(hours)}h` };
  if (hours >= 2) return { level: "aging", hours: Math.round(hours), label: `Aging ${Math.round(hours)}h` };
  return { level: "fresh", hours: Math.round(hours * 10) / 10, label: "Fresh" };
}

export function queueBoardStats(board: QueueBoard) {
  const counts: Record<QueueColumn, number> = { candidate: 0, drafting: 0, posted: 0, dropped: 0 };
  for (const c of Object.values(board)) counts[c.column]++;
  const decided = counts.posted + counts.dropped;
  return { counts, total: Object.keys(board).length, postedRate: decided > 0 ? Math.round((counts.posted / decided) * 100) / 100 : null };
}

/** Local calibration: predicted memeability of posted vs dropped cards (PRJ-5974). */
export function memeabilityCalibration(board: QueueBoard) {
  const avg = (cards: QueueCard[]) => {
    const vals = cards.map((c) => c.memeability).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    return vals.length > 0 ? Math.round((vals.reduce((s, v) => s + v, 0) / vals.length) * 10) / 10 : null;
  };
  const posted = Object.values(board).filter((c) => c.column === "posted");
  const dropped = Object.values(board).filter((c) => c.column === "dropped");
  const postedAvg = avg(posted);
  const droppedAvg = avg(dropped);
  return {
    postedCount: posted.length,
    droppedCount: dropped.length,
    postedAvg,
    droppedAvg,
    delta: postedAvg !== null && droppedAvg !== null ? Math.round((postedAvg - droppedAvg) * 10) / 10 : null,
    note:
      posted.length + dropped.length < 2
        ? "Not enough local outcomes yet — mark cards posted or dropped on the Meme queue board to calibrate predicted vs actual."
        : `Local queue calibration: mean predicted memeability for ${posted.length} posted (${postedAvg ?? "n/a"}) vs ${dropped.length} dropped (${droppedAvg ?? "n/a"}).`,
  };
}

/* ---------- Collections: curated cluster sets (PRJ-5995) ---------- */

export interface CollectionItem {
  clusterId: string;
  note: string;
  addedAt: string;
}

export interface Collection {
  id: string;
  title: string;
  description: string;
  visibility: "private" | "public";
  items: CollectionItem[];
  createdAt: string;
  updatedAt: string;
}

export function createCollection(title: string, clusterIds: string[] = [], now: Date = new Date(), id?: string): Collection {
  const ts = now.toISOString();
  return {
    id: id ?? `col_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    title: title.trim().slice(0, 80) || "Untitled collection",
    description: "",
    visibility: "private",
    items: [...new Set(clusterIds)].map((clusterId) => ({ clusterId, note: "", addedAt: ts })),
    createdAt: ts,
    updatedAt: ts,
  };
}

export function addToCollection(col: Collection, clusterId: string, now: Date = new Date()): Collection {
  if (col.items.some((i) => i.clusterId === clusterId)) return col;
  const ts = now.toISOString();
  return { ...col, items: [...col.items, { clusterId, note: "", addedAt: ts }], updatedAt: ts };
}

export function removeFromCollection(col: Collection, clusterId: string, now: Date = new Date()): Collection {
  return { ...col, items: col.items.filter((i) => i.clusterId !== clusterId), updatedAt: now.toISOString() };
}

export function updateCollectionNote(col: Collection, clusterId: string, note: string, now: Date = new Date()): Collection {
  return {
    ...col,
    items: col.items.map((i) => (i.clusterId === clusterId ? { ...i, note: note.slice(0, 400) } : i)),
    updatedAt: now.toISOString(),
  };
}

export function setCollectionVisibility(col: Collection, visibility: "public" | "private", now: Date = new Date()): Collection {
  return { ...col, visibility, updatedAt: now.toISOString() };
}

export interface CollectionSpectrum {
  storyCount: number;
  outletCount: number;
  medianBias: number;
  minBias: number;
  maxBias: number;
  avgSpread: number;
  left: number;
  centre: number;
  right: number;
  label: string;
}

/** Spectrum summary of a collection computed from its member items (PRJ-5995). */
export function collectionSpectrum(col: Pick<Collection, "items">, items: FeedItem[]): CollectionSpectrum {
  const byId = new Map(items.map((i) => [i.clusterId, i]));
  const members = col.items.map((i) => byId.get(i.clusterId)).filter((x): x is FeedItem => Boolean(x));
  if (members.length === 0) {
    return { storyCount: 0, outletCount: 0, medianBias: 0, minBias: 0, maxBias: 0, avgSpread: 0, left: 0, centre: 0, right: 0, label: "No member stories available yet." };
  }
  const medians = members.map((m) => m.bias.median);
  const sorted = [...medians].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const med = Math.round((sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]) * 10) / 10;
  const left = medians.filter((v) => v <= -8).length;
  const right = medians.filter((v) => v >= 8).length;
  const centre = medians.length - left - right;
  const minBias = Math.min(...medians);
  const maxBias = Math.max(...medians);
  const avgSpread = Math.round((members.reduce((s, m) => s + m.bias.spread, 0) / members.length) * 10) / 10;
  const leanLabel = med <= -8 ? "left-leaning coverage" : med >= 8 ? "right-leaning coverage" : "balanced coverage";
  return {
    storyCount: members.length,
    outletCount: new Set(members.flatMap((m) => [m.sourceName, ...m.otherHeadlines.map((h) => h.sourceName)])).size,
    medianBias: med,
    minBias,
    maxBias,
    avgSpread,
    left,
    centre,
    right,
    label: `${members.length} stor${members.length === 1 ? "y" : "ies"} · median ${med > 0 ? "+" : ""}${med} (${leanLabel}) · spread ${avgSpread} · ${left} left / ${centre} centre / ${right} right`,
  };
}

/** Encode a public collection into a URL-safe snapshot for read-only sharing links. */
export function encodeCollectionShare(col: Collection): string {
  const json = JSON.stringify({ v: 1, id: col.id, title: col.title, description: col.description, visibility: "public", items: col.items, createdAt: col.createdAt, updatedAt: col.updatedAt });
  const b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return b64;
}

export function decodeCollectionShare(token: string): Collection | null {
  try {
    const b64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const parsed = JSON.parse(decodeURIComponent(escape(atob(padded))));
    if (!parsed || typeof parsed.title !== "string" || !Array.isArray(parsed.items)) return null;
    return {
      id: typeof parsed.id === "string" ? parsed.id : "col_shared",
      title: parsed.title.slice(0, 80),
      description: typeof parsed.description === "string" ? parsed.description.slice(0, 280) : "",
      visibility: "public",
      items: parsed.items
        .filter((i: any) => i && typeof i.clusterId === "string")
        .map((i: any) => ({ clusterId: i.clusterId, note: typeof i.note === "string" ? i.note.slice(0, 400) : "", addedAt: typeof i.addedAt === "string" ? i.addedAt : "" })),
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : "",
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch {
    return null;
  }
}

/** Public link only exists when the collection is explicitly public (private returns null). */
export function collectionShareUrl(col: Collection, origin = "https://biaslens.humza.website"): string | null {
  if (col.visibility !== "public") return null;
  return `${origin.replace(/\/$/, "")}/?collection=${encodeCollectionShare(col)}`;
}

/** Attribution badge system (PRJ-6005): shape + text label, never colour alone. */
export const ATTRIBUTION_BADGES = [
  { kind: "agent", label: "Agent", shape: "diamond", description: "Selected or drafted by an automation agent" },
  { kind: "human", label: "Human", shape: "circle", description: "Added or curated by a person" },
  { kind: "human-verified", label: "Human-verified", shape: "shield", description: "Reviewed and approved by a person" },
  { kind: "imported", label: "Imported", shape: "square", description: "Headline metadata imported from a publisher feed" },
] as const;
export type AttributionKind = (typeof ATTRIBUTION_BADGES)[number]["kind"];

export function attributionMeta(kind: AttributionKind) {
  return ATTRIBUTION_BADGES.find((b) => b.kind === kind)!;
}

export interface HighlightPart {
  text: string;
  hit: boolean;
}

/** Split text into highlighted/non-highlighted parts for matched search terms (PRJ-5986). */
export function highlightParts(text: string, terms: string[] | null | undefined): HighlightPart[] {
  if (!text) return [{ text: "", hit: false }];
  const clean = [...new Set((terms ?? []).map((t) => String(t).trim().toLowerCase()).filter((t) => t.length >= 2))];
  if (clean.length === 0) return [{ text, hit: false }];
  const escaped = clean.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length);
  const rx = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts: HighlightPart[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text))) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), hit: false });
    parts.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
    if (m[0].length === 0) rx.lastIndex++;
  }
  if (last < text.length) parts.push({ text: text.slice(last), hit: false });
  return parts.length > 0 ? parts : [{ text, hit: false }];
}

export interface BeatBundle {
  id: string;
  label: string;
  description: string;
  preset: string;
  topic?: string;
  sourceId?: string;
  q?: string;
  minMeme?: number;
  hideRisky?: boolean;
}

/** One-tap beat presets bundling topic + sources + ranking preset (PRJ-5988). Signed-out safe. */
export const BEATS: BeatBundle[] = [
  { id: "politics", label: "Politics", description: "Balanced ranking, politics & government coverage.", preset: "balanced", topic: "politics" },
  { id: "tech", label: "Tech", description: "Balanced ranking, technology & science desk coverage.", preset: "balanced", topic: "tech" },
  { id: "sport", label: "Sport", description: "Balanced ranking, sport coverage.", preset: "balanced", topic: "sport" },
  {
    id: "local",
    label: "Local",
    description: "UK local/regional outlets (BBC, Independent, Evening Standard, Metro) with Deep dive ranking.",
    preset: "deep-dive",
    sourceId: "bbc-news,the-independent,evening-standard,metro",
  },
  { id: "weird", label: "Weird", description: "Meme-hunt ranking, weird & offbeat stories.", preset: "meme-hunt", topic: "weird" },
];

export function findBeat(id: string | null | undefined): BeatBundle | undefined {
  return BEATS.find((b) => b.id === id);
}

export interface PortableBundle {
  version: 2;
  exportedAt: string;
  savedClusterIds: string[];
  searchHistory: string[];
  hiddenSources: string[];
}

export interface PortableState {
  savedIds: string[];
  searchHistory: string[];
  hiddenSources: string[];
}

/** Build a portable export of saved items, searches and hidden sources (PRJ-5998). */
export function buildPortableBundle(state: PortableState, now: Date = new Date()): PortableBundle {
  return {
    version: 2,
    exportedAt: now.toISOString(),
    savedClusterIds: [...new Set(state.savedIds)].slice(0, 500),
    searchHistory: [...new Set(state.searchHistory)].slice(0, 20),
    hiddenSources: [...new Set(state.hiddenSources)].slice(0, 200),
  };
}

function readStringArray(raw: unknown, max: number): { values: string[]; invalid: number } {
  if (!Array.isArray(raw)) return { values: [], invalid: raw === undefined || raw === null ? 0 : 1 };
  const values: string[] = [];
  let invalid = 0;
  for (const item of raw) {
    if (typeof item !== "string") {
      invalid++;
      continue;
    }
    const t = item.trim();
    if (!t || t.length > 80) {
      invalid++;
      continue;
    }
    if (!values.includes(t)) values.push(t);
    if (values.length >= max) break;
  }
  return { values, invalid };
}

export interface PortableImportPreview {
  bundle: PortableBundle;
  newSavedIds: string[];
  duplicateSavedIds: string[];
  newSearchHistory: string[];
  duplicateSearchHistory: string[];
  newHiddenSources: string[];
  duplicateHiddenSources: string[];
  invalidCount: number;
}

/** Parse an exported bundle (or legacy ID array) and preview new vs duplicate items before importing (PRJ-5998). */
export function previewPortableImport(raw: unknown, current: PortableState): PortableImportPreview {
  let savedRaw: unknown;
  let historyRaw: unknown;
  let hiddenRaw: unknown;
  if (Array.isArray(raw)) {
    savedRaw = raw;
  } else if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    savedRaw = o.savedClusterIds ?? o.savedIds ?? o.ids ?? [];
    historyRaw = o.searchHistory;
    hiddenRaw = o.hiddenSources;
  } else {
    savedRaw = [];
  }
  const saved = readStringArray(savedRaw, 500);
  const history = readStringArray(historyRaw, 20);
  const hidden = readStringArray(hiddenRaw, 200);
  const split = (values: string[], existing: string[]) => {
    const existingSet = new Set(existing);
    return { fresh: values.filter((v) => !existingSet.has(v)), dup: values.filter((v) => existingSet.has(v)) };
  };
  const s = split(saved.values, current.savedIds);
  const h = split(history.values, current.searchHistory);
  const d = split(hidden.values, current.hiddenSources);
  return {
    bundle: { version: 2, exportedAt: new Date().toISOString(), savedClusterIds: saved.values, searchHistory: history.values, hiddenSources: hidden.values },
    newSavedIds: s.fresh,
    duplicateSavedIds: s.dup,
    newSearchHistory: h.fresh,
    duplicateSearchHistory: h.dup,
    newHiddenSources: d.fresh,
    duplicateHiddenSources: d.dup,
    invalidCount: saved.invalid + history.invalid + hidden.invalid,
  };
}

/** Merge a previewed import into current local state without duplicating entries. */
export function applyPortableImport(preview: PortableImportPreview, current: PortableState): PortableState {
  return {
    savedIds: [...new Set([...current.savedIds, ...preview.newSavedIds])].slice(0, 500),
    searchHistory: [...preview.newSearchHistory, ...current.searchHistory].slice(0, 20),
    hiddenSources: [...new Set([...current.hiddenSources, ...preview.newHiddenSources])].slice(0, 200),
  };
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
  /** Set while a new order is on trial for this preset. */
  experiment?: { name: string; arm: "current" | "trial" };
  items: FeedItem[];
  recovery?: FeedRecovery;
  election?: { name: string; officialLinks: { label: string; url: string }[] };
}

export interface HealthResponse {
  status: string;
  freshness: { latestFetchedAt: string | null; lagMinutes: number | null; stale: boolean; targetMinutes: number };
  counts: { stories: number; clusters: number; activeClaims: number };
  /** Missing from older servers. */
  queues?: { toCheck: number };
  updates?: { hoursUtc: number[]; nextAt: string | null; paused: "switched_off" | "daily_limit" | "limit" | null };
  killSwitches: { ingestionEnabled: boolean; mcpWritesEnabled: boolean; blockedPresets: string[]; disabledEffects?: string[] };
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

/** What a lean number rests on (see `leanBasis` in core). */
export type LeanBasis = "words" | "outlet" | "none";

/** Lean in words, without passing off "nothing found" as centre or our view of an outlet as a reading of its headline. */
export function describeLean(bias: number, basis: LeanBasis | undefined, confidence?: number): { value: string; label: string; basis: string } {
  if (basis === "none") return { value: "not found", label: "no lean found", basis: "no words pointed left or right, which is not the same as centre" };
  const value = bias > 0 ? `+${bias}` : String(bias);
  if (basis === "outlet") return { value, label: biasPlainLabel(bias), basis: "our estimate of the outlet, not of this headline" };
  return { value, label: biasPlainLabel(bias), basis: confidence === undefined ? "" : confidenceLabel(confidence) };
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
  const { bias, biasConfidence, biasSpread, leanBasis } = item.scores;
  const lean = describeLean(bias, leanBasis, biasConfidence);
  if (leanBasis === "none") return `Lean estimate for ${item.sourceName}: ${lean.label}; ${lean.basis}.`;
  const dir = bias < 0 ? "left" : bias > 0 ? "right" : "centre";
  return `Lean estimate for ${item.sourceName}: ${Math.abs(Math.abs(bias))} out of 100 toward the ${dir} (${lean.label}), ${lean.basis}. Framing spread ${biasSpread} of 100. Estimate only, not a verdict.`;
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
  sort?: string | null;
}): string {
  const p = new URLSearchParams();
  p.set("preset", opts.preset);
  if (opts.q?.trim()) p.set("q", opts.q.trim());
  if (opts.topic) p.set("topic", opts.topic);
  if (opts.sourceId) p.set("sourceId", opts.sourceId);
  if (opts.minMeme && opts.minMeme > 0) p.set("minMeme", String(opts.minMeme));
  if (opts.hideRisky) p.set("maxRisk", "59");
  if (opts.weights) p.set("weights", JSON.stringify(opts.weights));
  if (opts.sort) p.set("sort", opts.sort);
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

/** The `lang` of a headline, so a screen reader says it in the right voice. The page itself is in English. */
export function headlineLang(language: string | undefined | null): string | undefined {
  return language && /^[a-z]{2,3}(-|$)/i.test(language) && !/^(en|und)(-|$)/i.test(language) ? language : undefined;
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

/** Repeats `run` while the tab is visible, and catches up when the reader returns to it. Returns a stop function. */
export function pollWhileVisible(run: () => void, ms: number): () => void {
  let last = Date.now();
  const tick = () => {
    if (document.hidden) return;
    last = Date.now();
    run();
  };
  const onVisible = () => {
    if (!document.hidden && Date.now() - last >= ms) tick();
  };
  const timer = setInterval(tick, ms);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

export interface BoardConflict {
  clusterId: string;
  /** This tab's version, or null when it removed the card. */
  mine: QueueCard | null;
  theirs: QueueCard | null;
}

/** What a person can change on a card. Scores fill in by themselves and never conflict. */
const sameCard = (a: QueueCard | undefined, b: QueueCard | undefined) =>
  a === b || Boolean(a && b && a.column === b.column && a.assignee === b.assignee && a.postedUrl === b.postedUrl && a.dropReason === b.dropReason);

/**
 * Combines two edits of the same board, such as from two tabs, given the version both began with (PRJ-6031).
 * A card changed in both keeps the saved version and is returned as a conflict, for the person to choose.
 */
export function mergeQueueBoards(base: QueueBoard, mine: QueueBoard, saved: QueueBoard): { board: QueueBoard; conflicts: BoardConflict[] } {
  const board: QueueBoard = {};
  const conflicts: BoardConflict[] = [];
  for (const id of new Set([...Object.keys(saved), ...Object.keys(mine)])) {
    const [b, m, s] = [base[id], mine[id], saved[id]];
    const mineChanged = !sameCard(b, m);
    const savedChanged = !sameCard(b, s);
    const keep = sameCard(m, s) || !mineChanged ? s : !savedChanged ? m : s;
    if (mineChanged && savedChanged && !sameCard(m, s)) conflicts.push({ clusterId: id, mine: m ?? null, theirs: s ?? null });
    if (keep) board[id] = keep;
  }
  return { board, conflicts };
}

/** "Posted, https://…" for showing two versions of a card next to each other. */
export function describeQueueCard(card: Pick<QueueCard, "column" | "assignee" | "postedUrl" | "dropReason"> | null): string {
  if (!card) return "Removed";
  const column = card.column[0].toUpperCase() + card.column.slice(1);
  const extra = card.column === "posted" ? card.postedUrl : card.column === "dropped" ? card.dropReason : null;
  return [column, extra, card.assignee && card.assignee !== "unassigned" ? `given to ${card.assignee}` : null].filter(Boolean).join(", ");
}
