/** Moderation transparency report: periodic volumes, overturns and slice breakdowns from immutable moderation.decision audit events (PRJ-6187). */
export const MODERATION_REPORT_VERSION = "moderation-report-v1";
export const MODERATION_POLICY_VERSION = "moderation-policy-v1";

export interface ModerationAuditEventLike {
  ts: string;
  actor: string;
  action: string;
  targetType: string;
  targetId: string;
  meta?: Record<string, unknown>;
  requestId?: string | null;
}

export interface ModerationSliceRow {
  key: string;
  decisions: number;
  overturns: number;
  overturnRate: number;
  disparityFlag: boolean;
}

export interface ModerationTransparencyReport {
  version: string;
  policyVersion: string;
  generatedAt: string;
  period: { from: string | null; to: string };
  immutableAudit: { appendOnly: true; note: string };
  volumes: { totalDecisions: number; byAction: Record<string, number>; byPreviousLifecycle: Record<string, number>; byNewLifecycle: Record<string, number> };
  overturns: { count: number; rate: number; definition: string };
  slices: { byTopic: ModerationSliceRow[]; byLeanBand: ModerationSliceRow[]; bySource: ModerationSliceRow[] };
  disparityFlags: { dimension: string; key: string; decisions: number; overturnRate: number; overallRate: number; reason: string }[];
  policyCompliance: { allDecisionsHaveReason: boolean; allDecisionsHavePolicyVersion: boolean; decisionCount: number };
  entries: { ts: string; clusterId: string; decision: string; previousLifecycle: string | null; lifecycle: string | null; reason: string; policyVersion: string; overturned: boolean; topics: string[]; leanBand: string | null; sourceIds: string[]; actor: string }[];
}

function rate(n: number, d: number): number {
  return d > 0 ? Math.round((n / d) * 1000) / 1000 : 0;
}

/** Build a moderation transparency report from audit events (only `moderation.decision` events, optionally windowed). */
export function buildModerationTransparencyReport(input: {
  auditEvents: ModerationAuditEventLike[];
  now: Date;
  from?: Date | null;
  to?: Date;
}): ModerationTransparencyReport {
  const toMs = (input.to ?? input.now).getTime();
  const fromMs = input.from ? input.from.getTime() : null;
  const entries: ModerationTransparencyReport["entries"] = [];
  for (const e of input.auditEvents) {
    if (e.action !== "moderation.decision") continue;
    const t = Date.parse(e.ts);
    if (!Number.isFinite(t) || t > toMs || (fromMs !== null && t < fromMs)) continue;
    const meta = e.meta ?? {};
    const decision = typeof meta.decision === "string" ? meta.decision : typeof meta.action === "string" ? meta.action : "unknown";
    const previousLifecycle = typeof meta.previousLifecycle === "string" ? meta.previousLifecycle : null;
    const lifecycle = typeof meta.lifecycle === "string" ? meta.lifecycle : null;
    const overturned = Boolean(meta.overturned) || (decision === "clear" && (previousLifecycle === "quarantined" || previousLifecycle === "takedown"));
    const slices = (meta.slices && typeof meta.slices === "object" ? meta.slices : {}) as { topics?: unknown; leanBand?: unknown; sourceIds?: unknown };
    const topics = Array.isArray(slices.topics) ? slices.topics.filter((x): x is string => typeof x === "string") : [];
    const leanBand = typeof slices.leanBand === "string" ? slices.leanBand : null;
    const sourceIds = Array.isArray(slices.sourceIds) ? slices.sourceIds.filter((x): x is string => typeof x === "string") : [];
    entries.push({
      ts: e.ts,
      clusterId: e.targetId,
      decision,
      previousLifecycle,
      lifecycle,
      reason: typeof meta.reason === "string" ? meta.reason : "",
      policyVersion: typeof meta.policyVersion === "string" ? meta.policyVersion : "",
      overturned,
      topics,
      leanBand,
      sourceIds,
      actor: e.actor,
    });
  }
  entries.sort((a, b) => a.ts.localeCompare(b.ts) || a.clusterId.localeCompare(b.clusterId));
  const byAction: Record<string, number> = {};
  const byPreviousLifecycle: Record<string, number> = {};
  const byNewLifecycle: Record<string, number> = {};
  for (const e of entries) {
    byAction[e.decision] = (byAction[e.decision] ?? 0) + 1;
    byPreviousLifecycle[e.previousLifecycle ?? "unknown"] = (byPreviousLifecycle[e.previousLifecycle ?? "unknown"] ?? 0) + 1;
    byNewLifecycle[e.lifecycle ?? "unknown"] = (byNewLifecycle[e.lifecycle ?? "unknown"] ?? 0) + 1;
  }
  const total = entries.length;
  const overturnCount = entries.filter((e) => e.overturned).length;
  const overallOverturnRate = rate(overturnCount, total);
  const disparityFlags: ModerationTransparencyReport["disparityFlags"] = [];
  const sliceDimension = (dimension: "topic" | "leanBand" | "source", keysOf: (e: ModerationTransparencyReport["entries"][number]) => string[]): ModerationSliceRow[] => {
    const map = new Map<string, { decisions: number; overturns: number }>();
    for (const e of entries) {
      for (const key of new Set(keysOf(e))) {
        const cur = map.get(key) ?? { decisions: 0, overturns: 0 };
        cur.decisions++;
        if (e.overturned) cur.overturns++;
        map.set(key, cur);
      }
    }
    return [...map.entries()]
      .map(([key, v]) => {
        const r = rate(v.overturns, v.decisions);
        const flag = v.decisions >= 2 && r > Math.max(0.1, overallOverturnRate * 2 + 0.1);
        if (flag) disparityFlags.push({ dimension, key, decisions: v.decisions, overturnRate: r, overallRate: overallOverturnRate, reason: `overturn rate ${Math.round(r * 100)}% is more than 2x the overall rate ${Math.round(overallOverturnRate * 100)}% (+10pp) across ${v.decisions} decisions — review for disparity` });
        return { key, decisions: v.decisions, overturns: v.overturns, overturnRate: r, disparityFlag: flag };
      })
      .sort((a, b) => b.decisions - a.decisions || a.key.localeCompare(b.key));
  };
  const byTopic = sliceDimension("topic", (e) => (e.topics.length ? e.topics : ["untagged"]));
  const byLeanBand = sliceDimension("leanBand", (e) => [e.leanBand ?? "unknown"]);
  const bySource = sliceDimension("source", (e) => (e.sourceIds.length ? e.sourceIds : ["unknown"]));
  return {
    version: MODERATION_REPORT_VERSION,
    policyVersion: MODERATION_POLICY_VERSION,
    generatedAt: input.now.toISOString(),
    period: { from: input.from ? input.from.toISOString() : null, to: new Date(toMs).toISOString() },
    immutableAudit: { appendOnly: true, note: "Moderation decisions are append-only audit_events (action moderation.decision) with actor, reason, policy version, request id and cluster slices; there is no edit/delete API (only retention pruning)." },
    volumes: { totalDecisions: total, byAction, byPreviousLifecycle, byNewLifecycle },
    overturns: { count: overturnCount, rate: overallOverturnRate, definition: "clear decisions reversing a previous quarantined or takedown lifecycle (an overturn of a moderation action)" },
    slices: { byTopic, byLeanBand, bySource },
    disparityFlags,
    policyCompliance: {
      allDecisionsHaveReason: entries.every((e) => e.reason.trim().length > 0),
      allDecisionsHavePolicyVersion: entries.every((e) => e.policyVersion.trim().length > 0),
      decisionCount: total,
    },
    entries,
  };
}
