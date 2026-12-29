/**
 * Projects CNT integration contracts: draft creation, status/copy sync, traceability links,
 * queue read model, least-privilege service credential policy and history backfill planning
 * (PRJ-5922, PRJ-5923, PRJ-5924, PRJ-5925, PRJ-5926, PRJ-5927, PRJ-5928).
 * Offline/deterministic; external Projects API writes are represented by adapter payloads.
 */
import { hashText64 } from "./memeDedupe";

export const PROJECTS_CNT_VERSION = "projects-cnt-v1";
export const PROJECTS_CNT_AUTH_VERSION = "projects-cnt-auth-v1";
export const PROJECTS_QUEUE_VIEW_VERSION = "projects-queue-view-v1";
export const PROJECTS_CNT_BACKFILL_VERSION = "projects-cnt-backfill-v1";

export const PROJECTS_CNT_ALLOWED_SCOPES = ["cnt:create", "cnt:update", "cnt:read"] as const;
export type ProjectsCntScope = (typeof PROJECTS_CNT_ALLOWED_SCOPES)[number];

export function validateProjectsCredentialScopes(scopes: string[]): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!Array.isArray(scopes) || scopes.length === 0) errors.push("at least one scoped credential permission is required");
  for (const s of scopes ?? []) {
    if (!(PROJECTS_CNT_ALLOWED_SCOPES as readonly string[]).includes(s)) errors.push(`scope "${s}" is not allowed for Projects CNT integration (least-privilege)`);
  }
  return { ok: errors.length === 0, errors };
}

export function canProjectsCredentialPerform(scopes: string[], action: string): boolean {
  if (!validateProjectsCredentialScopes(scopes).ok) return false;
  if (action === "cnt:create") return scopes.includes("cnt:create");
  if (action === "cnt:update") return scopes.includes("cnt:update");
  if (action === "cnt:read") return scopes.includes("cnt:read") || scopes.includes("cnt:create") || scopes.includes("cnt:update");
  return false;
}

export interface ProjectsServiceCredential {
  version: string;
  credentialId: string;
  agent: string;
  scopes: ProjectsCntScope[];
  vaultRef: string;
  active: boolean;
  createdAt: string;
  rotatedAt: string | null;
  previousCredentialId: string | null;
  rotationNote: string | null;
}

/** Build metadata-only credential descriptor (secret lives in vault, never returned here). */
export function buildProjectsServiceCredential(input: { agent: string; scopes?: string[]; now?: Date; credentialId?: string }): ProjectsServiceCredential {
  const scopes = (input.scopes ?? ["cnt:create", "cnt:update", "cnt:read"]) as ProjectsCntScope[];
  const validation = validateProjectsCredentialScopes(scopes);
  if (!validation.ok) throw new Error(`Invalid Projects credential scopes: ${validation.errors.join("; ")}`);
  const now = (input.now ?? new Date()).toISOString();
  const agent = input.agent.trim();
  if (!agent) throw new Error("agent is required");
  return {
    version: PROJECTS_CNT_AUTH_VERSION,
    credentialId: input.credentialId?.trim() || `pcnt_${hashText64(`${agent}|${scopes.join(",")}|vault://biaslens/projects-cnt|${now}`).slice(0, 16)}`,
    agent,
    scopes: [...new Set(scopes)].sort() as ProjectsCntScope[],
    vaultRef: "vault://biaslens/projects-cnt",
    active: true,
    createdAt: now,
    rotatedAt: null,
    previousCredentialId: null,
    rotationNote: null,
  };
}

