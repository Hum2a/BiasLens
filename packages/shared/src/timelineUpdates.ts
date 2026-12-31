/**
 * Story timelines, material-change detection, what-changed agent summaries,
 * cursor-based updates feed and historical context linking (PRJ-5700, PRJ-5701,
 * PRJ-5702, PRJ-5704, PRJ-5705).
 *
 * All helpers are deterministic, offline and free ($0): they extract dated events from
 * headline/excerpt metadata only (no article body, no publisher images), cite sources,
 * and keep cosmetic edits out of timeline entries/alerts.
 */
import { contentTokens } from "./headlineStyle";
import { findNames, ordinaryWords } from "./names";
import { hashText64 } from "./memeDedupe";

export const TIMELINE_EVENTS_VERSION = "timeline-events-v1";
export const MATERIAL_CHANGE_VERSION = "material-change-v1";
export const WHAT_CHANGED_VERSION = "what-changed-v1";
export const UPDATES_FEED_VERSION = "updates-feed-v1";
export const HISTORICAL_LINKS_VERSION = "historical-links-v4";
export const CLUSTER_SNAPSHOT_VERSION = "cluster-snapshot-v1";

// ---------------- Timeline event extraction (PRJ-5700) ----------------

export interface TimelineMemberInput {
  id: string;
  sourceId: string;
  headline: string;
  excerpt?: string | null;
  url?: string | null;
  publishedAt?: string | null;
}

export interface TimelineCitation {
  memberId: string;
  sourceId: string;
  headline: string;
  url: string | null;
  publishedAt: string | null;
}

export interface TimelineEvent {
  version: string;
  eventId: string;
  clusterId: string;
  eventAt: string;
  eventDate: string;
  title: string;
  summary: string;
  citations: TimelineCitation[];
  confidence: number;
  provenance: { ruleVersion: string; method: "date-parsing" | "publish-time-fallback"; inputMemberIds: string[] };
}

const MONTHS: Record<string, string> = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
  jan: "01", feb: "02", mar: "03", apr: "04", jun: "06", jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12",
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Parse an explicit calendar date from headline/excerpt text; returns YYYY-MM-DD or null. */
export function parseEventDate(text: string): string | null {
  const s = String(text ?? "");
  // ISO date (YYYY-MM-DD)
  let m = s.match(/\b(20\d{2})-(\d{2})-(\d{2})(?!\d)/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  // 12 March 2026 / 12 Mar 2026
  m = s.match(/\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\b\.?,?\s+(20\d{2})\b/i);
  if (m) {
    const mm = MONTHS[m[2].toLowerCase()];
    const dd = Number(m[1]);
    if (mm && dd >= 1 && dd <= 31) return `${m[3]}-${mm}-${pad2(dd)}`;
  }
  // March 12, 2026
  m = s.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+(\d{1,2})\b\.?,?\s+(20\d{2})\b/i);
  if (m) {
    const mm = MONTHS[m[1].toLowerCase()];
    const dd = Number(m[2]);
    if (mm && dd >= 1 && dd <= 31) return `${m[3]}-${mm}-${pad2(dd)}`;
  }
  // 12/03/2026 (day/month/year)
  m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  if (m) {
    const dd = Number(m[1]);
    const mm = Number(m[2]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) return `${m[3]}-${pad2(mm)}-${pad2(dd)}`;
  }
  return null;
}

function firstSentence(text: string): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const idx = clean.search(/[.!?](\s|$)/);
  return (idx >= 0 ? clean.slice(0, idx + 1) : clean).trim();
}

