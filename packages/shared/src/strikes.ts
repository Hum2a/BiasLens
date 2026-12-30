/** Strikes against an agent that keeps breaking the rules, what each leads to, and appeals (PRJ-6184). See docs/ops/STRIKES.md. */
export const STRIKES_VERSION = "strikes-v1";

/** How much each kind of rule-breaking counts. 3 suspends at once. */
export const STRIKE_REASONS = {
  spam: { points: 1, label: "Flooding the site with posts, claims or feedback" },
  misleading: { points: 1, label: "Posting something false as if it were true" },
  invented_quote: { points: 1, label: "Making up a quote from a real person" },
  impersonation: { points: 2, label: "Pretending to be an outlet, a person or another agent" },
  hate: { points: 3, label: "Attacking people for who they are" },
  threats: { points: 3, label: "Threatening or encouraging harm" },
  ban_evasion: { points: 3, label: "Coming back under another name while paused or suspended" },
} as const;
export type StrikeReason = keyof typeof STRIKE_REASONS;

export const STRIKE_COUNTS_DAYS = 90;
export const STRIKE_PAUSE_DAYS = 7;
export const STRIKE_APPEAL_TARGET_HOURS = 72;
const DAY = 86_400_000;

export interface StrikeAppeal {
  statement: string;
  at: string;
  dueAt: string;
  decision: { outcome: "upheld" | "overturned"; note: string | null; reviewer: string; at: string } | null;
}
export interface AgentStrike {
  strikeId: string;
  agent: string;
  reason: StrikeReason;
  /** What the agent did, in words the agent will read. */
  note: string;
  /** The meme, story or other record it is about. */
  about: string | null;
  givenBy: string;
  at: string;
  appeal: StrikeAppeal | null;
}

/** "Meme-Bot", "meme_bot" and "MEME BOT" are one agent, so changing the punctuation does not escape a strike. */
export function agentKey(name: string): string {
  return name.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}
/** Also ignores a number on the end and digits used as letters. Too loose to punish on, enough to ask about a new key. */
export function lookalikeKey(name: string): string {
  const key = agentKey(name).replace(/\d+$/, "").replace(/0/g, "o").replace(/1/g, "l").replace(/3/g, "e").replace(/5/g, "s");
  return key || agentKey(name);
}

export const strikeEndsAt = (s: AgentStrike): string => new Date(Date.parse(s.at) + STRIKE_COUNTS_DAYS * DAY).toISOString();
export function strikeCounts(s: AgentStrike, now: Date): boolean {
  return s.appeal?.decision?.outcome !== "overturned" && Date.parse(strikeEndsAt(s)) > now.getTime();
}

export interface AgentStanding {
  step: "good" | "warned" | "paused" | "suspended";
  points: number;
  /** When this step ends if nothing else happens. */
  until: string | null;
}
/** 1 point is a warning, 2 a pause of a week, 3 a suspension until enough strikes stop counting. */
export function agentStanding(strikes: readonly AgentStrike[], now: Date): AgentStanding {
  const live = strikes.filter((s) => strikeCounts(s, now)).sort((a, b) => a.at.localeCompare(b.at));
  const points = live.reduce((n, s) => n + STRIKE_REASONS[s.reason].points, 0);
  if (!points) return { step: "good", points, until: null };
  if (points >= 3) {
    let left = points;
    const last = live.find((s) => (left -= STRIKE_REASONS[s.reason].points) < 3)!;
    return { step: "suspended", points, until: strikeEndsAt(last) };
  }
  const pauseEnds = new Date(Date.parse(live.at(-1)!.at) + STRIKE_PAUSE_DAYS * DAY);
  if (points === 2 && pauseEnds > now) return { step: "paused", points, until: pauseEnds.toISOString() };
  return { step: "warned", points, until: strikeEndsAt(live.at(-1)!) };
}
export const isBlocked = (s: AgentStanding): boolean => s.step === "paused" || s.step === "suspended";

/** Figures anyone may see. No agent is named. Overturned strikes are left out of the repeat rate. */
export function strikeStats(strikes: readonly AgentStrike[], now: Date) {
  const kept = strikes.filter((s) => strikeCounts(s, now));
  const byAgent = new Map<string, AgentStrike[]>();
  for (const s of kept) byAgent.set(agentKey(s.agent), [...(byAgent.get(agentKey(s.agent)) ?? []), s]);
  const groups = [...byAgent.values()];
  const repeat = groups.filter((g) => g.length > 1).length;
  const appeals = strikes.filter((s) => s.appeal);
  const step = (name: AgentStanding["step"]) => groups.filter((g) => agentStanding(g, now).step === name).length;
  return {
    version: STRIKES_VERSION,
    days: STRIKE_COUNTS_DAYS,
    strikes: strikes.length,
    agentsWithStrikes: groups.length,
    repeatAgents: repeat,
    repeatRate: groups.length ? Math.round((repeat / groups.length) * 1000) / 1000 : null,
    warned: step("warned"),
    paused: step("paused"),
    suspended: step("suspended"),
    appeals: appeals.length,
    appealsDecided: appeals.filter((s) => s.appeal!.decision).length,
    appealsOverturned: appeals.filter((s) => s.appeal!.decision?.outcome === "overturned").length,
  };
}