/** Rotate credential metadata: new id/scopes, previous marked inactive, audit note retained. */
export function rotateProjectsCredential(
  previous: ProjectsServiceCredential,
  input: { now?: Date; reason: string; scopes?: string[] },
): { previous: ProjectsServiceCredential; next: ProjectsServiceCredential; audit: { at: string; previousCredentialId: string; nextCredentialId: string; reason: string; vaultRef: string } } {
  const reason = input.reason.trim();
  if (!reason) throw new Error("rotation reason is required");
  const now = input.now ?? new Date();
  const scopes = input.scopes ?? previous.scopes;
  const next = buildProjectsServiceCredential({ agent: previous.agent, scopes, now, credentialId: `pcnt_${hashText64(`${previous.credentialId}|rotate|${now.toISOString()}|${reason}`).slice(0, 16)}` });
  next.rotatedAt = now.toISOString();
  next.previousCredentialId = previous.credentialId;
  next.rotationNote = reason;
  const old = { ...previous, active: false, rotatedAt: now.toISOString(), rotationNote: `rotated out: ${reason}` };
  return {
    previous: old,
    next,
    audit: { at: now.toISOString(), previousCredentialId: old.credentialId, nextCredentialId: next.credentialId, reason, vaultRef: next.vaultRef },
  };
}

// ---------------- CNT draft / sync / linkage (PRJ-5922..5925) ----------------

export type CntStatus = "draft" | "scheduled" | "posted" | "failed";
export const CNT_ALLOWED_TRANSITIONS: Record<CntStatus, CntStatus[]> = {
  draft: ["scheduled", "failed"],
  scheduled: ["posted", "failed"],
  posted: [],
  failed: ["draft", "scheduled"],
};

export interface CntRightsFlags {
  sourceLicensed: boolean;
  imageRights: "owned" | "licensed" | "cc0" | "none";
  templateRights: "owned" | "licensed" | "cc0" | "none";
  attribution: string | null;
}

export interface CntRecord {
  version: string;
  cntId: string;
  idempotencyKey: string;
  handoffId: string;
  briefId: string;
  storyId: string;
  clusterId: string;
  claimId: string | null;
  agent: string;
  caption: string;
  longDescription: string;
  altText: string;
  captionVersion: number;
  targetSlot: string | null;
  status: CntStatus;
  rights: CntRightsFlags;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  syncedAt: string;
  manualEditedAt: string | null;
  postedAt: string | null;
  copySyncedAt: string | null;
  links: { self: string; projects: string; story: string; cluster: string; brief: string; claim: string | null };
}

export function makeCntId(handoffId: string): string {
  return `cnt_${hashText64(`projects-cnt|${handoffId}`).slice(0, 16)}`;
}

export interface CntDraftInput {
  handoffId: string;
  briefId: string;
  storyId: string;
  clusterId: string;
  claimId?: string | null;
  agent: string;
  caption: string;
  longDescription?: string;
  altText?: string;
  targetSlot?: string | null;
  rights: CntRightsFlags;
  captionVersion?: number;
  now?: Date;
}

/** Create CNT draft for a meme handoff (idempotent by handoffId; duplicate handoffs never duplicate CNT). */
export function createCntDraft(existing: CntRecord[], input: CntDraftInput): { created: boolean; duplicate: boolean; record: CntRecord; cnts: CntRecord[] } {
  const handoffId = input.handoffId.trim();
  if (!handoffId) throw new Error("handoffId is required");
  if (!input.briefId?.trim() || !input.storyId?.trim() || !input.clusterId?.trim()) throw new Error("briefId, storyId and clusterId are required");
  if (!input.caption?.trim()) throw new Error("caption is required");
  const idem = `cnt:handoff:${handoffId}`;
  const prior = existing.find((c) => c.idempotencyKey === idem || c.handoffId === handoffId);
  if (prior) return { created: false, duplicate: true, record: prior, cnts: existing };
  const now = (input.now ?? new Date()).toISOString();
  const cntId = makeCntId(handoffId);
  const caption = input.caption.trim();
  const longDescription = (input.longDescription ?? "").trim();
  const altText = (input.altText ?? caption).trim();
  const record: CntRecord = {
    version: PROJECTS_CNT_VERSION,
    cntId,
    idempotencyKey: idem,
    handoffId,
    briefId: input.briefId.trim(),
    storyId: input.storyId.trim(),
    clusterId: input.clusterId.trim(),
    claimId: input.claimId?.trim() || null,
    agent: input.agent.trim() || "unknown-agent",
    caption,
    longDescription,
    altText,
    captionVersion: Math.max(1, Math.floor(Number(input.captionVersion ?? 1) || 1)),
    targetSlot: input.targetSlot?.trim() || null,
    status: "draft",
    rights: { ...input.rights },
    failureReason: null,
    createdAt: now,
    updatedAt: now,
    syncedAt: now,
    manualEditedAt: null,
    postedAt: null,
    copySyncedAt: null,
    links: {
      self: `/api/v1/projects/cnt/${cntId}`,
      projects: `projects://cnt/${cntId}`,
      story: `/api/v1/stories/${input.storyId.trim()}`,
      cluster: `/api/v1/clusters/${input.clusterId.trim()}/bundle`,
      brief: `/api/v1/briefs/${input.briefId.trim()}`,
      claim: input.claimId?.trim() ? `/api/v1/claims/${input.claimId.trim()}` : null,
    },
  };
  return { created: true, duplicate: false, record, cnts: [...existing, record] };
}