function normalizeEventText(text: string): string {
  return String(text ?? "")
    .toLowerCase()
    .replace(/^\s*(?:bbc|cnn|reuters|guardian|ap|afp|sky news|abc|nbc|cbs)\s*(?:news)?\s*[:\-–]\s*/i, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isoFromDate(date: string): string {
  return `${date}T00:00:00.000Z`;
}

/**
 * Extract dated timeline events from cluster member metadata. Repeated reporting of the
 * same event (same event date + normalised report text) is deduplicated with merged
 * citations and ordered by event time, not publish time. Every event cites >=1 source.
 */
export function extractTimelineEvents(input: { clusterId: string; members: TimelineMemberInput[] }): TimelineEvent[] {
  interface Acc {
    eventDate: string;
    explicitDate: boolean;
    key: string;
    summary: string;
    citations: Map<string, TimelineCitation>;
  }
  const acc = new Map<string, Acc>();
  for (const m of input.members ?? []) {
    if (!m || !m.id || !m.sourceId || !m.headline || !m.headline.trim()) continue;
    const basis = firstSentence(m.excerpt?.trim() || m.headline.trim());
    const explicit = parseEventDate(`${m.headline} ${m.excerpt ?? ""}`);
    const pubDate = m.publishedAt && /^\d{4}-\d{2}-\d{2}/.test(m.publishedAt) ? m.publishedAt.slice(0, 10) : null;
    const eventDate = explicit ?? pubDate;
    if (!eventDate) continue;
    const norm = normalizeEventText(basis || m.headline);
    if (!norm) continue;
    const key = `${eventDate}|${norm}`;
    const existing = acc.get(key);
    const citation: TimelineCitation = {
      memberId: m.id,
      sourceId: m.sourceId,
      headline: m.headline.trim(),
      url: m.url ?? null,
      publishedAt: m.publishedAt ?? null,
    };
    if (existing) {
      if (!existing.citations.has(m.id)) existing.citations.set(m.id, citation);
      if (explicit) existing.explicitDate = true;
    } else {
      acc.set(key, { eventDate, explicitDate: Boolean(explicit), key, summary: basis || m.headline.trim(), citations: new Map([[m.id, citation]]) });
    }
  }
  const events: TimelineEvent[] = [...acc.values()].map((a) => {
    const citations = [...a.citations.values()].sort((x, y) => x.sourceId.localeCompare(y.sourceId) || x.memberId.localeCompare(y.memberId));
    const earliest = citations
      .slice()
      .sort((x, y) => (x.publishedAt ?? "9999").localeCompare(y.publishedAt ?? "9999") || x.memberId.localeCompare(y.memberId))[0];
    const confidence = Math.round(Math.min(1, 0.55 + (a.explicitDate ? 0.15 : 0) + 0.1 * Math.min(3, citations.length - 1)) * 100) / 100;
    return {
      version: TIMELINE_EVENTS_VERSION,
      eventId: `evt_${hashText64(`${input.clusterId}|${a.key}`).slice(0, 16)}`,
      clusterId: input.clusterId,
      eventAt: isoFromDate(a.eventDate),
      eventDate: a.eventDate,
      title: earliest?.headline ?? a.summary,
      summary: a.summary.slice(0, 280),
      citations,
      confidence,
      provenance: {
        ruleVersion: TIMELINE_EVENTS_VERSION,
        method: a.explicitDate ? "date-parsing" : "publish-time-fallback",
        inputMemberIds: citations.map((c) => c.memberId),
      },
    };
  });
  return events.sort((a, b) => a.eventAt.localeCompare(b.eventAt) || a.eventId.localeCompare(b.eventId));
}

// ---------------- Material-change detection (PRJ-5701) ----------------

export interface ClusterClaimSnapshot {
  id: string;
  text: string;
  verdict?: string | null;
}

export interface ClusterNumberSnapshot {
  key: string;
  value: string | number;
}

export interface ClusterVersionSnapshot {
  version: string;
  clusterId: string;
  snapshotVersion: number;
  capturedAt: string;
  headline: string;
  claims: ClusterClaimSnapshot[];
  numbers: ClusterNumberSnapshot[];
  verdicts: { claimId: string; verdict: string }[];
  lifecycle: string | null;
  topics: string[];
  entities: string[];
  sourceIds: string[];
}

export type MaterialReasonType =
  | "claim_added"
  | "claim_removed"
  | "claim_changed"
  | "number_added"
  | "number_removed"
  | "number_changed"
  | "verdict_added"
  | "verdict_removed"
  | "verdict_moved"
  | "lifecycle_changed";

export interface MaterialChangeReason {
  type: MaterialReasonType;
  claimId?: string;
  key?: string;
  field?: string;
  before?: string | null;
  after?: string | null;
  description: string;
}

export interface MaterialChangeAssessment {
  version: string;
  clusterId: string;
  fromVersion: number;
  toVersion: number;
  capturedAt: string;
  material: boolean;
  cosmetic: boolean;
  changeCount: number;
  reasons: MaterialChangeReason[];
  changes: {
    claimsAdded: string[];
    claimsRemoved: string[];
    claimsChanged: string[];
    numbersAdded: string[];
    numbersRemoved: string[];
    numbersChanged: string[];
    verdictsMoved: string[];
    lifecycleChanged: boolean;
    headlineChanged: boolean;
  };
  confidence: number;
  provenance: { ruleVersion: string; inputs: { fromVersion: number; toVersion: number; fromCapturedAt: string; toCapturedAt: string } };
}

function normalizeNumberValue(v: string | number): string {
  return String(v ?? "").trim().replace(/[,\s_]/g, "").toLowerCase();
}

function normalizeHeadlineForCosmetic(s: string): string {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function detectMaterialChange(previous: ClusterVersionSnapshot, next: ClusterVersionSnapshot): MaterialChangeAssessment {
  if (previous.clusterId !== next.clusterId) throw new Error("Cannot diff snapshots from different clusters");
  const reasons: MaterialChangeReason[] = [];
  const prevClaims = new Map(previous.claims.map((c) => [c.id, c]));
  const nextClaims = new Map(next.claims.map((c) => [c.id, c]));
  const claimsAdded: string[] = [];
  const claimsRemoved: string[] = [];
  const claimsChanged: string[] = [];
  for (const [id, c] of nextClaims) {
    const p = prevClaims.get(id);
    if (!p) {
      claimsAdded.push(id);
      reasons.push({ type: "claim_added", claimId: id, after: c.text, description: `New claim added (${id}): ${c.text.slice(0, 120)}` });
    } else if (p.text.trim() !== c.text.trim()) {
      claimsChanged.push(id);
      reasons.push({ type: "claim_changed", claimId: id, before: p.text, after: c.text, description: `Claim ${id} text changed` });
    }
  }
  for (const [id, c] of prevClaims) {
    if (!nextClaims.has(id)) {
      claimsRemoved.push(id);
      reasons.push({ type: "claim_removed", claimId: id, before: c.text, description: `Claim removed (${id}): ${c.text.slice(0, 120)}` });
    }
  }
  const prevNums = new Map(previous.numbers.map((n) => [n.key, n.value]));
  const nextNums = new Map(next.numbers.map((n) => [n.key, n.value]));
  const numbersAdded: string[] = [];
  const numbersRemoved: string[] = [];
  const numbersChanged: string[] = [];
  for (const [key, value] of nextNums) {
    if (!prevNums.has(key)) {
      numbersAdded.push(key);
      reasons.push({ type: "number_added", key, after: String(value), description: `Number ${key} added: ${value}` });
    } else if (normalizeNumberValue(prevNums.get(key)!) !== normalizeNumberValue(value)) {
      numbersChanged.push(key);
      reasons.push({ type: "number_changed", key, before: String(prevNums.get(key)), after: String(value), description: `Number ${key} changed from ${prevNums.get(key)} to ${value}` });
    }
  }
  for (const [key, value] of prevNums) {
    if (!nextNums.has(key)) {
      numbersRemoved.push(key);
      reasons.push({ type: "number_removed", key, before: String(value), description: `Number ${key} removed (was ${value})` });
    }
  }
  const prevVerdicts = new Map<string, string>();
  for (const c of previous.claims) if (c.verdict) prevVerdicts.set(c.id, c.verdict);
  for (const v of previous.verdicts ?? []) if (v.verdict) prevVerdicts.set(v.claimId, v.verdict);
  const nextVerdicts = new Map<string, string>();
  for (const c of next.claims) if (c.verdict) nextVerdicts.set(c.id, c.verdict);
  for (const v of next.verdicts ?? []) if (v.verdict) nextVerdicts.set(v.claimId, v.verdict);
  const verdictsMoved: string[] = [];
  for (const [claimId, after] of nextVerdicts) {
    const before = prevVerdicts.get(claimId);
    if (!before) {
      verdictsMoved.push(claimId);
      reasons.push({ type: "verdict_added", claimId, after, description: `Verdict added for ${claimId}: ${after}` });
    } else if (before !== after) {
      verdictsMoved.push(claimId);
      reasons.push({ type: "verdict_moved", claimId, before, after, description: `Verdict moved for ${claimId}: ${before} -> ${after}` });
    }
  }
  for (const [claimId, before] of prevVerdicts) {
    if (!nextVerdicts.has(claimId)) {
      verdictsMoved.push(claimId);
      reasons.push({ type: "verdict_removed", claimId, before, description: `Verdict removed for ${claimId} (was ${before})` });
    }
  }
  const lifecycleChanged = (previous.lifecycle ?? null) !== (next.lifecycle ?? null);
  if (lifecycleChanged) {
    reasons.push({ type: "lifecycle_changed", before: previous.lifecycle ?? null, after: next.lifecycle ?? null, description: `Lifecycle changed: ${previous.lifecycle ?? "none"} -> ${next.lifecycle ?? "none"}` });
  }
  const headlineChanged = previous.headline !== next.headline;
  const material = reasons.length > 0;
  const substantiveEqual = !headlineChanged || normalizeHeadlineForCosmetic(previous.headline) === normalizeHeadlineForCosmetic(next.headline);
  const cosmetic = !material && headlineChanged && substantiveEqual;
  const otherDiff = !material && !cosmetic && (
    JSON.stringify(previous.topics ?? []) !== JSON.stringify(next.topics ?? []) ||
    JSON.stringify(previous.entities ?? []) !== JSON.stringify(next.entities ?? []) ||
    JSON.stringify(previous.sourceIds ?? []) !== JSON.stringify(next.sourceIds ?? [])
  );
  return {
    version: MATERIAL_CHANGE_VERSION,
    clusterId: next.clusterId,
    fromVersion: previous.snapshotVersion,
    toVersion: next.snapshotVersion,
    capturedAt: next.capturedAt,
    material,
    cosmetic,
    changeCount: reasons.length,
    reasons,
    changes: { claimsAdded, claimsRemoved, claimsChanged, numbersAdded, numbersRemoved, numbersChanged, verdictsMoved, lifecycleChanged, headlineChanged },
    confidence: material ? Math.min(0.99, Math.round((0.8 + 0.05 * Math.min(4, reasons.length)) * 100) / 100) : cosmetic ? 0.95 : 0.9,
    provenance: {
      ruleVersion: MATERIAL_CHANGE_VERSION,
      inputs: { fromVersion: previous.snapshotVersion, toVersion: next.snapshotVersion, fromCapturedAt: previous.capturedAt, toCapturedAt: next.capturedAt },
    },
  };
}

// ---------------- What-changed summaries (PRJ-5702) ----------------

export interface WhatChangedItem {
  type: MaterialReasonType;
  claimId?: string;
  key?: string;
  before?: string | null;
  after?: string | null;
  description: string;
}

export interface WhatChangedSummary {
  version: string;
  clusterId: string;
  since: string | null;
  fromVersion: number | null;
  toVersion: number | null;
  hasMaterialChanges: boolean;
  noMaterialChange: boolean;
  cosmeticOnly: boolean;
  materialChanges: WhatChangedItem[];
  summary: string;
  provenance: {
    ruleVersion: string;
    inputs: { since: string | null; versionCount: number; fromVersion: number | null; toVersion: number | null };
    timestamp: string | null;
  };
}

function reasonToItem(r: MaterialChangeReason): WhatChangedItem {
  return { type: r.type, ...(r.claimId ? { claimId: r.claimId } : {}), ...(r.key ? { key: r.key } : {}), ...(r.before !== undefined ? { before: r.before } : {}), ...(r.after !== undefined ? { after: r.after } : {}), description: r.description };
}

/**
 * Build a "what changed" diff between the latest version at/before `since` and the current
 * version. Empty diff always returns explicit `noMaterialChange: true` with a clear summary.
 */
export function buildWhatChanged(input: { clusterId: string; versions: ClusterVersionSnapshot[]; since?: string | null }): WhatChangedSummary {
  const sinceRaw = input.since && String(input.since).trim() ? new Date(String(input.since)) : null;
  const sinceIso = sinceRaw && Number.isFinite(sinceRaw.getTime()) ? sinceRaw.toISOString() : null;
  if (input.since && !sinceIso) throw new Error("Invalid since timestamp");
  const versions = input.versions
    .filter((v) => v.clusterId === input.clusterId)
    .slice()
    .sort((a, b) => a.snapshotVersion - b.snapshotVersion || a.capturedAt.localeCompare(b.capturedAt));
  if (versions.length === 0) {
    return {
      version: WHAT_CHANGED_VERSION,
      clusterId: input.clusterId,
      since: sinceIso,
      fromVersion: null,
      toVersion: null,
      hasMaterialChanges: false,
      noMaterialChange: true,
      cosmeticOnly: false,
      materialChanges: [],
      summary: "No material change: no cluster versions recorded.",
      provenance: { ruleVersion: WHAT_CHANGED_VERSION, inputs: { since: sinceIso, versionCount: 0, fromVersion: null, toVersion: null }, timestamp: null },
    };
  }
  const latest = versions[versions.length - 1];
  let baseline = versions[versions.length - 1];
  if (sinceIso) {
    const eligible = versions.filter((v) => Date.parse(v.capturedAt) <= Date.parse(sinceIso));
    baseline = eligible.length ? eligible[eligible.length - 1] : versions[0];
  } else if (versions.length > 1) {
    baseline = versions[0];
  }
  if (baseline.snapshotVersion === latest.snapshotVersion) {
    return {
      version: WHAT_CHANGED_VERSION,
      clusterId: input.clusterId,
      since: sinceIso,
      fromVersion: baseline.snapshotVersion,
      toVersion: latest.snapshotVersion,
      hasMaterialChanges: false,
      noMaterialChange: true,
      cosmeticOnly: false,
      materialChanges: [],
      summary: sinceIso ? `No material change since ${sinceIso} (at v${latest.snapshotVersion}).` : `No material change (only v${latest.snapshotVersion} recorded).`,
      provenance: { ruleVersion: WHAT_CHANGED_VERSION, inputs: { since: sinceIso, versionCount: versions.length, fromVersion: baseline.snapshotVersion, toVersion: latest.snapshotVersion }, timestamp: latest.capturedAt },
    };
  }
  const assessment = detectMaterialChange(baseline, latest);
  const materialChanges = assessment.reasons.map(reasonToItem);
  const has = assessment.material && materialChanges.length > 0;
  const summary = has
    ? `${materialChanges.length} material change(s) from v${baseline.snapshotVersion} to v${latest.snapshotVersion}: ${[...new Set(materialChanges.map((m) => m.type))].join(", ")}.`
    : assessment.cosmetic
      ? `No material change from v${baseline.snapshotVersion} to v${latest.snapshotVersion} (cosmetic edit only).`
      : `No material change from v${baseline.snapshotVersion} to v${latest.snapshotVersion}.`;
  return {
    version: WHAT_CHANGED_VERSION,
    clusterId: input.clusterId,
    since: sinceIso,
    fromVersion: baseline.snapshotVersion,
    toVersion: latest.snapshotVersion,
    hasMaterialChanges: has,
    noMaterialChange: !has,
    cosmeticOnly: !has && assessment.cosmetic,
    materialChanges,
    summary,
    provenance: { ruleVersion: WHAT_CHANGED_VERSION, inputs: { since: sinceIso, versionCount: versions.length, fromVersion: baseline.snapshotVersion, toVersion: latest.snapshotVersion }, timestamp: latest.capturedAt },
  };
}

// ---------------- Updates feed + events (PRJ-5704) ----------------

export type UpdateEventKind = "material_change" | "verdict_move" | "correction" | "timeline_event";

export interface UpdateEvent {
  version: string;
  eventId: string;
  clusterId: string;
  eventAt: string;
  eventDate: string;
  kind: UpdateEventKind;
  title: string;
  summary: string;
  reasons: MaterialChangeReason[];
  topics: string[];
  entities: string[];
  citations: TimelineCitation[];
  idempotencyKey: string;
  provenance: { ruleVersion: string; fromVersion?: number; toVersion?: number; inputHash?: string };
}

/** Build a timeline/update entry from a material change; cosmetic/no-op changes return null. */
export function buildUpdateEventFromChange(input: {
  assessment: MaterialChangeAssessment;
  previous: ClusterVersionSnapshot;
  next: ClusterVersionSnapshot;
}): UpdateEvent | null {
  const { assessment, next } = input;
  if (!assessment.material) return null;
  const hasVerdictMove = assessment.reasons.some((r) => r.type.startsWith("verdict_"));
  const kind: UpdateEventKind = hasVerdictMove ? "verdict_move" : "material_change";
  const key = `${next.clusterId}|${assessment.fromVersion}|${assessment.toVersion}|${assessment.reasons.map((r) => `${r.type}:${r.claimId ?? r.key ?? ""}`).join(",")}`;
  const eventId = `upd_${hashText64(key).slice(0, 16)}`;
  const citations: TimelineCitation[] = next.sourceIds.length
    ? next.sourceIds.map((sourceId) => ({ memberId: `cluster-version:${next.snapshotVersion}`, sourceId, headline: next.headline, url: null, publishedAt: next.capturedAt }))
    : [{ memberId: `cluster-version:${next.snapshotVersion}`, sourceId: "cluster", headline: next.headline, url: null, publishedAt: next.capturedAt }];
  return {
    version: UPDATES_FEED_VERSION,
    eventId,
    clusterId: next.clusterId,
    eventAt: next.capturedAt,
    eventDate: next.capturedAt.slice(0, 10),
    kind,
    title: next.headline,
    summary: assessment.reasons.map((r) => r.description).join("; ").slice(0, 500),
    reasons: assessment.reasons,
    topics: next.topics ?? [],
    entities: next.entities ?? [],
    citations,
    idempotencyKey: key,
    provenance: { ruleVersion: UPDATES_FEED_VERSION, fromVersion: assessment.fromVersion, toVersion: assessment.toVersion, inputHash: hashText64(key).slice(0, 16) },
  };
}

/** Build a correction update event (retractions/corrections also appear in the feed). */
export function buildCorrectionUpdateEvent(input: {
  correctionId: string;
  clusterId: string;
  sourceId: string;
  eventAt: string;
  title: string;
  note: string;
  topics?: string[];
  entities?: string[];
  url?: string | null;
}): UpdateEvent {
  const key = `${input.clusterId}|correction|${input.correctionId}`;
  return {
    version: UPDATES_FEED_VERSION,
    eventId: `upd_${hashText64(key).slice(0, 16)}`,
    clusterId: input.clusterId,
    eventAt: input.eventAt,
    eventDate: input.eventAt.slice(0, 10),
    kind: "correction",
    title: input.title,
    summary: input.note.slice(0, 500),
    reasons: [{ type: "claim_changed", description: input.note.slice(0, 300) }],
    topics: input.topics ?? [],
    entities: input.entities ?? [],
    citations: [{ memberId: `correction:${input.correctionId}`, sourceId: input.sourceId, headline: input.title, url: input.url ?? null, publishedAt: input.eventAt }],
    idempotencyKey: key,
    provenance: { ruleVersion: UPDATES_FEED_VERSION, inputHash: hashText64(key).slice(0, 16) },
  };
}

export interface UpdatesFeedPage {
  version: string;
  events: UpdateEvent[];
  count: number;
  totalMatched: number;
  limit: number;
  cursor: string | null;
  nextCursor: string | null;
  hasMore: boolean;
  filters: { topic: string | null; entity: string | null };
  notes: string[];
}

function parseFeedCursor(cursor: string): { at: string; id: string } {
  const idx = cursor.indexOf("|");
  if (idx <= 0 || idx === cursor.length - 1) throw new Error("Invalid updates cursor");
  return { at: cursor.slice(0, idx), id: cursor.slice(idx + 1) };
}

function tagMatches(tags: string[] | undefined, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (tags ?? []).some((t) => String(t).toLowerCase() === q || String(t).toLowerCase().includes(q));
}

/** Cursor-paginated updates feed (newest first), deduplicated by eventId, stable across replay. */
export function paginateUpdatesFeed(
  inputEvents: UpdateEvent[],
  opts: { cursor?: string | null; limit?: number; topic?: string | null; entity?: string | null } = {},
): UpdatesFeedPage {
  const limit = Math.max(1, Math.min(100, Number.isFinite(Number(opts.limit)) ? Math.floor(Number(opts.limit)) : 20));
  const topic = opts.topic && opts.topic.trim() ? opts.topic.trim() : null;
  const entity = opts.entity && opts.entity.trim() ? opts.entity.trim() : null;
  const cursorRaw = opts.cursor && opts.cursor.trim() ? opts.cursor.trim() : null;
  const cursor = cursorRaw ? parseFeedCursor(cursorRaw) : null;
  // Deduplicate by eventId (idempotent event identity) and sort newest first, eventId tiebreak.
  const byId = new Map<string, UpdateEvent>();
  for (const e of inputEvents) if (e && e.eventId && !byId.has(e.eventId)) byId.set(e.eventId, e);
  const all = [...byId.values()].sort((a, b) => b.eventAt.localeCompare(a.eventAt) || b.eventId.localeCompare(a.eventId));
  const matched = all
    .filter((e) => (topic ? tagMatches(e.topics, topic) : true))
    .filter((e) => (entity ? tagMatches(e.entities, entity) : true));
  const remaining = cursor
    ? matched.filter((e) => e.eventAt < cursor.at || (e.eventAt === cursor.at && e.eventId < cursor.id))
    : matched;
  const events = remaining.slice(0, limit);
  const hasMore = remaining.length > limit;
  const last = events[events.length - 1];
  return {
    version: UPDATES_FEED_VERSION,
    events,
    count: events.length,
    totalMatched: matched.length,
    limit,
    cursor: cursorRaw,
    nextCursor: hasMore && last ? `${last.eventAt}|${last.eventId}` : null,
    hasMore,
    filters: { topic, entity },
    notes: [
      "Cursor is stable (eventAt desc, eventId desc); replaying from nextCursor yields no duplicates or gaps for the same event set.",
      "Only material changes, verdict moves, corrections and explicit timeline events are included; cosmetic edits never trigger entries/alerts.",
    ],
  };
}

// ---------------- Historical context linking (PRJ-5705) ----------------

export interface RelatedClusterInput {
  clusterId: string;
  headline: string;
  excerpt?: string | null;
  eventDate?: string | null;
  topics?: string[];
  entities?: string[];
  sourceIds?: string[];
}

export type HistoricalRelationship = "follow_up" | "earlier" | "reaction" | "sequel" | "anniversary" | "same_inquiry" | "same_names";

export interface HistoricalLink {
  version: string;
  fromClusterId: string;
  toClusterId: string;
  relationship: HistoricalRelationship;
  label: string;
  confidence: number;
  weak: boolean;
  sharedEntities: string[];
  sharedTopics: string[];
  daysApart: number | null;
  reason: string;
  provenance: { ruleVersion: string; method: string; inputs: string[] };
}

const ENTITY_STOPWORDS = new Set(["The", "A", "An", "This", "That", "New", "UK", "US", "EU", "In", "On", "At", "After", "Before", "Why", "How", "What", "Who", "When", "Where", "It", "He", "She", "They", "We", "You", "I", "But", "And", "Or", "For", "From", "With", "As", "To", "Of"]);

/** Derive simple proper-noun/acronym entities from headline/excerpt metadata. */
export function extractEntities(text: string): string[] {
  const out = new Set<string>();
  const s = String(text ?? "");
  const re = /\b(?:[A-Z][a-zA-Z0-9'-]+(?:\s+[A-Z][a-zA-Z0-9'-]+){0,2}|[A-Z]{2,6})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const raw = m[0].trim();
    const first = raw.split(/\s+/)[0];
    if (!raw || ENTITY_STOPWORDS.has(first) || raw.length < 2) continue;
    if (/^(?:The|A|An|This|That|These|Those)$/i.test(raw)) continue;
    out.add(raw.toLowerCase());
  }
  return [...out].sort();
}

/** Whole countries and unions. Two stories that share only one of these are not about the same thing. */
const BROAD_PLACES = new Set(["uk", "u.k", "u.k.", "us", "u.s", "u.s.", "usa", "eu", "britain", "great britain", "united kingdom", "united states", "america", "england", "scotland", "wales", "northern ireland", "ireland", "europe", "australia", "india", "china", "russia", "france", "germany", "canada"]);

const INQUIRY_CUES = /\b(inquiry|inquest|hearing|probe|investigation|trial|court|committee|review|watchdog|report|audit|lawsuit|case)\b/i;
const ANNIVERSARY_CUES = /\b(anniversary|one year|two years|five years|years? since|marks? .*years?|remembering|memorial)\b/i;
const SEQUEL_CUES = /\b(sequel|prequel|spin[- ]?off|reboot|season (?:2|two)|part (?:2|ii|two))\b/i;
const REACTION_CUES = /\b(reacts?|responds?|condemns?|condemned|hits? back|backlash|criticis\w*|denounc\w*|defends?|praises?|hails?|urges?|protests?|rall(?:y|ies))\b/i;

const REL_LABEL: Record<HistoricalRelationship, string> = {
  follow_up: "Follow-up",
  earlier: "Earlier report",
  reaction: "Reaction",
  same_names: "Same people or places",
  sequel: "Sequel",
  anniversary: "Anniversary",
  same_inquiry: "Same inquiry",
};

/**
 * Link a story to others that name the same people or places. A name is a capitalised word that never appears without
 * its capital in the text to hand, so "Get" does not count. Names in many stories, such as a president's, count for less.
 * Weak links carry confidence and can be excluded with `includeWeak:false` or a `minConfidence` threshold.
 */
export function linkHistoricalContext(
  target: RelatedClusterInput,
  candidates: RelatedClusterInput[],
  opts: { minConfidence?: number; includeWeak?: boolean; maxLinks?: number } = {},
): HistoricalLink[] {
  const minConfidence = Number.isFinite(Number(opts.minConfidence)) ? Math.max(0, Math.min(1, Number(opts.minConfidence))) : 0.55;
  const includeWeak = opts.includeWeak !== false;
  const maxLinks = Math.max(1, Math.min(50, Math.floor(opts.maxLinks ?? 10)));
  const textOf = (c: RelatedClusterInput) => `${c.headline}. ${c.excerpt ?? ""}`;
  const targetText = textOf(target);
  const usable = candidates.filter((c) => c && c.clusterId && c.clusterId !== target.clusterId);
  const ordinary = ordinaryWords([targetText, ...usable.map(textOf)]);
  const namesOf = (c: RelatedClusterInput) => new Map([...findNames(textOf(c), ordinary), ...(c.entities ?? []).map((e) => ({ key: e.toLowerCase().split(" ").at(-1)!, text: e }))].map((n) => [n.key, n.text.toLowerCase()]));
  const wordsOf = (c: RelatedClusterInput, names: Map<string, string>) => new Set(contentTokens(c.headline).map((w) => w.replace(/(?:ing|ed|es|s)$/, "")).filter((w) => w.length > 3 && !names.has(w)));
  const targetNames = namesOf(target);
  const targetWords = wordsOf(target, targetNames);
  const targetTopics = new Set((target.topics ?? []).map((t) => t.toLowerCase()));
  const targetTime = target.eventDate ? Date.parse(target.eventDate) : NaN;
  const candidateNames = usable.map(namesOf);
  const used = new Map<string, number>();
  for (const names of candidateNames) for (const k of names.keys()) if (targetNames.has(k)) used.set(k, (used.get(k) ?? 0) + 1);
  const isCommon = (k: string) => usable.length >= 50 && (used.get(k) ?? 0) / usable.length > 0.03;
  const links: HistoricalLink[] = [];
  for (const [i, cand] of usable.entries()) {
    const candNames = candidateNames[i];
    const sharedKeys = [...targetNames.keys()].filter((k) => candNames.has(k) && (candNames.get(k)!.includes(targetNames.get(k)!) || targetNames.get(k)!.includes(candNames.get(k)!))).sort();
    const sharedEntities = sharedKeys.map((k) => (targetNames.get(k)!.length <= candNames.get(k)!.length ? targetNames.get(k)! : candNames.get(k)!));
    const candTopics = new Set((cand.topics ?? []).map((x) => x.toLowerCase()));
    const sharedTopics = [...targetTopics].filter((t) => candTopics.has(t)).sort();
    if (sharedEntities.length === 0 && sharedTopics.length === 0) continue;
    const candText = textOf(cand);
    const sharedWords = [...wordsOf(cand, candNames)].filter((w) => targetWords.has(w)).length;
    const candTime = cand.eventDate ? Date.parse(cand.eventDate) : NaN;
    const gap = candTime - targetTime;
    const daysApart = Number.isFinite(gap) ? Math.round(Math.abs(gap) / 86_400_000) : null;
    const rare = sharedKeys.filter((k, n) => !isCommon(k) && !BROAD_PLACES.has(sharedEntities[n]!)).length;
    const connected = sharedKeys.length > 0 && (rare > 0 || sharedWords > 0);
    let relationship: HistoricalRelationship = "same_names";
    let cueHit = "";
    if (connected && (ANNIVERSARY_CUES.test(targetText) || ANNIVERSARY_CUES.test(candText))) {
      relationship = "anniversary";
      cueHit = "anniversary wording";
    } else if (connected && (SEQUEL_CUES.test(target.headline) || SEQUEL_CUES.test(cand.headline))) {
      relationship = "sequel";
      cueHit = "sequel wording";
    } else if (connected && INQUIRY_CUES.test(targetText) && INQUIRY_CUES.test(candText)) {
      relationship = "same_inquiry";
      cueHit = "both about an inquiry or case";
    } else if (connected && gap >= 0 && REACTION_CUES.test(candText) && !REACTION_CUES.test(target.headline)) {
      relationship = "reaction";
      cueHit = "reaction wording";
    } else if (connected && gap > 0 && daysApart! <= 30) {
      relationship = "follow_up";
    } else if (connected && gap < 0 && daysApart! <= 30) {
      relationship = "earlier";
    }
    let confidence = 0.2 + 0.2 * Math.min(2, rare) + 0.07 * Math.min(2, sharedKeys.length - rare) + 0.1 * Math.min(2, sharedKeys.length ? sharedWords : 0);
    if (sharedTopics.length > 0) confidence += 0.1;
    if (cueHit) confidence += 0.15;
    if (daysApart !== null) {
      if (relationship === "anniversary" && daysApart >= 300) confidence += 0.2;
      else if (daysApart <= 7) confidence += 0.15;
      else if (daysApart <= 30) confidence += 0.07;
      else if (daysApart > 730 && relationship !== "anniversary") confidence -= 0.1;
    }
    confidence = Math.round(Math.max(0.05, Math.min(0.95, confidence)) * 100) / 100;
    const weak = confidence < minConfidence;
    if (weak && !includeWeak) continue;
    const reason = `${REL_LABEL[relationship]}: ${sharedEntities.length ? `both name ${sharedEntities.slice(0, 4).join(", ")}` : `only the topic is shared (${sharedTopics.join(", ")})`}${cueHit ? `; ${cueHit}` : ""}${daysApart !== null ? `; ${daysApart} ${daysApart === 1 ? "day" : "days"} apart` : ""}`;
    links.push({
      version: HISTORICAL_LINKS_VERSION,
      fromClusterId: target.clusterId,
      toClusterId: cand.clusterId,
      relationship,
      label: REL_LABEL[relationship],
      confidence,
      weak,
      sharedEntities,
      sharedTopics,
      daysApart,
      reason,
      provenance: { ruleVersion: HISTORICAL_LINKS_VERSION, method: "shared-names-words-topics", inputs: [target.clusterId, cand.clusterId] },
    });
  }
  // The same headline in another group is the same report, not a related one.
  const plain = (h: string) => h.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const headlineOf = new Map(usable.map((c) => [c.clusterId, plain(c.headline)]));
  const seen = new Set([plain(target.headline)]);
  return links
    .sort((a, b) => b.confidence - a.confidence || a.toClusterId.localeCompare(b.toClusterId))
    .filter((l) => {
      const h = headlineOf.get(l.toClusterId)!;
      return !seen.has(h) && Boolean(seen.add(h));
    })
    .slice(0, maxLinks);
}

// ---------------- Snapshot parsing / validation (used by admin version ingest) ----------------

export interface ParsedSnapshotInput {
  snapshotVersion?: number;
  capturedAt?: string;
  headline: string;
  claims: ClusterClaimSnapshot[];
  numbers: ClusterNumberSnapshot[];
  verdicts: { claimId: string; verdict: string }[];
  lifecycle?: string | null;
  topics: string[];
  entities: string[];
  sourceIds: string[];
}

export function parseClusterSnapshotInput(raw: unknown): { ok: true; value: ParsedSnapshotInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const headline = typeof o.headline === "string" ? o.headline.trim() : "";
  if (!headline) errors.push("headline is required");
  let snapshotVersion: number | undefined;
  if (o.version !== undefined) {
    const n = Number(o.version);
    if (!Number.isInteger(n) || n < 1) errors.push("version must be a positive integer");
    else snapshotVersion = n;
  }
  let capturedAt: string | undefined;
  if (o.capturedAt !== undefined) {
    const t = Date.parse(String(o.capturedAt));
    if (!Number.isFinite(t)) errors.push("capturedAt must be a valid ISO date-time");
    else capturedAt = new Date(t).toISOString();
  }
  const claims: ClusterClaimSnapshot[] = [];
  if (o.claims !== undefined) {
    if (!Array.isArray(o.claims)) errors.push("claims must be an array");
    else {
      for (const c of o.claims) {
        const co = c && typeof c === "object" ? (c as Record<string, unknown>) : {};
        if (typeof co.id !== "string" || !co.id.trim()) { errors.push("claim id is required"); continue; }
        if (typeof co.text !== "string" || !co.text.trim()) { errors.push(`claim ${co.id} text is required`); continue; }
        claims.push({ id: co.id.trim(), text: co.text.trim().slice(0, 500), ...(typeof co.verdict === "string" && co.verdict.trim() ? { verdict: co.verdict.trim() } : {}) });
      }
    }
  }
  const numbers: ClusterNumberSnapshot[] = [];
  if (o.numbers !== undefined) {
    if (!Array.isArray(o.numbers)) errors.push("numbers must be an array");
    else {
      for (const n of o.numbers) {
        const no = n && typeof n === "object" ? (n as Record<string, unknown>) : {};
        if (typeof no.key !== "string" || !no.key.trim()) { errors.push("number key is required"); continue; }
        if (typeof no.value !== "string" && typeof no.value !== "number") { errors.push(`number ${no.key} value must be string or number`); continue; }
        numbers.push({ key: no.key.trim(), value: no.value });
      }
    }
  }
  const verdicts: { claimId: string; verdict: string }[] = [];
  if (o.verdicts !== undefined) {
    if (!Array.isArray(o.verdicts)) errors.push("verdicts must be an array");
    else {
      for (const v of o.verdicts) {
        const vo = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
        if (typeof vo.claimId !== "string" || !vo.claimId.trim() || typeof vo.verdict !== "string" || !vo.verdict.trim()) { errors.push("verdict requires claimId and verdict"); continue; }
        verdicts.push({ claimId: vo.claimId.trim(), verdict: vo.verdict.trim() });
      }
    }
  }
  const strArr = (v: unknown, field: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) { errors.push(`${field} must be an array of strings`); return []; }
    return (v as string[]).map((x) => x.trim()).filter(Boolean);
  };
  const topics = strArr(o.topics, "topics");
  const entities = strArr(o.entities, "entities");
  const sourceIds = strArr(o.sourceIds, "sourceIds");
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      ...(snapshotVersion !== undefined ? { snapshotVersion } : {}),
      ...(capturedAt !== undefined ? { capturedAt } : {}),
      headline,
      claims,
      numbers,
      verdicts,
      lifecycle: typeof o.lifecycle === "string" ? o.lifecycle : null,
      topics,
      entities,
      sourceIds,
    },
  };
}
