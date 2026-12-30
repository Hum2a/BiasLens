import { wordingNotes, type Story } from "@biaslens/shared";

/**
 * How often an outlet's headlines use loaded words, over time (PRJ-5976).
 *
 * It does not chart the lean score: for about 99% of headlines that score is the outlet's own estimate carried over, because
 * no word in them points left or right. A line of it would only repeat our estimate and look like a finding.
 */
export const WORDING_DRIFT_VERSION = "wording-drift-v2";
const DAY = 86_400_000;
/** Feeds sometimes list old pages again. Those say nothing about wording now. */
const MAX_AGE_WHEN_FETCHED = 30 * DAY;

export interface DriftPoint {
  from: string;
  to: string;
  headlines: number;
  /** Headlines with at least one loaded word outside quotation marks. */
  loaded: number;
  /** `loaded` as a percentage of `headlines`. */
  share: number;
  /** Likely range for the share, in percent (95%, Wilson). Wide when there are few headlines. */
  low: number;
  high: number;
}

export interface WordingDrift {
  version: string;
  period: "day" | "week";
  points: DriftPoint[];
  /** Headlines with words our method links to one side. Usually too few to chart. */
  leanWords: { left: number; right: number; headlines: number };
}

const tenth = (n: number) => Math.round(n * 1000) / 10;

function range(k: number, n: number) {
  const z = 1.96;
  const p = k / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  return { low: tenth(Math.max(0, mid - half)), high: tenth(Math.min(1, mid + half)) };
}

/** One point a day at first, then one a week (Monday to Sunday, UTC) once there are more than four weeks. English only. */
export function wordingDrift(stories: Story[]): WordingDrift {
  const used = stories.flatMap((s) => {
    const fetched = Date.parse(s.fetchedAt);
    const at = Date.parse(s.publishedAt ?? s.fetchedAt);
    if (s.duplicateOf || !s.language.startsWith("en") || !Number.isFinite(at) || fetched - at > MAX_AGE_WHEN_FETCHED) return [];
    const cue = s.scores?.bias.signals.filter((x) => x.term).reduce((n, x) => n + (x.direction ?? 0) * (x.weight ?? 0), 0) ?? 0;
    return [{ day: Math.floor(at / DAY), loaded: wordingNotes(s.title).notes.some((n) => n.kind === "loaded_verb" || n.kind === "loaded_word"), cue }];
  });
  const leanWords = { left: used.filter((s) => s.cue < 0).length, right: used.filter((s) => s.cue > 0).length, headlines: used.length };
  if (!used.length) return { version: WORDING_DRIFT_VERSION, period: "day", points: [], leanWords };
  const days = used.map((s) => s.day);
  const period = days.reduce((a, b) => Math.max(a, b)) - days.reduce((a, b) => Math.min(a, b)) >= 28 ? "week" : "day";
  const size = period === "week" ? 7 : 1;
  // 1 January 1970 was a Thursday.
  const start = (day: number) => (size === 1 ? day : day - ((day + 3) % 7));
  const groups = new Map<number, { headlines: number; loaded: number }>();
  for (const s of used) {
    const g = groups.get(start(s.day)) ?? { headlines: 0, loaded: 0 };
    g.headlines++;
    if (s.loaded) g.loaded++;
    groups.set(start(s.day), g);
  }
  const iso = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
  const points = [...groups]
    .sort(([a], [b]) => a - b)
    .map(([day, g]) => ({ from: iso(day), to: iso(day + size - 1), ...g, share: tenth(g.loaded / g.headlines), ...range(g.loaded, g.headlines) }));
  return { version: WORDING_DRIFT_VERSION, period, points, leanWords };
}