export interface CntStatusSyncResult {
  applied: boolean;
  conflict: boolean;
  reason: string | null;
  record: CntRecord;
  transition: { from: CntStatus; to: CntStatus; at: string; reason: string | null } | null;
}

/** Sync status from meme job/posting outcome; manual CNT edits are never silently overwritten. */
export function syncCntStatus(
  record: CntRecord,
  input: { to: CntStatus; at?: Date; reason?: string | null; force?: boolean },
): CntStatusSyncResult {
  const at = (input.at ?? new Date()).toISOString();
  if (record.manualEditedAt && !input.force) {
    return { applied: false, conflict: true, reason: "manual_edit_conflict", record, transition: null };
  }
  if (record.status === input.to) {
    return { applied: false, conflict: false, reason: "already_in_status", record, transition: null };
  }
  if (!CNT_ALLOWED_TRANSITIONS[record.status].includes(input.to)) {
    return { applied: false, conflict: true, reason: `invalid_transition:${record.status}->${input.to}`, record, transition: null };
  }
  const reason = input.reason?.trim() || (input.to === "failed" ? "posting_failed" : null);
  const updated: CntRecord = {
    ...record,
    status: input.to,
    updatedAt: at,
    syncedAt: at,
    failureReason: input.to === "failed" ? reason : null,
    postedAt: input.to === "posted" ? at : record.postedAt,
  };
  return { applied: true, conflict: false, reason: null, record: updated, transition: { from: record.status, to: input.to, at, reason } };
}

export interface CntCopySyncResult {
  applied: boolean;
  conflict: boolean;
  reason: string | null;
  record: CntRecord;
  copy: { caption: string; longDescription: string; altText: string; version: number; syncedAt: string };
}

/** Push final posted caption/description/alt-text with version; detects version mismatch/manual edits. */
export function syncCntCopy(
  record: CntRecord,
  input: { caption: string; longDescription: string; altText?: string | null; version: number; now?: Date; force?: boolean },
): CntCopySyncResult {
  const now = (input.now ?? new Date()).toISOString();
  if (record.manualEditedAt && !input.force) return { applied: false, conflict: true, reason: "manual_edit_conflict", record, copy: { caption: input.caption, longDescription: input.longDescription, altText: input.altText ?? input.caption, version: input.version, syncedAt: now } };
  if (!Number.isFinite(Number(input.version)) || input.version < record.captionVersion) {
    return { applied: false, conflict: true, reason: "version_mismatch", record, copy: { caption: input.caption, longDescription: input.longDescription, altText: input.altText ?? input.caption, version: input.version, syncedAt: now } };
  }
  const caption = input.caption.trim();
  if (!caption) return { applied: false, conflict: true, reason: "caption_required", record, copy: { caption: input.caption, longDescription: input.longDescription, altText: input.altText ?? input.caption, version: input.version, syncedAt: now } };
  const copy = { caption, longDescription: input.longDescription.trim(), altText: (input.altText ?? caption).trim(), version: Math.floor(input.version), syncedAt: now };
  const updated: CntRecord = {
    ...record,
    caption: copy.caption,
    longDescription: copy.longDescription,
    altText: copy.altText,
    captionVersion: copy.version,
    copySyncedAt: now,
    updatedAt: now,
    syncedAt: now,
  };
  return { applied: true, conflict: false, reason: null, record: updated, copy };
}

