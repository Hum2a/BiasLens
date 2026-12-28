/**
 * Backup snapshot / restore drill for D1 state (PRJ-6215).
 * Snapshots include stories, clusters (with moderation lifecycles), claims, feedback, audit history, corrections,
 * overrides, merges/cannot-links, raw archive metadata, incidents, cost analytics, reputation resets and source quarantines.
 * API keys/hashes are deliberately excluded (rotated separately via key management).
 */
import {
  type Claim,
  type Story,
  type StoryCluster,
  type Feedback,
  type CorrectionRecord,
  type ClusterMergeRecord,
  type CannotLinkRecord,
  type LabelOverrideRecord,
  type RawArchiveRecord,
  type IncidentRecord,
  type IncidentUpdateRecord,
  type AgentCostEvent,
  type AgentJobKillRecord,
  type ReputationReset,
  type SourceQuarantineRecord,
} from "@biaslens/shared";
import { sha256Hex } from "@biaslens/core";
import type { AuditEventRecord, HandoffRecord, Store } from "./store";

export const BACKUP_VERSION = "backup-v1";

export interface BackupData {
  stories: Story[];
  clusters: StoryCluster[];
  claims: Claim[];
  feedback: Feedback[];
  auditEvents: AuditEventRecord[];
  corrections: CorrectionRecord[];
  clusterMerges: ClusterMergeRecord[];
  cannotLinks: CannotLinkRecord[];
  labelOverrides: LabelOverrideRecord[];
  rawArchive: RawArchiveRecord[];
  incidents: IncidentRecord[];
  incidentUpdates: IncidentUpdateRecord[];
  costEvents: AgentCostEvent[];
  jobKills: AgentJobKillRecord[];
  reputationResets: ReputationReset[];
  sourceQuarantines: SourceQuarantineRecord[];
}

