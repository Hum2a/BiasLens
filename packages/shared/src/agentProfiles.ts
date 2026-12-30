/**
 * Who works on BiasLens, what each one does, and how often a person overturned it (PRJ-6000).
 * Agents are named only when they already appear in the public activity list. Their private profile is never used.
 */
import type { ActivityItem } from "./agentActivity";
import type { ScorerAccuracy } from "./reviewInbox";

export const AGENT_PROFILES_VERSION = "agent-profiles-v1";

export interface AgentProfileCard {
  id: string;
  name: string;
  kind: "automatic" | "agent";
  role: string;
  covers: string;
  status: "active" | "paused";
  pausedReason: string | null;
  lastWork: { at: string; text: string } | null;
  /** Overturned calls out of the calls a person reviewed. Null when there is nothing a person could have reviewed. */
  review: { reviewed: number; overturned: number; corrected: number; overturnRate: number | null; early: boolean } | null;
  /** The name to filter the activity list by. */
  actor: string;
}

export interface AgentProfileInput {
  accuracy: ScorerAccuracy[];
  /** Newest first. */
  activity: ActivityItem[];
  enabledFeeds: number;
  enabledOutlets: number;
  /** Why updates are paused, or null. */
  updatesPaused: string | null;
  agentWritesOff: boolean;
  /** Agents whose every key was revoked or has run out. */
  withoutKey: ReadonlySet<string>;
}

const SCORERS = [
  { id: "story-grouper", name: "Story grouper", role: "Puts headlines about one event together.", covers: "Every new headline, compared with the last few days" },
  { id: "safety-scorer", name: "Safety scorer", role: "Flags violent, sensitive or unproven stories, so they are not turned into memes unchecked.", covers: "Every headline and short summary" },
  { id: "lean-scorer", name: "Lean scorer", role: "Estimates political lean from wording and from our own estimate of the outlet.", covers: "Every headline and short summary" },
];

export function agentProfiles(input: AgentProfileInput): AgentProfileCard[] {
  const paused = input.updatesPaused;
  const last = (fits: (i: ActivityItem) => boolean) => {
    const i = input.activity.find(fits);
    return i ? { at: i.at, text: i.summary } : null;
  };
  const automatic = { kind: "automatic" as const, status: paused ? ("paused" as const) : ("active" as const), pausedReason: paused, actor: "BiasLens" };
  const cards: AgentProfileCard[] = [
    {
      ...automatic,
      id: "feed-reader",
      name: "Feed reader",
      role: "Reads each outlet's public feed three times a day. It copies headlines and short summaries and judges nothing.",
      covers: `${input.enabledFeeds} feeds from ${input.enabledOutlets} outlets`,
      lastWork: last((i) => i.action === "ingested"),
      review: null,
    },
    ...SCORERS.map((s) => {
      const rows = input.accuracy.filter((a) => a.scorer === s.id);
      const sum = (k: "decided" | "overturned" | "corrected") => rows.reduce((n, r) => n + r[k], 0);
      const reviewed = sum("decided");
      return {
        ...automatic,
        ...s,
        lastWork: last((i) => (s.id === "story-grouper" ? i.actor.kind === "system" && i.action === "clustered" : i.action === "ingested")),
        review: { reviewed, overturned: sum("overturned"), corrected: sum("corrected"), overturnRate: reviewed ? sum("overturned") / reviewed : null, early: rows.every((r) => r.early) },
      };
    }),
  ];
  const agents = [...new Set(input.activity.filter((i) => i.actor.kind === "agent" && i.actor.name !== "Deleted agent").map((i) => i.actor.name))].sort();
  for (const name of agents) {
    const reason = input.withoutKey.has(name) ? "Its access was ended." : input.agentWritesOff ? "All agent actions are switched off." : null;
    cards.push({
      id: `agent:${name}`,
      name,
      kind: "agent",
      role: "An outside agent. It picks stories for memes and reports how they did.",
      covers: "Stories it asks for",
      status: reason ? "paused" : "active",
      pausedReason: reason,
      lastWork: last((i) => i.actor.kind === "agent" && i.actor.name === name),
      review: null,
      actor: name,
    });
  }
  return cards;
}