/** Compare CNT stored copy with final posted text; reports version mismatch and differing fields. */
export function detectCntCopyDrift(record: CntRecord, posted: { caption: string; longDescription: string; altText: string; version: number }): { matches: boolean; versionMismatch: boolean; mismatches: string[] } {
  const mismatches: string[] = [];
  if (record.caption !== posted.caption.trim()) mismatches.push("caption");
  if (record.longDescription !== posted.longDescription.trim()) mismatches.push("longDescription");
  if (record.altText !== posted.altText.trim()) mismatches.push("altText");
  const versionMismatch = record.captionVersion !== posted.version;
  return { matches: mismatches.length === 0 && !versionMismatch, versionMismatch, mismatches };
}

export function markCntManualEdit(record: CntRecord, at: Date = new Date()): CntRecord {
  return { ...record, manualEditedAt: at.toISOString(), updatedAt: at.toISOString() };
}

/** Build linkage index and bidirectional lookups (PRJ-5925). */
export function buildCntLinkIndex(records: CntRecord[]): {
  byCnt: Record<string, CntRecord>;
  byStory: Record<string, string[]>;
  byCluster: Record<string, string[]>;
  byBrief: Record<string, string[]>;
  byClaim: Record<string, string[]>;
} {
  const byCnt: Record<string, CntRecord> = {};
  const byStory: Record<string, string[]> = {};
  const byCluster: Record<string, string[]> = {};
  const byBrief: Record<string, string[]> = {};
  const byClaim: Record<string, string[]> = {};
  for (const r of records.slice().sort((a, b) => a.cntId.localeCompare(b.cntId))) {
    byCnt[r.cntId] = r;
    (byStory[r.storyId] ??= []).push(r.cntId);
    (byCluster[r.clusterId] ??= []).push(r.cntId);
    (byBrief[r.briefId] ??= []).push(r.cntId);
    if (r.claimId) (byClaim[r.claimId] ??= []).push(r.cntId);
  }
  return { byCnt, byStory, byCluster, byBrief, byClaim };
}

export function resolveCntTraceability(records: CntRecord[], query: { cntId?: string; storyId?: string; clusterId?: string; briefId?: string; claimId?: string }): {
  found: boolean;
  query: typeof query;
  matches: { cntId: string; storyId: string; clusterId: string; briefId: string; claimId: string | null; agent: string; status: CntStatus; handoffId: string }[];
  fromStory: Record<string, string[]>;
} {
  const index = buildCntLinkIndex(records);
  let ids: string[] = [];
  if (query.cntId) ids = index.byCnt[query.cntId] ? [query.cntId] : [];
  else if (query.briefId) ids = index.byBrief[query.briefId] ?? [];
  else if (query.claimId) ids = index.byClaim[query.claimId] ?? [];
  else if (query.storyId) ids = index.byStory[query.storyId] ?? [];
  else if (query.clusterId) ids = index.byCluster[query.clusterId] ?? [];
  const matches = ids.map((id) => index.byCnt[id]).filter(Boolean).map((r) => ({ cntId: r.cntId, storyId: r.storyId, clusterId: r.clusterId, briefId: r.briefId, claimId: r.claimId, agent: r.agent, status: r.status, handoffId: r.handoffId }));
  return { found: matches.length > 0, query, matches, fromStory: index.byStory };
}

// ---------------- Queue view read model (PRJ-5926) ----------------

