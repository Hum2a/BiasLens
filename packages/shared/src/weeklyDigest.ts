/** Weekly agent digest: picks, posts, top/bottom performers, claim waste, feedback themes (PRJ-5905). */
import type { Claim, Feedback } from "./schemas";

export const WEEKLY_DIGEST_VERSION = "weekly-agent-digest-v1";
export const NEGATIVE_DIGEST_REASONS = ["dud", "stale", "risky", "duplicate", "unsafe", "wrong_facts"] as const;

export function mondayUtc(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay(); // 0 Sun .. 6 Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

export function normalizeWeekStart(input?: string | Date | null): Date {
  if (input instanceof Date && Number.isFinite(input.getTime())) return mondayUtc(input);
  if (typeof input === "string" && Number.isFinite(Date.parse(input))) return mondayUtc(new Date(input));
  return mondayUtc(new Date());
}

export interface DigestPerformer {
  storyId: string;
  clusterId: string | null;
  title: string | null;
  positive: number;
  negative: number;
  total: number;
  agents: string[];
}

export interface WeeklyAgentDigest {
  version: string;
  weekStart: string;
  weekEnd: string;
  generatedAt: string;
  empty: boolean;
  summary: string;
  picks: { claimsCreated: number; byAgent: { agent: string; claims: number; converted: number; wasted: number }[]; converted: number; activeUnconverted: number };
  posts: { postedFeedback: number; uniqueStories: number; postedUrls: number; byAgent: { agent: string; posts: number }[] };
  performers: { top: DigestPerformer[]; bottom: DigestPerformer[] };
  duds: { count: number; byReason: Record<string, number>; rejects: number };
  claimWaste: { wasted: number; converted: number; total: number; wasteRate: number; activeUnconverted: number; samples: { claimId: string; storyId: string; agent: string; status: string }[] };
  feedbackThemes: { total: number; byReason: Record<string, number>; byOutcome: Record<string, number>; topTheme: string | null; notesSample: number };
  needsAttention: string[];
  decisionsRequired: { code: string; message: string }[];
  provenance: { version: string; rule: string };
}

/** Build the weekly agent digest from real claim/feedback data for the Monday-based UTC week. */
export function buildWeeklyAgentDigest(input: {
  claims: Claim[];
  feedback: Feedback[];
  stories?: { id: string; clusterId?: string | null; title: string }[];
  now: Date;
  weekStart?: string | Date | null;
}): WeeklyAgentDigest {
  const start = normalizeWeekStart(input.weekStart ?? input.now);
  const end = new Date(start.getTime() + 7 * 86_400_000);
  const fromIso = start.toISOString();
  const toIso = end.toISOString();
  const inWindow = (ts: string) => {
    const t = Date.parse(ts);
    return Number.isFinite(t) && t >= start.getTime() && t < end.getTime();
  };
  const claims = input.claims.filter((c) => inWindow(c.createdAt));
  const feedback = input.feedback.filter((f) => inWindow(f.createdAt));
  const storyById = new Map((input.stories ?? []).map((s) => [s.id, s]));

  const byAgentMap = new Map<string, { agent: string; claims: number; converted: number; wasted: number }>();
  for (const c of claims) {
    const row = byAgentMap.get(c.agent) ?? { agent: c.agent, claims: 0, converted: 0, wasted: 0 };
    row.claims++;
    if (c.status === "converted") row.converted++;
    if (c.status === "expired" || c.status === "released") row.wasted++;
    byAgentMap.set(c.agent, row);
  }
  const byAgent = [...byAgentMap.values()].sort((a, b) => b.claims - a.claims || a.agent.localeCompare(b.agent));
  const converted = claims.filter((c) => c.status === "converted").length;
  const wastedClaims = claims.filter((c) => c.status === "expired" || c.status === "released");
  const activeUnconverted = claims.filter((c) => c.status === "active").length;

  const posted = feedback.filter((f) => f.outcome === "posted");
  const postedByAgentMap = new Map<string, number>();
  for (const f of posted) postedByAgentMap.set(f.agent, (postedByAgentMap.get(f.agent) ?? 0) + 1);
  const postsByAgent = [...postedByAgentMap.entries()].map(([agent, posts]) => ({ agent, posts })).sort((a, b) => b.posts - a.posts || a.agent.localeCompare(b.agent));

  const fbByStory = new Map<string, { positive: number; negative: number; agents: Set<string> }>();
  for (const f of feedback) {
    const row = fbByStory.get(f.storyId) ?? { positive: 0, negative: 0, agents: new Set<string>() };
    row.agents.add(f.agent);
    const isNegative = NEGATIVE_DIGEST_REASONS.includes(f.reasonCode as (typeof NEGATIVE_DIGEST_REASONS)[number]) || f.outcome === "rejected";
    const isPositive = f.reasonCode === "great" || f.outcome === "posted";
    if (isNegative) row.negative++;
    else if (isPositive) row.positive++;
    fbByStory.set(f.storyId, row);
  }
  const performers: DigestPerformer[] = [...fbByStory.entries()].map(([storyId, row]) => {
    const story = storyById.get(storyId);
    return {
      storyId,
      clusterId: story?.clusterId ?? null,
      title: story?.title ?? null,
      positive: row.positive,
      negative: row.negative,
      total: row.positive + row.negative,
      agents: [...row.agents].sort(),
    };
  });
  const rank = (p: DigestPerformer) => p.positive - p.negative;
  const top = performers
    .filter((p) => p.positive > 0 && p.positive >= p.negative)
    .sort((a, b) => rank(b) - rank(a) || b.positive - a.positive || a.storyId.localeCompare(b.storyId))
    .slice(0, 3);
  const bottom = performers
    .filter((p) => p.negative > 0)
    .sort((a, b) => rank(a) - rank(b) || b.negative - a.negative || a.storyId.localeCompare(b.storyId))
    .slice(0, 3);

  const byReason: Record<string, number> = {};
  const byOutcome: Record<string, number> = {};
  for (const f of feedback) {
    byReason[f.reasonCode] = (byReason[f.reasonCode] ?? 0) + 1;
    const outcome = f.outcome ?? "unspecified";
    byOutcome[outcome] = (byOutcome[outcome] ?? 0) + 1;
  }
  const topTheme = Object.entries(byReason).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  const dudReasons: Record<string, number> = {};
  for (const r of NEGATIVE_DIGEST_REASONS) if (byReason[r]) dudReasons[r] = byReason[r];
  const dudCount = Object.values(dudReasons).reduce((a, b) => a + b, 0);
  const rejects = feedback.filter((f) => f.outcome === "rejected" || NEGATIVE_DIGEST_REASONS.includes(f.reasonCode as (typeof NEGATIVE_DIGEST_REASONS)[number])).length;

  const wasteRate = claims.length > 0 ? Math.round((wastedClaims.length / claims.length) * 1000) / 1000 : 0;
  const empty = claims.length === 0 && feedback.length === 0 && posted.length === 0;
  const needsAttention: string[] = [];
  const decisionsRequired: { code: string; message: string }[] = [];
  if (!empty && claims.length > 0 && posted.length === 0) {
    const msg = `No posts recorded this week despite ${claims.length} claim(s); review claim waste (${wastedClaims.length} expired/released).`;
    needsAttention.push(msg);
    decisionsRequired.push({ code: "no_posts_with_claims", message: msg });
  }
  if (claims.length >= 4 && wasteRate >= 0.5) {
    const msg = `Claim waste rate is ${Math.round(wasteRate * 100)}% (${wastedClaims.length}/${claims.length}); consider coaching or tightening claim caps.`;
    needsAttention.push(msg);
    decisionsRequired.push({ code: "high_claim_waste", message: msg });
  }
  if (dudCount >= 3 && dudCount > posted.length) {
    const msg = `${dudCount} dud/negative feedback items exceeded ${posted.length} posts this week; review bottom performers and feedback themes.`;
    needsAttention.push(msg);
    decisionsRequired.push({ code: "duds_exceed_posts", message: msg });
  }
  const summary = empty
    ? `No agent activity in the week of ${fromIso.slice(0, 10)} to ${new Date(end.getTime() - 1).toISOString().slice(0, 10)}: no claims, posts or feedback recorded.`
    : `Week of ${fromIso.slice(0, 10)}: ${claims.length} claim(s) from ${byAgent.length} agent(s), ${posted.length} post(s) across ${new Set(posted.map((p) => p.storyId)).size} story/stories, ${wastedClaims.length} wasted claim(s), ${feedback.length} feedback item(s); top feedback theme: ${topTheme ?? "none"}. ${decisionsRequired.length > 0 ? `${decisionsRequired.length} item(s) need attention.` : "No decisions required."}`;

  return {
    version: WEEKLY_DIGEST_VERSION,
    weekStart: fromIso,
    weekEnd: toIso,
    generatedAt: input.now.toISOString(),
    empty,
    summary,
    picks: { claimsCreated: claims.length, byAgent, converted, activeUnconverted },
    posts: { postedFeedback: posted.length, uniqueStories: new Set(posted.map((p) => p.storyId)).size, postedUrls: new Set(posted.map((p) => p.postedUrl).filter(Boolean)).size, byAgent: postsByAgent },
    performers: { top, bottom },
    duds: { count: dudCount, byReason: dudReasons, rejects },
    claimWaste: {
      wasted: wastedClaims.length,
      converted,
      total: claims.length,
      wasteRate,
      activeUnconverted,
      samples: wastedClaims.slice(0, 5).map((c) => ({ claimId: c.claimId, storyId: c.storyId, agent: c.agent, status: c.status })),
    },
    feedbackThemes: { total: feedback.length, byReason, byOutcome, topTheme, notesSample: feedback.filter((f) => Boolean(f.note)).length },
    needsAttention,
    decisionsRequired,
    provenance: {
      version: WEEKLY_DIGEST_VERSION,
      rule: "UTC Monday-based week window [weekStart, weekStart+7d); claims by createdAt, feedback by createdAt; top/bottom performers ranked by feedback score; waste = claims created this week now expired/released",
    },
  };
}
