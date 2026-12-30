/** When headlines are fetched (UTC hours). Must match `crons` in apps/api/wrangler.toml; a test checks it. */
export const UPDATE_HOURS_UTC = [6, 13, 20] as const;

const HOUR = 3_600_000;
const at = (day: number, hour: number) => day * 24 * HOUR + hour * HOUR;
const dayOf = (ms: number) => Math.floor(ms / (24 * HOUR));

/** The first planned update after this moment. */
export function nextUpdateAt(now: Date): Date {
  const ms = now.getTime();
  const day = dayOf(ms);
  return new Date([...UPDATE_HOURS_UTC.map((h) => at(day, h)), at(day + 1, UPDATE_HOURS_UTC[0])].find((t) => t > ms)!);
}

/** The latest planned update at or before this moment. */
export function lastPlannedUpdate(now: Date): Date {
  const ms = now.getTime();
  const day = dayOf(ms);
  return new Date([at(day - 1, UPDATE_HOURS_UTC[UPDATE_HOURS_UTC.length - 1]), ...UPDATE_HOURS_UTC.map((h) => at(day, h))].filter((t) => t <= ms).at(-1)!);
}

export type UpdatePause = "switched_off" | "daily_limit" | "limit";

/** Why the next update would be skipped, and when updates start again if that is known. */
export function updatePlan(now: Date, opts: { ingestionEnabled: boolean; gateReasons?: string[] | null }): { hoursUtc: number[]; nextAt: string | null; paused: UpdatePause | null } {
  const hoursUtc = [...UPDATE_HOURS_UTC];
  if (!opts.ingestionEnabled) return { hoursUtc, nextAt: null, paused: "switched_off" };
  const reasons = opts.gateReasons ?? [];
  if (reasons.length === 0) return { hoursUtc, nextAt: nextUpdateAt(now).toISOString(), paused: null };
  // Daily counts start again at midnight UTC.
  if (reasons.every((r) => /\btoday\b/.test(r))) return { hoursUtc, nextAt: nextUpdateAt(new Date(at(dayOf(now.getTime()) + 1, 0) - 1)).toISOString(), paused: "daily_limit" };
  return { hoursUtc, nextAt: null, paused: "limit" };
}