export interface ProjectsQueueViewInput {
  now?: Date;
  claimsAsOf?: string | null;
  maxStaleMinutes?: number;
  claims: { claimId: string; storyId: string; clusterId: string; agent: string; status: string; targetSlot?: string | null; expiresAt?: string | null }[];
  cns: { cntId: string; storyId: string; clusterId: string; status: CntStatus; targetSlot?: string | null; captionVersion?: number }[];
  cooldowns: { kind: "topic" | "entity" | "format"; value: string; expiresAt: string }[];
}

export interface ProjectsQueueView {
  version: string;
  generatedAt: string;
  asOf: string | null;
  stale: boolean;
  staleReason: string | null;
  maxStaleMinutes: number;
  totals: { activeClaims: number; upcomingSlots: number; scheduledCns: number; activeCooldowns: number; doubleBookedSlots: number };
  upcomingSlots: { slot: string; claimIds: string[]; cntIds: string[]; doubleBooked: boolean; cooldownConflicts: string[] }[];
  cooldownState: { kind: string; value: string; expiresAt: string; active: boolean }[];
  notes: string[];
}

/** Read model for Projects content calendar combining claims, CNT drafts and cooldown state. */
export function buildProjectsQueueView(input: ProjectsQueueViewInput): ProjectsQueueView {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const maxStaleMinutes = Number.isFinite(Number(input.maxStaleMinutes)) ? Math.max(1, Number(input.maxStaleMinutes)) : 15;
  const asOfMs = input.claimsAsOf ? Date.parse(input.claimsAsOf) : NaN;
  const stale = !Number.isFinite(asOfMs) ? true : nowMs - asOfMs > maxStaleMinutes * 60_000;
  const staleReason = !Number.isFinite(asOfMs) ? "claims_timestamp_missing" : stale ? `claims_stale_older_than_${maxStaleMinutes}m` : null;
  const activeClaims = input.claims.filter((c) => c.status === "active" && (!c.expiresAt || Date.parse(c.expiresAt) > nowMs));
  const activeCooldowns = input.cooldowns.map((c) => ({ kind: c.kind, value: c.value, expiresAt: c.expiresAt, active: Date.parse(c.expiresAt) > nowMs }));
  const activeCooldownList = activeCooldowns.filter((c) => c.active);
  const slotMap = new Map<string, { claimIds: string[]; cntIds: string[]; cooldownConflicts: string[] }>();
  for (const c of activeClaims) {
    if (!c.targetSlot) continue;
    const cur = slotMap.get(c.targetSlot) ?? { claimIds: [], cntIds: [], cooldownConflicts: [] };
    if (!cur.claimIds.includes(c.claimId)) cur.claimIds.push(c.claimId);
    slotMap.set(c.targetSlot, cur);
  }
  for (const c of input.cns) {
    if (!c.targetSlot) continue;
    const cur = slotMap.get(c.targetSlot) ?? { claimIds: [], cntIds: [], cooldownConflicts: [] };
    if (!cur.cntIds.includes(c.cntId)) cur.cntIds.push(c.cntId);
    slotMap.set(c.targetSlot, cur);
  }
  const upcomingSlots = [...slotMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([slot, v]) => {
      const slotMs = Date.parse(slot);
      const near = Number.isFinite(slotMs) ? activeCooldownList.filter((cd) => Math.abs(Date.parse(cd.expiresAt) - slotMs) <= 60_000).map((cd) => `${cd.kind}:${cd.value}`) : [];
      return {
        slot,
        claimIds: v.claimIds.slice().sort(),
        cntIds: v.cntIds.slice().sort(),
        doubleBooked: v.claimIds.length > 1,
        cooldownConflicts: near,
      };
    });
  return {
    version: PROJECTS_QUEUE_VIEW_VERSION,
    generatedAt: now.toISOString(),
    asOf: Number.isFinite(asOfMs) ? new Date(asOfMs).toISOString() : null,
    stale,
    staleReason,
    maxStaleMinutes,
    totals: {
      activeClaims: activeClaims.length,
      upcomingSlots: upcomingSlots.length,
      scheduledCns: input.cns.filter((c) => c.status === "scheduled").length,
      activeCooldowns: activeCooldownList.length,
      doubleBookedSlots: upcomingSlots.filter((s) => s.doubleBooked).length,
    },
    upcomingSlots,
    cooldownState: activeCooldowns,
    notes: ["Read model matches active claim + CNT slot state; stale data is timestamped with staleReason.", "Double-booked slots are flagged rather than silently resolved."],
  };
}

