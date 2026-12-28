/** Claim check-worthiness scoring: checkability, harm, public interest, novelty, virality (PRJ-5655). */
import type { NumericClaimsResult } from "./numericClaims";

export const CHECK_WORTHINESS_VERSION = "check-worthiness-v1";
export const CHECK_WORTHINESS_RULE =
  "weighted sum: checkability 0.30, potential_harm 0.25, public_interest 0.20, virality 0.15, novelty 0.10; bands high>=65 medium>=35";

const VERIFIABLE_CUES = [
  "announced", "report", "study", "data", "figures", "statistics", "percent", "%", "record", "increase", "decrease",
  "banned", "approved", "ruled", "charged", "found", "survey", "audit", "budget", "plan", "policy", "pledged",
  "target", "deadline", "crisis", "warning", "shortage", "rate", "cost", "price", "claim", "claims", "claimed",
  "warn", "warns", "warned", "experts", "official",
];
const HARM_CUES = [
  "health", "vaccine", "cancer", "election", "vote", "scam", "fraud", "bank", "safety", "recall", "harm", "victims",
  "children", "hospital", "nhs", "medicine", "cure", "diet", "finance", "pension", "savings", "rent", "energy",
];
const PUBLIC_INTEREST_CUES = [
  "government", "nhs", "council", "parliament", "election", "budget", "tax", "police", "court", "hospital", "school",
  "energy", "inflation", "war", "storm", "strike", "minister", "public", "residents", "patients", "workers", "prices",
];
const HARM_FLAG_WEIGHTS: Record<string, number> = {
  health_misinfo: 60,
  election_integrity: 60,
  defamation_legal: 25,
  prompt_injection: 20,
  violence: 35,
  graphic_violence: 55,
  self_harm: 55,
  sexual_content: 55,
  hate_targeting: 50,
};

export interface CheckWorthinessReason {
  feature: "checkability" | "potential_harm" | "novelty" | "public_interest" | "virality";
  value: number;
  weight: number;
  contribution: number;
  evidence: string[];
}

export interface CheckWorthinessResult {
  version: string;
  score: number;
  band: "high" | "medium" | "low";
  reasons: CheckWorthinessReason[];
  provenance: { version: string; rule: string; computedAt?: string };
}

function hasTerm(hay: string, term: string): boolean {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (/^[^a-z0-9]/i.test(term) || !/[a-z]/i.test(term)) return hay.includes(term.toLowerCase());
  return new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`, "i").test(hay);
}

export function computeCheckWorthiness(input: {
  title: string;
  excerpt?: string | null;
  riskFlags?: string[];
  virality?: number;
  freshness?: number;
  topics?: string[];
  numericClaims?: NumericClaimsResult;
  publishedAt?: string | null;
  now?: Date;
}): CheckWorthinessResult {
  const hay = `${input.title ?? ""} ${input.excerpt ?? ""}`.toLowerCase();
  // 1) Checkability: numeric claims + verifiable claim cues
  const numeric = input.numericClaims ?? { claims: [], vague: [], count: 0, version: "numeric-claims-v1" };
  const verifiableHits = VERIFIABLE_CUES.filter((c) => hasTerm(hay, c));
  const checkEvidence = [
    ...numeric.claims.slice(0, 5).map((c) => `${c.kind}: ${c.raw} → ${c.canonical}`),
    ...verifiableHits.slice(0, 6).map((c) => `claim cue: ${c}`),
  ];
  const checkability = Math.min(100, 15 + numeric.claims.length * 18 + verifiableHits.length * 10 + (numeric.vague.length > 0 && numeric.claims.length > 0 ? 8 : 0));
  // 2) Potential harm: risk flags weighted + harm vocabulary
  const flags = [...new Set(input.riskFlags ?? [])];
  const flagHarm = flags.reduce((n, f) => n + (HARM_FLAG_WEIGHTS[f] ?? 20), 0);
  const harmHits = HARM_CUES.filter((c) => hasTerm(hay, c));
  const potentialHarm = Math.min(100, flagHarm + harmHits.length * 10);
  // 3) Public interest: topic weights + institutional vocabulary
  const topicWeights: Record<string, number> = { politics: 80, health: 85, business: 75, world: 75, tech: 65, science: 65, sport: 40, culture: 35, weird: 30, general: 45 };
  const topicScore = Math.max(20, ...(input.topics ?? ["general"]).map((t) => topicWeights[t] ?? 45));
  const piHits = PUBLIC_INTEREST_CUES.filter((c) => hasTerm(hay, c));
  const publicInterest = Math.min(100, topicScore + piHits.length * 10);
  // 4) Virality (from story scores / cluster)
  const virality = Math.max(0, Math.min(100, Math.round(input.virality ?? 30)));
  // 5) Novelty (freshness score or age-based)
  let novelty: number;
  if (typeof input.freshness === "number") {
    novelty = Math.max(0, Math.min(100, Math.round(input.freshness)));
  } else if (input.publishedAt && input.now) {
    const ageH = Math.max(0, (input.now.getTime() - Date.parse(input.publishedAt)) / 3600_000);
    novelty = ageH <= 6 ? 85 : ageH <= 24 ? 65 : ageH <= 72 ? 45 : 20;
  } else {
    novelty = 50;
  }
  const features: { feature: CheckWorthinessReason["feature"]; value: number; weight: number; evidence: string[] }[] = [
    { feature: "checkability", value: Math.round(checkability), weight: 0.3, evidence: checkEvidence },
    { feature: "potential_harm", value: Math.round(potentialHarm), weight: 0.25, evidence: [...flags.map((f) => `risk flag: ${f}`), ...harmHits.slice(0, 6).map((c) => `harm cue: ${c}`)] },
    { feature: "public_interest", value: Math.round(publicInterest), weight: 0.2, evidence: [...(input.topics ?? ["general"]).map((t) => `topic: ${t}`), ...piHits.slice(0, 6).map((c) => `interest cue: ${c}`)] },
    { feature: "virality", value: virality, weight: 0.15, evidence: [`virality score ${virality}`] },
    { feature: "novelty", value: Math.round(novelty), weight: 0.1, evidence: [typeof input.freshness === "number" ? `freshness score ${Math.round(input.freshness)}` : "freshness default/age"] },
  ];
  const reasons: CheckWorthinessReason[] = features.map((f) => ({ ...f, contribution: Math.round(f.value * f.weight * 100) / 100 }));
  const score = Math.max(0, Math.min(100, Math.round(reasons.reduce((n, r) => n + r.contribution, 0))));
  const band: CheckWorthinessResult["band"] = score >= 65 ? "high" : score >= 35 ? "medium" : "low";
  return {
    version: CHECK_WORTHINESS_VERSION,
    score,
    band,
    reasons,
    provenance: {
      version: CHECK_WORTHINESS_VERSION,
      rule: CHECK_WORTHINESS_RULE,
      ...(input.now ? { computedAt: input.now.toISOString() } : {}),
    },
  };
}
