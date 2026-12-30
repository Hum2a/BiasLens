/**
 * Watches how fast memes are made, posted and reported, and which templates cause trouble (PRJ-6208).
 * It only tells reviewers. It never hides or removes anything. Method: docs/ops/MEME_WATCH.md.
 */
export const MEME_SPIKE_VERSION = "meme-spikes-v1";

export const SPIKE_RULES = {
  /** At least this many in the last hour, and three times the usual hour for that story. */
  perHour: { made: 10, posted: 5, reported: 3 },
  timesUsual: 3,
  /** A story whose memes are out while readers complain needs a look at once, however slow it is. */
  spreadingReports: 2,
  lookbackHours: 24,
  /** A story is not raised again within this time, unless it gets worse. */
  quietHours: 6,
} as const;

export type MemeStep = keyof typeof SPIKE_RULES.perHour;
export interface MemeSignal {
  step: MemeStep;
  clusterId: string;
  at: string;
}
export interface MemeSpike {
  clusterId: string;
  level: "warning" | "critical";
  reasons: string[];
  lastHour: Record<MemeStep, number>;
  lastDay: Record<MemeStep, number>;
}

const HOUR = 3_600_000;
const STEPS: MemeStep[] = ["made", "posted", "reported"];
const WORDS: Record<MemeStep, [string, string]> = { made: ["meme made", "memes made"], posted: ["meme posted", "memes posted"], reported: ["report", "reports"] };
const count = (n: number, step: MemeStep) => `${n} ${WORDS[step][n === 1 ? 0 : 1]}`;

export function findMemeSpikes(signals: readonly MemeSignal[], now: Date): MemeSpike[] {
  const t = now.getTime();
  const groups = new Map<string, { hour: Record<MemeStep, number>; day: Record<MemeStep, number> }>();
  for (const s of signals) {
    const age = t - Date.parse(s.at);
    if (!(age >= 0 && age < SPIKE_RULES.lookbackHours * HOUR)) continue;
    const g = groups.get(s.clusterId) ?? { hour: { made: 0, posted: 0, reported: 0 }, day: { made: 0, posted: 0, reported: 0 } };
    g.day[s.step]++;
    if (age < HOUR) g.hour[s.step]++;
    groups.set(s.clusterId, g);
  }
  const spikes: MemeSpike[] = [];
  for (const [clusterId, { hour, day }] of groups) {
    const fast = STEPS.filter((s) => hour[s] >= SPIKE_RULES.perHour[s] && hour[s] >= (SPIKE_RULES.timesUsual * (day[s] - hour[s])) / (SPIKE_RULES.lookbackHours - 1));
    const spreading = day.posted > 0 && day.reported >= SPIKE_RULES.spreadingReports;
    if (!fast.length && !spreading) continue;
    const reasons = fast.map((s) => `${count(hour[s], s)} in the last hour`);
    if (spreading) reasons.push(`${count(day.reported, "reported")} and ${count(day.posted, "posted")} in the last day`);
    spikes.push({ clusterId, level: spreading || fast.includes("reported") ? "critical" : "warning", reasons, lastHour: hour, lastDay: day });
  }
  return spikes.sort((a, b) => (a.level === b.level ? 0 : a.level === "critical" ? -1 : 1) || b.lastDay.reported - a.lastDay.reported || b.lastDay.posted - a.lastDay.posted || a.clusterId.localeCompare(b.clusterId));
}

/** Whether to tell reviewers, given what they were last told about this story. */
export function shouldRaise(spike: MemeSpike, last: { at: string; level: string } | null, now: Date): boolean {
  if (!last || now.getTime() - Date.parse(last.at) >= SPIKE_RULES.quietHours * HOUR) return true;
  return spike.level === "critical" && last.level !== "critical";
}

export interface TemplateRisk {
  templateId: string;
  memes: number;
  withheld: number;
  onReportedStories: number;
  /** 0 to 100, or null with too few memes to say. */
  risk: number | null;
  level: "low" | "raised" | "high" | "too_few";
}

export const TEMPLATE_RISK_RULES = { minMemes: 5, reportedCounts: 0.5, pullTo: 0.05, pullMemes: 5, raised: 15, high: 30 } as const;

/**
 * Share of a template's memes that reviewers withheld. A meme still up, on a story whose report was upheld, counts half.
 * Small templates are pulled towards 5%, so one bad meme in five does not look like a pattern.
 */
export function templateRisks(memes: readonly { templateId: string; clusterId: string | null; moderationStatus: string }[], upheldClusters: ReadonlySet<string>): TemplateRisk[] {
  const R = TEMPLATE_RISK_RULES;
  const groups = new Map<string, { memes: number; withheld: number; reported: number }>();
  for (const m of memes) {
    const g = groups.get(m.templateId) ?? { memes: 0, withheld: 0, reported: 0 };
    g.memes++;
    if (m.moderationStatus === "rejected" || m.moderationStatus === "quarantined") g.withheld++;
    else if (m.clusterId && upheldClusters.has(m.clusterId)) g.reported++;
    groups.set(m.templateId, g);
  }
  return [...groups]
    .map(([templateId, g]): TemplateRisk => {
      const risk = g.memes < R.minMemes ? null : Math.round((100 * (g.withheld + R.reportedCounts * g.reported + R.pullTo * R.pullMemes)) / (g.memes + R.pullMemes));
      return { templateId, memes: g.memes, withheld: g.withheld, onReportedStories: g.reported, risk, level: risk === null ? "too_few" : risk >= R.high ? "high" : risk >= R.raised ? "raised" : "low" };
    })
    .sort((a, b) => (b.risk ?? -1) - (a.risk ?? -1) || b.memes - a.memes || a.templateId.localeCompare(b.templateId));
}

export interface MemeWatch {
  version: typeof MEME_SPIKE_VERSION;
  generatedAt: string;
  funnel: { days: number; made: number; posted: number; didWell: number; reports: number; withheld: number };
  spikes: (MemeSpike & { headline: string | null })[];
  alerts: { at: string; clusterId: string; level: string; reasons: string[]; told: number }[];
  templates: TemplateRisk[];
  /** True when there were more memes, posts or reports than could be read. */
  partial: boolean;
  /** Reviewers with a working webhook. With none, an alert is seen only on this page. */
  reviewersReached: number;
}
