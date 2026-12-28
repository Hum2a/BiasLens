/** Detect genuinely new angle vs rehashed story with new wording (PRJ-5779). */
export const ANGLE_NOVELTY_VERSION = "angle-novelty-v1";
export const ANGLE_NOVELTY_RULE =
  "content tokens (stopwords/generic news verbs removed) Jaccard vs recent coverage; >=0.88 duplicate; >=2 novel content terms -> new_angle; >=0.40 similarity or >=4 shared terms with <2 novel terms -> rehashed; empty corpus -> insufficient_context";

const STOP = new Set([
  "the", "and", "for", "with", "from", "after", "over", "into", "that", "this", "have", "has", "are", "was", "were",
  "will", "would", "could", "should", "its", "their", "they", "them", "about", "amid", "new", "news", "says", "said",
  "report", "reports", "latest", "update", "updates", "live", "video", "today", "yesterday", "week", "month", "year",
  "years", "gives", "give", "go", "ahead", "gets", "get", "approves", "approve", "approved", "backs", "backed",
  "unveils", "unveiled", "confirms", "confirmed", "announces", "announced", "calls", "called", "sparks", "sparked",
  "faces", "warn", "warns", "warned", "tells", "told", "makes", "made", "takes", "took", "set", "sets", "plans",
  "plan", "planning", "people", "public", "after", "amid", "under", "more", "than", "just", "also", "very", "been",
  "being", "while", "where", "when", "what", "which", "who", "why", "how",
]);

export interface AngleNoveltyResult {
  version: string;
  classification: "new_angle" | "rehashed" | "duplicate" | "insufficient_context";
  score: number;
  novelTerms: string[];
  sharedTerms: string[];
  nearest: { headline: string; similarity: number } | null;
  evidence: string[];
  provenance: { version: string; rule: string; computedAt: string };
}

function contentTokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const t of (text ?? "").toLowerCase().replace(/[^a-z0-9£$%]+/g, " ").split(/\s+/)) {
    if (t.length >= 3 && !STOP.has(t) && !/^\d+$/.test(t)) out.add(t);
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

export function classifyAngleNovelty(input: {
  story: { title: string; excerpt?: string | null };
  recentCoverage: { title: string; excerpt?: string | null; sourceId?: string; publishedAt?: string | null }[];
  now?: Date;
}): AngleNoveltyResult {
  const now = input.now ?? new Date();
  const cand = contentTokens(`${input.story.title} ${input.story.excerpt ?? ""}`);
  if (!input.recentCoverage.length) {
    return {
      version: ANGLE_NOVELTY_VERSION,
      classification: "insufficient_context",
      score: 50,
      novelTerms: [...cand].sort(),
      sharedTerms: [],
      nearest: null,
      evidence: ["no recent coverage in corpus to compare against"],
      provenance: { version: ANGLE_NOVELTY_VERSION, rule: ANGLE_NOVELTY_RULE, computedAt: now.toISOString() },
    };
  }
  const corpusUnion = new Set<string>();
  let maxSim = 0;
  let nearestHeadline = "";
  for (const cov of input.recentCoverage) {
    const toks = contentTokens(`${cov.title} ${cov.excerpt ?? ""}`);
    for (const t of toks) corpusUnion.add(t);
    const sim = jaccard(cand, toks);
    if (sim > maxSim) {
      maxSim = sim;
      nearestHeadline = cov.title;
    }
  }
  const novelTerms = [...cand].filter((t) => !corpusUnion.has(t)).sort();
  const sharedTerms = [...cand].filter((t) => corpusUnion.has(t)).sort();
  let classification: AngleNoveltyResult["classification"];
  let score: number;
  if (maxSim >= 0.88) {
    classification = "duplicate";
    score = Math.max(0, Math.min(15, Math.round((1 - maxSim) * 100)));
  } else if (novelTerms.length >= 2 || maxSim < 0.3) {
    classification = "new_angle";
    score = Math.max(55, Math.min(100, Math.round((1 - maxSim) * 60 + Math.min(40, novelTerms.length * 12))));
  } else if (maxSim >= 0.4 || sharedTerms.length >= 4) {
    classification = "rehashed";
    score = Math.max(10, Math.min(45, Math.round((1 - maxSim) * 50)));
  } else {
    classification = "new_angle";
    score = 60;
  }
  const evidence = [
    `nearest headline: ${nearestHeadline} (body Jaccard ${Math.round(maxSim * 100)}%)`,
    novelTerms.length ? `novel terms: ${novelTerms.slice(0, 8).join(", ")}` : "no novel content terms",
    sharedTerms.length ? `shared terms: ${sharedTerms.slice(0, 8).join(", ")}` : "no shared content terms",
    `classification ${classification} (score ${score})`,
  ];
  return {
    version: ANGLE_NOVELTY_VERSION,
    classification,
    score,
    novelTerms,
    sharedTerms,
    nearest: { headline: nearestHeadline, similarity: Math.round(maxSim * 10000) / 10000 },
    evidence,
    provenance: { version: ANGLE_NOVELTY_VERSION, rule: ANGLE_NOVELTY_RULE, computedAt: now.toISOString() },
  };
}
