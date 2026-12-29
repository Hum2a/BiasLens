/** API/MCP key usage ledger helpers (PRJ-6058, PRJ-5864). */

export const API_KEY_USAGE_VERSION = "api-key-usage-v1";
export const API_KEY_USAGE_DEFAULT_WINDOW_DAYS = 30;
export const API_KEY_USAGE_MAX_WINDOW_DAYS = 365;

export interface ApiKeyUsageRecord {
  keyId: string;
  agent: string;
  /** UTC day YYYY-MM-DD. */
  day: string;
  requests: number;
  writeRequests: number;
  lastUsedAt: string;
}

export interface ApiKeyUsageDay {
  day: string;
  requests: number;
  writeRequests: number;
  readRequests: number;
  lastUsedAt: string;
}

export interface ApiKeyUsageSummary {
  version: string;
  totalRequests: number;
  readRequests: number;
  writeRequests: number;
  daysActive: number;
  firstUsedAt: string | null;
  lastUsedAt: string | null;
  last7DaysRequests: number;
  windowDays: number | null;
  windowStartDay: string | null;
  byDay: ApiKeyUsageDay[];
}

export function utcDayKey(at: Date | string): string {
  const d = typeof at === "string" ? new Date(at) : at;
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : new Date(0).toISOString().slice(0, 10);
}

function dayKeyMinus(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/** Summarise ledger rows for one key (records may be pre-filtered to that key) over an optional UTC-day window. */
export function summariseApiKeyUsage(records: ApiKeyUsageRecord[], opts: { now?: Date; windowDays?: number | null } = {}): ApiKeyUsageSummary {
  const now = opts.now ?? new Date();
  const windowDays = opts.windowDays === undefined || opts.windowDays === null ? null : Math.max(1, Math.min(API_KEY_USAGE_MAX_WINDOW_DAYS, Math.floor(opts.windowDays)));
  const windowStartDay = windowDays ? dayKeyMinus(now, windowDays - 1) : null;
  const filtered = (windowStartDay ? records.filter((r) => r.day >= windowStartDay!) : records).slice().sort((a, b) => a.day.localeCompare(b.day) || a.keyId.localeCompare(b.keyId));
  const byDayMap = new Map<string, ApiKeyUsageDay>();
  let totalRequests = 0;
  let writeRequests = 0;
  let firstUsedAt: string | null = null;
  let lastUsedAt: string | null = null;
  const last7Start = dayKeyMinus(now, 6);
  let last7DaysRequests = 0;
  for (const r of filtered) {
    const requests = Math.max(0, Number(r.requests) || 0);
    const writes = Math.max(0, Math.min(requests, Number(r.writeRequests) || 0));
    totalRequests += requests;
    writeRequests += writes;
    if (r.day >= last7Start) last7DaysRequests += requests;
    if (!firstUsedAt || r.lastUsedAt < firstUsedAt) firstUsedAt = r.lastUsedAt;
    if (!lastUsedAt || r.lastUsedAt > lastUsedAt) lastUsedAt = r.lastUsedAt;
    const cur = byDayMap.get(r.day) ?? { day: r.day, requests: 0, writeRequests: 0, readRequests: 0, lastUsedAt: r.lastUsedAt };
    cur.requests += requests;
    cur.writeRequests += writes;
    cur.readRequests = cur.requests - cur.writeRequests;
    if (r.lastUsedAt > cur.lastUsedAt) cur.lastUsedAt = r.lastUsedAt;
    byDayMap.set(r.day, cur);
  }
  const byDay = [...byDayMap.values()].sort((a, b) => a.day.localeCompare(b.day));
  return {
    version: API_KEY_USAGE_VERSION,
    totalRequests,
    readRequests: totalRequests - writeRequests,
    writeRequests,
    daysActive: byDay.length,
    firstUsedAt,
    lastUsedAt,
    last7DaysRequests,
    windowDays,
    windowStartDay,
    byDay,
  };
}

/** Filter ledger rows by key, agent, and inclusive UTC day range. */
export function filterApiKeyUsage(records: ApiKeyUsageRecord[], filter: { keyId?: string; agent?: string; fromDay?: string; toDay?: string } = {}): ApiKeyUsageRecord[] {
  return records.filter((r) => (!filter.keyId || r.keyId === filter.keyId) && (!filter.agent || r.agent === filter.agent) && (!filter.fromDay || r.day >= filter.fromDay) && (!filter.toDay || r.day <= filter.toDay));
}
