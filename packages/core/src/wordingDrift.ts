import type { Story } from "@biaslens/shared";

/** How an outlet's headline wording has scored over time (PRJ-5976). Describes headlines, not the outlet's politics. */
export const WORDING_DRIFT_VERSION = "wording-drift-v1";
/** Headlines vary at least this much, so one or two alike do not look certain. */
const LEAST_SPREAD = 20;
const DAY = 86_400_000;

export interface DriftPoint {
  from: string;
  to: string;
  headlines: number;
  mean: number;
  /** Likely range for the mean (95%). Wide when there are few headlines. */
  low: number;
  high: number;
}

const clamp = (n: number) => Math.max(-100, Math.min(100, n));

/** One point a day at first, then one a week (Monday to Sunday, UTC) once there are more than four weeks. */
export function wordingDrift(stories: Story[]): { version: string; period: "day" | "week"; points: DriftPoint[] } {
  const scored = stories.flatMap((s) => {
    const at = Date.parse(s.publishedAt ?? s.fetchedAt);
    return s.scores && !s.duplicateOf && Number.isFinite(at) ? [{ day: Math.floor(at / DAY), score: s.scores.bias.score }] : [];
  });
  if (!scored.length) return { version: WORDING_DRIFT_VERSION, period: "day", points: [] };
  const days = scored.map((s) => s.day);
  const last = days.reduce((a, b) => Math.max(a, b));
  const first = days.reduce((a, b) => Math.min(a, b));
  const period = last - first >= 28 ? "week" : "day";
  const size = period === "week" ? 7 : 1;
  // 1 January 1970 was a Thursday.
  const start = (day: number) => (size === 1 ? day : day - ((day + 3) % 7));
  const groups = new Map<number, number[]>();
  for (const s of scored) groups.set(start(s.day), [...(groups.get(start(s.day)) ?? []), s.score]);
  const iso = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
  const points = [...groups]
    .sort(([a], [b]) => a - b)
    .map(([day, scores]) => {
      const n = scores.length;
      const mean = scores.reduce((a, b) => a + b, 0) / n;
      const spread = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
      const half = (1.96 * Math.max(LEAST_SPREAD, spread)) / Math.sqrt(n);
      return { from: iso(day), to: iso(day + size - 1), headlines: n, mean: Math.round(mean), low: Math.round(clamp(mean - half)), high: Math.round(clamp(mean + half)) };
    });
  return { version: WORDING_DRIFT_VERSION, period, points };
}