// ---------------- History backfill planning (PRJ-5928) ----------------

export interface BackfillPostInput {
  postId: string;
  caption: string;
  postedAt: string;
  url?: string | null;
  storyIdHint?: string | null;
}

export interface BackfillStoryInput {
  storyId: string;
  clusterId: string;
  headline: string;
  excerpt?: string | null;
  publishedAt?: string | null;
}

export interface BackfillMatch {
  postId: string;
  storyId: string;
  clusterId: string;
  confidence: number;
  method: "story_id_hint" | "token_overlap";
  caption: string;
  postedAt: string;
}

export interface BackfillUnmatched {
  postId: string;
  caption: string;
  postedAt: string;
  reason: "no_confident_match" | "ambiguous_match" | "story_hint_not_found";
  candidates: { storyId: string; clusterId: string; confidence: number }[];
}

export interface ProjectsCntBackfillReport {
  version: string;
  generatedAt: string;
  policy: { minConfidence: number; ambiguityMargin: number; unmatchedRequiresApproval: true; neverGuess: true };
  totals: { posts: number; stories: number; matched: number; unmatched: number };
  matched: BackfillMatch[];
  unmatched: BackfillUnmatched[];
  provenance: { version: string; rule: string };
  notes: string[];
}

function tokenSet(text: string): Set<string> {
  const stop = new Set(["the", "and", "for", "with", "that", "this", "from", "after", "about", "into", "over", "says", "said", "new", "news"]);
  return new Set(String(text ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !stop.has(w)));
}
function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Match existing posts to stories only when confident; unmatched posts are listed and never guessed. */
export function planProjectsCntBackfill(input: {
  posts: BackfillPostInput[];
  stories: BackfillStoryInput[];
  minConfidence?: number;
  ambiguityMargin?: number;
  now?: Date;
}): ProjectsCntBackfillReport {
  const now = input.now ?? new Date();
  const minConfidence = Number.isFinite(Number(input.minConfidence)) ? Math.max(0.1, Math.min(1, Number(input.minConfidence))) : 0.6;
  const ambiguityMargin = Number.isFinite(Number(input.ambiguityMargin)) ? Math.max(0, Math.min(1, Number(input.ambiguityMargin))) : 0.05;
  const byStoryId = new Map(input.stories.map((s) => [s.storyId, s]));
  const matched: BackfillMatch[] = [];
  const unmatched: BackfillUnmatched[] = [];
  for (const post of input.posts.slice().sort((a, b) => a.postId.localeCompare(b.postId))) {
    if (post.storyIdHint) {
      const s = byStoryId.get(post.storyIdHint);
      if (s) {
        matched.push({ postId: post.postId, storyId: s.storyId, clusterId: s.clusterId, confidence: 1, method: "story_id_hint", caption: post.caption, postedAt: post.postedAt });
        continue;
      }
      unmatched.push({ postId: post.postId, caption: post.caption, postedAt: post.postedAt, reason: "story_hint_not_found", candidates: [] });
      continue;
    }
    const capTokens = tokenSet(post.caption);
    const scored = input.stories
      .map((s) => ({ storyId: s.storyId, clusterId: s.clusterId, confidence: Math.round(jaccard(capTokens, tokenSet(`${s.headline} ${s.excerpt ?? ""}`)) * 10000) / 10000 }))
      .filter((s) => s.confidence > 0)
      .sort((a, b) => b.confidence - a.confidence || a.storyId.localeCompare(b.storyId));
    if (scored.length === 0 || scored[0].confidence < minConfidence) {
      unmatched.push({ postId: post.postId, caption: post.caption, postedAt: post.postedAt, reason: "no_confident_match", candidates: scored.slice(0, 3) });
      continue;
    }
    if (scored.length > 1 && scored[0].confidence - scored[1].confidence < ambiguityMargin) {
      unmatched.push({ postId: post.postId, caption: post.caption, postedAt: post.postedAt, reason: "ambiguous_match", candidates: scored.slice(0, 3) });
      continue;
    }
    matched.push({ postId: post.postId, storyId: scored[0].storyId, clusterId: scored[0].clusterId, confidence: scored[0].confidence, method: "token_overlap", caption: post.caption, postedAt: post.postedAt });
  }
  return {
    version: PROJECTS_CNT_BACKFILL_VERSION,
    generatedAt: now.toISOString(),
    policy: { minConfidence, ambiguityMargin, unmatchedRequiresApproval: true, neverGuess: true },
    totals: { posts: input.posts.length, stories: input.stories.length, matched: matched.length, unmatched: unmatched.length },
    matched,
    unmatched,
    provenance: { version: PROJECTS_CNT_BACKFILL_VERSION, rule: "storyIdHint exact match OR unique token-overlap above minConfidence with ambiguity margin; unmatched never guessed" },
    notes: ["No CNT is created for unmatched posts without explicit approval.", "Backfill report lists matched/unmatched counts; use createBackfillCntDrafts to materialize matched drafts."],
  };
}

