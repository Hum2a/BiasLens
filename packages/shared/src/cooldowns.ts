/** Configurable cooldown windows for entity/topic/format repetition at pick and handoff (PRJ-5873). */
export const COOLDOWNS_VERSION = "cooldowns-v1";

export interface CooldownPolicy {
  enabled: boolean;
  entityHours: number;
  topicHours: number;
  formatHours: number;
}

function envNum(env: Record<string, string | undefined>, key: string, def: number): number {
  const n = Number(env[key]);
  return Number.isFinite(n) && n >= 0 ? n : def;
}

export function resolveCooldownPolicy(env: Record<string, string | undefined> = {}): CooldownPolicy {
  return {
    enabled: env.COOLDOWNS_ENABLED !== "false",
    entityHours: envNum(env, "COOLDOWN_ENTITY_HOURS", 24),
    topicHours: envNum(env, "COOLDOWN_TOPIC_HOURS", 12),
    formatHours: envNum(env, "COOLDOWN_FORMAT_HOURS", 6),
  };
}

export interface CooldownHistoryItem {
  kind: "claim" | "handoff";
  at: string;
  clusterId?: string | null;
  storyId?: string | null;
  topics: string[];
  entities: string[];
  format?: string | null;
}

export interface CooldownCandidate {
  topics: string[];
  entities: string[];
  format?: string | null;
}

export interface CooldownMatch {
  kind: "entity" | "topic" | "format";
  value: string;
  priorAt: string;
  expiresAt: string;
  hours: number;
  priorKind: "claim" | "handoff";
}

export interface CooldownAssessment {
  version: string;
  active: boolean;
  matches: CooldownMatch[];
  policy: CooldownPolicy;
}

function norm(s: string): string {
  return String(s ?? "").trim().toLowerCase();
}

/** Evaluate active cooldown matches against an agent's recent claim/handoff history. Pure & deterministic. */
export function assessCooldowns(history: CooldownHistoryItem[], candidate: CooldownCandidate, now: Date, policy: CooldownPolicy = resolveCooldownPolicy()): CooldownAssessment {
  if (!policy.enabled) return { version: COOLDOWNS_VERSION, active: false, matches: [], policy };
  const nowMs = now.getTime();
  const matches: CooldownMatch[] = [];
  const candTopics = new Set(candidate.topics.map(norm).filter(Boolean));
  const candEntities = new Set(candidate.entities.map(norm).filter(Boolean));
  const candFormat = norm(candidate.format ?? "");
  const add = (kind: CooldownMatch["kind"], value: string, item: CooldownHistoryItem, hours: number) => {
    const t = Date.parse(item.at);
    if (!Number.isFinite(t) || hours <= 0) return;
    const expiresMs = t + hours * 3600_000;
    if (expiresMs <= nowMs) return;
    const key = `${kind}:${value}`;
    if (matches.some((m) => `${m.kind}:${m.value}` === key)) return;
    matches.push({ kind, value, priorAt: item.at, expiresAt: new Date(expiresMs).toISOString(), hours, priorKind: item.kind });
  };
  for (const item of history) {
    if (candEntities.size) for (const e of item.entities.map(norm)) if (candEntities.has(e)) add("entity", e, item, policy.entityHours);
    if (candTopics.size) for (const t of item.topics.map(norm)) if (candTopics.has(t)) add("topic", t, item, policy.topicHours);
    if (candFormat && item.format && norm(item.format) === candFormat) add("format", candFormat, item, policy.formatHours);
  }
  matches.sort((a, b) => a.kind.localeCompare(b.kind) || a.value.localeCompare(b.value));
  return { version: COOLDOWNS_VERSION, active: matches.length > 0, matches, policy };
}

export function cooldownOverrideReason(raw: unknown): { override: boolean; reason: string; error?: string } {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (body.ignoreCooldown === true || body.cooldownOverride === true) {
    const reason = typeof body.cooldownReason === "string" ? body.cooldownReason.trim() : "";
    if (reason.length < 5) return { override: true, reason, error: "cooldownReason is required (min 5 chars) when ignoring cooldowns" };
    return { override: true, reason };
  }
  if (typeof body.cooldownReason === "string" && body.cooldownReason.trim() && body.ignoreCooldown !== true && body.cooldownOverride !== true) {
    return { override: false, reason: body.cooldownReason.trim(), error: "cooldownReason is only valid with ignoreCooldown=true" };
  }
  return { override: false, reason: "" };
}
