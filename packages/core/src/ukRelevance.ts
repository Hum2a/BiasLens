/** UK relevance rubric with evidence on every headline (PRJ-5795). Deterministic, auditable, devolved-nations balanced. */
export const UK_RELEVANCE_VERSION = "uk-relevance-v1";

export interface UkRelevanceEvidence {
  group: string;
  term: string;
  weight: number;
  axis?: string;
}

export interface UkRelevance {
  version: string;
  score: number;
  band: "high" | "medium" | "low" | "none";
  evidence: UkRelevanceEvidence[];
  coverage: string[];
}

interface AnchorGroup {
  group: string;
  axis: string;
  weight: number;
  terms: string[];
}

// Weight design: devolved-nation anchors (8) >= UK-wide (8) > London (6) > England-only (5) so an equivalent
// London/England-only headline cannot outrank a devolved-nation or UK-wide headline (PRJ-5795 skew audit).
export const UK_RELEVANCE_ANCHORS: AnchorGroup[] = [
  {
    group: "uk_wide",
    axis: "uk_wide",
    weight: 8,
    terms: [
      "united kingdom",
      "uk",
      "britain",
      "british",
      "westminster",
      "parliament",
      "mps",
      "house of commons",
      "house of lords",
      "prime minister",
      "cabinet office",
      "civil service",
      "nhs",
      "bbc",
      "ofcom",
      "bank of england",
      "hmrc",
      "dwp",
      "met office",
      "royal family",
      "cost of living",
      "chancellor",
      "council tax",
      "stamp duty",
      "tv licence",
      "post office",
      "royal mail",
    ],
  },
  {
    group: "devolved_scotland",
    axis: "scotland",
    weight: 8,
    terms: ["scotland", "scottish", "holyrood", "snp", "edinburgh", "glasgow", "highlands", "nhs scotland"],
  },
  {
    group: "devolved_wales",
    axis: "wales",
    weight: 8,
    terms: ["wales", "welsh", "senedd", "cardiff", "plaid cymru", "nhs wales", "snowdonia"],
  },
  {
    group: "devolved_northern_ireland",
    axis: "northern_ireland",
    weight: 8,
    terms: ["northern ireland", "stormont", "sinn fein", "dup", "belfast", "derry", "northern irish"],
  },
  {
    group: "london",
    axis: "london",
    weight: 6,
    terms: ["london", "city of london", "tfl", "tube strike", "london assembly", "london mayor"],
  },
  {
    group: "england",
    axis: "england",
    weight: 5,
    terms: ["england", "english", "ofsted", "ofgem", "ofwat", "premier league", "the fa", "wimbledon"],
  },
  {
    group: "institutions",
    axis: "uk_wide",
    weight: 6,
    terms: ["electoral commission", "football association", "parliamentary", "select committee", "public inquiry"],
  },
  {
    group: "slang_culture",
    axis: "culture",
    weight: 4,
    terms: [
      "chippy",
      "cuppa",
      "innit",
      "lorry",
      "bin day",
      "bins",
      "postcode",
      "gcse",
      "gcses",
      "a-levels",
      "a levels",
      "half term",
      "blackpool",
      "corrie",
      "eastenders",
      "strictly come dancing",
      "love island",
      "car boot",
      "bants",
      "uni",
    ],
  },
  {
    group: "calendar_hooks",
    axis: "calendar",
    weight: 4,
    terms: [
      "bank holiday",
      "exam results",
      "gcse results",
      "a-level results",
      "boxing day",
      "bonfire night",
      "guy fawkes",
      "christmas",
      "euros",
      "world cup",
      "glastonbury",
      "weather warning",
      "rail strike",
      "budget day",
    ],
  },
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasTerm(haystackLower: string, term: string): boolean {
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegex(term.toLowerCase())}(?:$|[^a-z0-9])`, "i").test(haystackLower);
}

export function computeUkRelevance(title: string, excerpt?: string | null): UkRelevance {
  const hay = `${title ?? ""} ${excerpt ?? ""}`.toLowerCase();
  const evidence: UkRelevanceEvidence[] = [];
  const covered = new Set<string>();
  const seenTerms = new Set<string>();
  let total = 0;
  for (const group of UK_RELEVANCE_ANCHORS) {
    const matched = group.terms.filter((term) => hasTerm(hay, term));
    // Avoid double-counting overlapping anchors in the same group (e.g. "london" + "london mayor").
    const filtered = matched.filter((term) => !matched.some((other) => other !== term && other.includes(term)));
    for (const term of filtered) {
      const key = `${group.group}:${term}`;
      if (seenTerms.has(key)) continue;
      seenTerms.add(key);
      evidence.push({ group: group.group, term, weight: group.weight, axis: group.axis });
      covered.add(group.axis);
      total += group.weight;
    }
  }
  const score = Math.max(0, Math.min(100, Math.round(total)));
  const band: UkRelevance["band"] = score >= 40 ? "high" : score >= 15 ? "medium" : score > 0 ? "low" : "none";
  return {
    version: UK_RELEVANCE_VERSION,
    score,
    band,
    evidence: evidence.slice(0, 16),
    coverage: [...covered].sort(),
  };
}

/** Audit helper: checks London/England-only share stays within tolerance and weight symmetry holds (PRJ-5795). */
export function auditUkRelevanceSkew(
  items: { title: string; excerpt?: string | null }[],
  opts: { tolerance?: number } = {},
) {
  const tolerance = opts.tolerance ?? 0.4;
  let evidenced = 0;
  let londonEnglandOnly = 0;
  let devolvedPresent = 0;
  let ukWidePresent = 0;
  let londonOnlySum = 0;
  let londonOnlyN = 0;
  let devolvedOnlySum = 0;
  let devolvedOnlyN = 0;
  for (const it of items) {
    const r = computeUkRelevance(it.title, it.excerpt);
    if (!r.evidence.length) continue;
    evidenced++;
    const cov = new Set(r.coverage);
    const isLEOnly = cov.size > 0 && [...cov].every((c) => c === "london" || c === "england");
    if (isLEOnly) {
      londonEnglandOnly++;
      londonOnlySum += r.score;
      londonOnlyN++;
    }
    if (cov.has("scotland") || cov.has("wales") || cov.has("northern_ireland")) {
      devolvedPresent++;
      if (!cov.has("uk_wide") && !cov.has("london") && !cov.has("england")) {
        devolvedOnlySum += r.score;
        devolvedOnlyN++;
      }
    }
    if (cov.has("uk_wide")) ukWidePresent++;
  }
  const londonWeight = UK_RELEVANCE_ANCHORS.find((g) => g.group === "london")!.weight;
  const englandWeight = UK_RELEVANCE_ANCHORS.find((g) => g.group === "england")!.weight;
  const minDevolvedWeight = Math.min(
    ...UK_RELEVANCE_ANCHORS.filter((g) => g.group.startsWith("devolved_")).map((g) => g.weight),
  );
  const londonOnlyShare = evidenced ? Math.round((londonEnglandOnly / evidenced) * 100) / 100 : 0;
  const avgLondonOnly = londonOnlyN ? Math.round((londonOnlySum / londonOnlyN) * 100) / 100 : 0;
  const avgDevolvedOnly = devolvedOnlyN ? Math.round((devolvedOnlySum / devolvedOnlyN) * 100) / 100 : 0;
  const symmetryOk = londonWeight <= minDevolvedWeight && englandWeight <= minDevolvedWeight;
  return {
    version: UK_RELEVANCE_VERSION,
    evidenced,
    londonEnglandOnly,
    devolvedPresent,
    ukWidePresent,
    londonOnlyShare,
    tolerance,
    avgLondonOnly,
    avgDevolvedOnly,
    symmetryOk,
    withinTolerance: londonOnlyShare <= tolerance && symmetryOk && avgLondonOnly <= avgDevolvedOnly + 0.001,
  };
}