/** Materialize CNT drafts only for matched posts (and explicitly approved unmatched postIds). */
export function createBackfillCntDrafts(
  report: ProjectsCntBackfillReport,
  stories: BackfillStoryInput[],
  input: { approvedUnmatchedPostIds?: string[]; now?: Date; existing?: CntRecord[] } = {},
): { created: CntRecord[]; skippedUnmatched: string[]; skippedDuplicate: number } {
  const approved = new Set(input.approvedUnmatchedPostIds ?? []);
  const now = input.now ?? new Date();
  const storyById = new Map(stories.map((s) => [s.storyId, s]));
  let cnts = input.existing ?? [];
  const created: CntRecord[] = [];
  let skippedDuplicate = 0;
  for (const m of report.matched) {
    const story = storyById.get(m.storyId);
    const res = createCntDraft(cnts, {
      handoffId: `backfill:${m.postId}`,
      briefId: `backfill_brief:${m.postId}`,
      storyId: m.storyId,
      clusterId: m.clusterId,
      agent: "backfill-history",
      caption: m.caption,
      longDescription: `Backfilled from historical post ${m.postId} for story ${story?.headline ?? m.storyId}.`,
      altText: m.caption,
      targetSlot: m.postedAt,
      rights: { sourceLicensed: true, imageRights: "none", templateRights: "owned", attribution: story?.headline ?? null },
      now,
    });
    cnts = res.cnts;
    if (res.created) created.push(res.record);
    else skippedDuplicate++;
  }
  const skippedUnmatched = report.unmatched.filter((u) => !approved.has(u.postId)).map((u) => u.postId);
  for (const u of report.unmatched.filter((x) => approved.has(x.postId))) {
    const cand = u.candidates[0];
    if (!cand) continue;
    const res = createCntDraft(cnts, {
      handoffId: `backfill:${u.postId}`,
      briefId: `backfill_brief:${u.postId}`,
      storyId: cand.storyId,
      clusterId: cand.clusterId,
      agent: "backfill-history-approved",
      caption: u.caption,
      longDescription: `Approved backfill for historical post ${u.postId}.`,
      altText: u.caption,
      targetSlot: u.postedAt,
      rights: { sourceLicensed: true, imageRights: "none", templateRights: "owned", attribution: null },
      now,
    });
    cnts = res.cnts;
    if (res.created) created.push(res.record);
    else skippedDuplicate++;
  }
  return { created, skippedUnmatched, skippedDuplicate };
}