export interface BackupSnapshot {
  version: string;
  createdAt: string;
  source: string;
  data: BackupData;
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .filter((k) => obj[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function hashBackupData(data: BackupData): string {
  return sha256Hex(stableStringify(data));
}

export function hashBackupSection(data: BackupData, keys: (keyof BackupData)[]): string {
  const subset: Record<string, unknown> = {};
  for (const k of keys) subset[k] = data[k];
  return sha256Hex(stableStringify(subset));
}

export const MODERATION_KEYS: (keyof BackupData)[] = ["stories", "clusters", "corrections", "labelOverrides", "clusterMerges", "cannotLinks"];

/** Create a full logical backup snapshot from a Store (deterministic, excluding secrets/API keys). */
export async function createBackupSnapshot(store: Store, opts: { now?: Date; source?: string } = {}): Promise<BackupSnapshot> {
  const now = opts.now ?? new Date();
  const [
    stories,
    clusters,
    claims,
    feedback,
    auditEvents,
    corrections,
    clusterMerges,
    cannotLinks,
    labelOverrides,
    rawArchive,
    incidents,
    incidentUpdates,
    costEvents,
    jobKills,
    reputationResets,
    sourceQuarantines,
  ] = await Promise.all([
    store.listStories(),
    store.listClusters(),
    store.listAllClaims(),
    store.listFeedback(),
    store.listAuditEvents(500),
    store.listCorrections({ limit: 500 }),
    store.listClusterMerges?.() ?? Promise.resolve([]),
    store.listCannotLinks?.() ?? Promise.resolve([]),
    store.listLabelOverrides?.() ?? Promise.resolve([]),
    store.listRawArchive(),
    store.listIncidents(),
    store.listIncidentUpdates(),
    store.listCostEvents({}),
    store.listJobKills(),
    store.listReputationResets(),
    store.listSourceQuarantines(false),
  ]);
  // Deterministic ordering for stable hashes.
  const by = <T>(arr: T[], key: (x: T) => string) => [...arr].sort((a, b) => key(a).localeCompare(key(b)));
  const data: BackupData = {
    stories: by(stories, (s) => s.id),
    clusters: by(clusters, (c) => c.id),
    claims: by(claims, (c) => c.claimId),
    feedback: by(feedback, (f) => f.feedbackId),
    auditEvents: by(auditEvents, (e) => `${e.ts}|${e.action}|${e.targetId}|${JSON.stringify(e.meta)}`),
    corrections: by(corrections, (c) => c.id),
    clusterMerges: by(clusterMerges, (m) => m.mergeId),
    cannotLinks: by(cannotLinks, (l) => l.pairKey),
    labelOverrides: by(labelOverrides, (o) => o.overrideId),
    rawArchive: by(rawArchive, (r) => r.contentHash),
    incidents: by(incidents, (i) => i.incidentId),
    incidentUpdates: by(incidentUpdates, (u) => u.updateId),
    costEvents: by(costEvents, (e) => e.eventId),
    jobKills: by(jobKills, (k) => k.jobId),
    reputationResets: by(reputationResets, (r) => r.agent),
    sourceQuarantines: by(sourceQuarantines, (q) => q.sourceId),
  };
  return { version: BACKUP_VERSION, createdAt: now.toISOString(), source: opts.source ?? "store", data };
}

export interface RestoreCounts {
  stories: number;
  clusters: number;
  claims: number;
  feedback: number;
  auditEvents: number;
  corrections: number;
  labelOverrides: number;
  incidents: number;
  costEvents: number;
  sourceQuarantines: number;
}

export interface RestoreResult {
  restored: RestoreCounts;
  beforeHash: string;
  afterHash: string;
  intact: boolean;
  auditHistoryIntact: boolean;
  moderationHistoryIntact: boolean;
  claimsHistoryIntact: boolean;
  hashes: { all: { before: string; after: string }; audit: { before: string; after: string }; moderation: { before: string; after: string }; claims: { before: string; after: string } };
}

/** Restore a snapshot into a (fresh) target Store and verify hashes of moderation, audit and claims history. */
export async function restoreBackupSnapshot(snapshot: BackupSnapshot, target: Store, opts: { now?: Date } = {}): Promise<RestoreResult> {
  if (snapshot?.version !== BACKUP_VERSION) throw new Error(`Unsupported backup version: ${String(snapshot?.version)}`);
  const d = snapshot.data;
  await target.replaceDataset(d.stories, d.clusters);
  for (const c of d.claims) await target.saveClaim(c);
  for (const f of d.feedback) await target.addFeedback(f);
  for (const e of d.auditEvents) await target.addAuditEvent(e);
  for (const c of d.corrections) await target.saveCorrection(c);
  if (target.saveClusterMerge) for (const m of d.clusterMerges) await target.saveClusterMerge(m);
  if (target.saveCannotLink) for (const l of d.cannotLinks) await target.saveCannotLink(l);
  if (target.saveLabelOverride) for (const o of d.labelOverrides) await target.saveLabelOverride(o);
  for (const r of d.rawArchive) await target.saveRawArchive(r);
  for (const i of d.incidents) await target.saveIncident(i);
  for (const u of d.incidentUpdates) await target.addIncidentUpdate(u);
  for (const e of d.costEvents) await target.addCostEvent(e);
  for (const k of d.jobKills) await target.saveJobKill(k);
  for (const r of d.reputationResets) await target.saveReputationReset(r);
  for (const q of d.sourceQuarantines) await target.saveSourceQuarantine(q);

  // Re-read from the target store and compare section hashes against the snapshot data.
  const restored = await createBackupSnapshot(target, { now: new Date(snapshot.createdAt), source: "restored" });
  const beforeHash = hashBackupData(d);
  const afterHash = hashBackupData(restored.data);
  const auditBefore = hashBackupSection(d, ["auditEvents"]);
  const auditAfter = hashBackupSection(restored.data, ["auditEvents"]);
  const modBefore = hashBackupSection(d, MODERATION_KEYS);
  const modAfter = hashBackupSection(restored.data, MODERATION_KEYS);
  const claimsBefore = hashBackupSection(d, ["claims", "feedback"]);
  const claimsAfter = hashBackupSection(restored.data, ["claims", "feedback"]);
  return {
    restored: {
      stories: restored.data.stories.length,
      clusters: restored.data.clusters.length,
      claims: restored.data.claims.length,
      feedback: restored.data.feedback.length,
      auditEvents: restored.data.auditEvents.length,
      corrections: restored.data.corrections.length,
      labelOverrides: restored.data.labelOverrides.length,
      incidents: restored.data.incidents.length,
      costEvents: restored.data.costEvents.length,
      sourceQuarantines: restored.data.sourceQuarantines.length,
    },
    beforeHash,
    afterHash,
    intact: beforeHash === afterHash,
    auditHistoryIntact: auditBefore === auditAfter,
    moderationHistoryIntact: modBefore === modAfter,
    claimsHistoryIntact: claimsBefore === claimsAfter,
    hashes: {
      all: { before: beforeHash, after: afterHash },
      audit: { before: auditBefore, after: auditAfter },
      moderation: { before: modBefore, after: modAfter },
      claims: { before: claimsBefore, after: claimsAfter },
    },
  };
}

export interface RestoreDrillResult {
  version: string;
  drillAt: string;
  backupAt: string;
  targets: { rtoMinutes: number; rpoMinutes: number };
  rtoMinutes: number;
  rpoMinutes: number;
  rtoSeconds: number;
  meetsRto: boolean;
  meetsRpo: boolean;
  intact: boolean;
  auditHistoryIntact: boolean;
  moderationHistoryIntact: boolean;
  claimsHistoryIntact: boolean;
  passed: boolean;
  restore: RestoreResult;
  snapshot: { createdAt: string; hash: string; counts: RestoreCounts };
}

/** Automated restore drill: snapshot source store, restore into a fresh MemoryStore, verify integrity and RTO/RPO targets. */
export async function runRestoreDrill(opts: {
  sourceStore: Store;
  targetStore?: Store;
  env?: Record<string, string | undefined>;
  now?: Date;
  backupAt?: Date;
  clockMs?: () => number;
}): Promise<RestoreDrillResult> {
  const env = opts.env ?? {};
  const now = opts.now ?? new Date();
  const clock = opts.clockMs ?? (() => Date.now());
  const rtoTarget = Number(env.DR_RTO_MINUTES ?? 30);
  const rpoTarget = Number(env.DR_RPO_MINUTES ?? 10);
  const backupAt = opts.backupAt ?? now;
  const t0 = clock();
  const snapshot = await createBackupSnapshot(opts.sourceStore, { now: backupAt });
  // Target must be empty: use provided store or a fresh MemoryStore imported lazily to avoid cycles.
  const { MemoryStore } = await import("./store");
  const target = opts.targetStore ?? new MemoryStore();
  const restore = await restoreBackupSnapshot(snapshot, target, { now });
  const t1 = clock();
  const rtoSeconds = Math.max(0, (t1 - t0) / 1000);
  const rtoMinutes = Math.round((rtoSeconds / 60) * 1000) / 1000;
  const rpoMinutes = Math.round(Math.max(0, (now.getTime() - backupAt.getTime()) / 60_000) * 100) / 100;
  const meetsRto = rtoMinutes <= rtoTarget;
  const meetsRpo = rpoMinutes <= rpoTarget;
  const counts: RestoreCounts = restore.restored;
  return {
    version: BACKUP_VERSION,
    drillAt: now.toISOString(),
    backupAt: snapshot.createdAt,
    targets: { rtoMinutes: rtoTarget, rpoMinutes: rpoTarget },
    rtoMinutes,
    rpoMinutes,
    rtoSeconds: Math.round(rtoSeconds * 1000) / 1000,
    meetsRto,
    meetsRpo,
    intact: restore.intact,
    auditHistoryIntact: restore.auditHistoryIntact,
    moderationHistoryIntact: restore.moderationHistoryIntact,
    claimsHistoryIntact: restore.claimsHistoryIntact,
    passed: restore.intact && restore.auditHistoryIntact && restore.moderationHistoryIntact && restore.claimsHistoryIntact && meetsRto && meetsRpo,
    restore,
    snapshot: { createdAt: snapshot.createdAt, hash: restore.beforeHash, counts },
  };
}

export type { HandoffRecord };
