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

/** UK-specific slang, humour and shared reference points (PRJ-5793); detected with spans by detectUkSlang. */
export const UK_SLANG_LEXICON: { category: "slang" | "humour" | "shared_reference"; terms: string[] }[] = [
  {
    category: "slang",
    terms: ["cheeky", "knackered", "brolly", "telly", "quid", "bloke", "graft", "nicked", "mardy", "scran", "brew", "footy", "fiver", "tenner", "banter", "taking the mick", "mickey taking", "faff", "kerfuffle", "dodgy", "sorted", "sarnie", "brekkie", "on the lash", "having a laugh", "wind-up merchant", "cheeky monkey"],
  },
  {
    category: "humour",
    terms: ["deadpan british", "carry on", "you what", "oi mate", "having a giraffe", "pulling my leg", "stonking", "brilliant british farce", "british sarcasm", "dry british humour", "dry humour", "nicked my pint"],
  },
  {
    category: "shared_reference",
    terms: ["partygate", "barnard castle", "eat out to help out", "bake off", "great british bake off", "eurovision", "glastonbury", "coronation street", "doctor who", "mr bean", "blackadder", "fawlty towers", "only fools and horses", "i'm a celebrity"],
  },
];

export interface UkSlangMatch {
  term: string;
  category: "slang" | "humour" | "shared_reference";
  field: "headline" | "excerpt";
  start: number;
  end: number;
}

export interface UkSlangDetection {
  version: string;
  hasUkSlang: boolean;
  matches: UkSlangMatch[];
  categories: string[];
}

function findTermSpans(text: string, term: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const hay = text.toLowerCase();
  const needle = term.toLowerCase();
  let from = 0;
  while (from <= hay.length - needle.length) {
    const idx = hay.indexOf(needle, from);
    if (idx < 0) break;
    const before = idx === 0 ? "" : hay[idx - 1];
    const after = idx + needle.length >= hay.length ? "" : hay[idx + needle.length];
    const boundary = (ch: string) => !/[a-z0-9]/.test(ch);
    if (boundary(before) && boundary(after)) {
      out.push({ start: idx, end: idx + needle.length });
      from = idx + needle.length;
    } else {
      from = idx + 1;
    }
  }
  return out;
}

/** Detect UK-specific slang, humour and shared reference points in headline/excerpt with spans (PRJ-5793). */
export function detectUkSlang(title: string, excerpt?: string | null): UkSlangDetection {
  const matches: UkSlangMatch[] = [];
  for (const group of UK_SLANG_LEXICON) {
    for (const term of group.terms) {
      for (const span of findTermSpans(title ?? "", term)) matches.push({ term, category: group.category, field: "headline", ...span });
      if (excerpt) for (const span of findTermSpans(excerpt, term)) matches.push({ term, category: group.category, field: "excerpt", ...span });
    }
  }
  // Avoid duplicate matches for overlapping phrases (keep longer phrase only).
  const filtered = matches.filter((m) => !matches.some((o) => o !== m && o.field === m.field && o.start <= m.start && o.end >= m.end && o.end - o.start > m.end - m.start));
  filtered.sort((a, b) => (a.field === b.field ? a.start - b.start || a.end - b.end : a.field === "headline" ? -1 : 1));
  return {
    version: UK_RELEVANCE_VERSION,
    hasUkSlang: filtered.length > 0,
    matches: filtered,
    categories: [...new Set(filtered.map((m) => m.category))].sort(),
  };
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
    group: "uk_slang_humour",
    axis: "culture",
    weight: 4,
    terms: [...new Set(UK_SLANG_LEXICON.flatMap((g) => g.terms))],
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
  // Expanded per-nation / slang audit (PRJ-5793, PRJ-5797).
  const byNation = { scotland: 0, wales: 0, northernIreland: 0, london: 0, englandOnly: 0, ukWide: 0 };
  let slangItems = 0;
  let slangMatches = 0;
  for (const it of items) {
    const r = computeUkRelevance(it.title, it.excerpt);
    const cov = new Set(r.coverage);
    if (cov.has("scotland")) byNation.scotland++;
    if (cov.has("wales")) byNation.wales++;
    if (cov.has("northern_ireland")) byNation.northernIreland++;
    if (cov.has("london")) byNation.london++;
    if (cov.has("uk_wide")) byNation.ukWide++;
    if (cov.has("england") && !cov.has("scotland") && !cov.has("wales") && !cov.has("northern_ireland")) byNation.englandOnly++;
    const slang = detectUkSlang(it.title, it.excerpt);
    if (slang.hasUkSlang) slangItems++;
    slangMatches += slang.matches.length;
  }
  const londonBias = {
    tolerance,
    londonOnlyShare,
    avgLondonOnly,
    avgDevolvedOnly,
    symmetryOk,
    withinTolerance: londonOnlyShare <= tolerance && symmetryOk && avgLondonOnly <= avgDevolvedOnly + 0.001,
  };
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
    withinTolerance: londonBias.withinTolerance,
    londonBias,
    byNation,
    slang: { itemsWithSlang: slangItems, matches: slangMatches, share: evidenced ? Math.round((slangItems / evidenced) * 100) / 100 : 0 },
  };
}
