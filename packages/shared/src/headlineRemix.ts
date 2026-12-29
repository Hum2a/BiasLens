/** Headline-remix inputs: original vs generated neutral/opposite-lean rewrites with traceable loaded words (PRJ-5882). */
import { ESTABLISHMENT_CUES, LEFT_CUES, LOADED_TERMS, RIGHT_CUES, type Cue } from "./rubrics";

export const HEADLINE_REMIX_VERSION = "headline-remix-v1";
export const HEADLINE_REMIX_GENERATED_LABEL = "generated_headline_remix";

export type LoadedWordCategory = "loaded" | "left_cue" | "right_cue" | "establishment_cue";

export interface LoadedWordCallout {
  term: string;
  category: LoadedWordCategory;
  weight: number;
  /** Exact span in the original headline (0-based JS string offsets, half-open). */
  trace: { field: "headline"; start: number; end: number; matchedText: string; context: string };
  neutralReplacement: string | null;
  oppositeReplacement: string | null;
}

export interface GeneratedRewrite {
  /** Always true: every rewrite is a generated draft, never a quote. */
  generated: true;
  /** Explicit machine-readable label. */
  label: "generated";
  /** Visible label included at the start of the draft text. */
  labelText: string;
  text: string;
  notes: string[];
}

export interface HeadlineRemix {
  version: string;
  generated: true;
  label: typeof HEADLINE_REMIX_GENERATED_LABEL;
  labelText: string;
  original: { sourceName: string; headline: string; url: string | null };
  neutralRewrite: GeneratedRewrite;
  oppositeLeanRewrite: GeneratedRewrite & { direction: "left" | "right" };
  loadedWords: LoadedWordCallout[];
  disclaimer: string;
  captionSafety: string;
  provenance: { version: string; method: "deterministic_lexicon_templates"; computedAt: string };
}

export interface HeadlineRemixInput {
  headline: string;
  sourceName: string;
  url?: string | null;
  /** Cluster/outlet lean estimate (-100 left .. +100 right) used to choose the opposite-lean direction. */
  biasScore?: number;
  now?: Date;
}

const NEUTRAL_REPLACEMENTS: Record<string, string> = {
  slams: "criticises",
  blasts: "criticises",
  destroys: "defeats",
  humiliates: "beats",
  clown: "critic",
  idiot: "critic",
  moron: "critic",
  disgrace: "criticism",
  shameful: "criticised",
  outrageous: "controversial",
  regime: "government",
  propaganda: "claims",
  radical: "far-reaching",
  "far-left": "left-wing",
  "far-right": "right-wing",
  woke: "socially progressive",
  scaremongering: "warning",
  bombshell: "report",
  explosive: "significant",
  pathetic: "weak",
  disgusting: "unpleasant",
  traitor: "critic",
  evil: "harmful",
  "tax the rich": "higher taxes on high incomes",
  "wealth tax": "tax on high wealth",
  "corporate greed": "corporate profit concerns",
  "workers' rights": "worker protections",
  "union rights": "union protections",
  "public services": "public sector services",
  "climate crisis": "climate change",
  "climate emergency": "climate change",
  "racial justice": "racial equality",
  "social justice": "social equality",
  "universal healthcare": "public healthcare",
  "living wage": "minimum income",
  renters: "tenants",
  "benefits cut": "welfare changes",
  "slash benefits": "welfare changes",
  austerity: "spending restraint",
  "anti-immigrant": "restrictionist immigration",
  progressive: "reformist",
  "green new deal": "green investment plan",
  "student loan forgiveness": "student debt relief",
  "reproductive rights": "reproductive healthcare",
  "gun control": "firearm regulation",
  "minimum wage": "wage floor",
  profiteering: "excess profit concerns",
  hardship: "financial difficulty",
  poorest: "lowest-income",
  vulnerable: "at-risk",
  hardline: "strict",
  "tax breaks for the rich": "tax reductions for high earners",
  "tax relief": "tax changes",
  "tax cuts": "tax reductions",
  "tax burden": "tax level",
  "small business": "small firms",
  "free market": "market competition",
  deregulation: "regulatory changes",
  "second amendment": "firearm rights",
  "border security": "border controls",
  "illegal migrant": "undocumented migrant",
  "illegal alien": "undocumented migrant",
  "migrant crime": "crime involving migrants",
  "law and order": "policing",
  "tough on crime": "crime policy",
  "family values": "family policy",
  "traditional values": "traditional policy",
  "religious freedom": "religious liberty",
  "school choice": "school selection",
  "parental rights": "parental involvement",
  "big government": "government spending",
  "cancel culture": "online criticism",
  "mainstream media": "established media",
  "liberal elite": "political establishment",
  "deep state": "institutional opponents",
  taxpayer: "taxpayer",
  "hardworking families": "working families",
  "crimes wave": "crime increase",
  "crime wave": "crime increase",
  "red tape": "regulation",
  "energy independence": "domestic energy",
  "national sovereignty": "national autonomy",
  commonsense: "practical",
  "radical left": "left-wing",
  "left-wing activists": "left-wing campaigners",
  "illegal immigration": "undocumented migration",
  elites: "established groups",
};

const OPPOSITE_REPLACEMENTS: Record<string, string> = {
  "tax the rich": "tax relief",
  "wealth tax": "tax burden",
  "corporate greed": "free market",
  "workers' rights": "small business",
  "union rights": "employer flexibility",
  "public services": "big government",
  "climate crisis": "energy independence",
  "climate emergency": "energy independence",
  "racial justice": "law and order",
  "social justice": "common sense",
  "universal healthcare": "choice in public services",
  "living wage": "small business",
  renters: "homeowners",
  "benefits cut": "welfare reform",
  "slash benefits": "welfare reform",
  austerity: "fiscal responsibility",
  "far-right": "far-left",
  "anti-immigrant": "open borders",
  progressive: "conservative",
  "green new deal": "energy independence",
  "student loan forgiveness": "taxpayer",
  "reproductive rights": "parental rights",
  "gun control": "second amendment",
  "minimum wage": "free market",
  profiteering: "enterprise",
  hardship: "opportunity",
  poorest: "hardworking families",
  vulnerable: "law-abiding",
  hardline: "principled",
  "tax breaks for the rich": "tax cuts",
  "tax relief": "tax the rich",
  "tax cuts": "tax the rich",
  "tax burden": "wealth tax",
  "small business": "workers' rights",
  "free market": "corporate greed",
  deregulation: "public services",
  "second amendment": "gun control",
  "border security": "migrant rights",
  "illegal migrant": "refugees welcome",
  "illegal alien": "migrant rights",
  "migrant crime": "social justice",
  "law and order": "social justice",
  "tough on crime": "reproductive rights",
  "family values": "progressive",
  "traditional values": "progressive",
  "religious freedom": "racial justice",
  "school choice": "public services",
  "parental rights": "reproductive rights",
  "big government": "public services",
  "cancel culture": "social justice",
  "mainstream media": "independent media",
  "liberal elite": "workers' rights",
  "deep state": "public services",
  taxpayer: "corporate greed",
  "hardworking families": "living wage",
  "crimes wave": "social justice",
  "crime wave": "social justice",
  "red tape": "public services",
  "energy independence": "climate action",
  "national sovereignty": "climate action",
  commonsense: "progressive",
  "radical left": "far-right",
  "left-wing activists": "law and order",
  "illegal immigration": "migrant rights",
  elites: "public services",
};

function escapeRegex(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cueMatches(headline: string, cues: Cue[], category: LoadedWordCategory): LoadedWordCallout[] {
  const hay = headline.toLowerCase();
  const out: LoadedWordCallout[] = [];
  for (const cue of cues) {
    const term = cue.term.toLowerCase();
    if (!term) continue;
    const rx = new RegExp(`(?:^|[^a-z0-9])(${escapeRegex(term)})(?=$|[^a-z0-9])`, "gi");
    let m: RegExpExecArray | null;
    while ((m = rx.exec(hay))) {
      const matched = m[1];
      const start = m.index + m[0].length - matched.length;
      const end = start + matched.length;
      const actual = headline.slice(start, end);
      if (!actual) continue;
      const key = actual.toLowerCase();
      const neutral = NEUTRAL_REPLACEMENTS[key] ?? null;
      const opposite = category === "loaded" ? null : (OPPOSITE_REPLACEMENTS[key] ?? null);
      const ctxStart = Math.max(0, start - 18);
      const ctxEnd = Math.min(headline.length, end + 18);
      out.push({
        term: actual,
        category,
        weight: cue.weight,
        trace: { field: "headline", start, end, matchedText: actual, context: headline.slice(ctxStart, ctxEnd) },
        neutralReplacement: neutral,
        oppositeReplacement: opposite,
      });
      if (rx.lastIndex === m.index) rx.lastIndex++;
    }
  }
  return out;
}

function applyReplacements(headline: string, callouts: LoadedWordCallout[], field: "neutralReplacement" | "oppositeReplacement"): { text: string; replaced: string[]; skipped: string[] } {
  const sorted = [...callouts].sort((a, b) => b.trace.start - a.trace.start);
  let text = headline;
  const replaced: string[] = [];
  const skipped: string[] = [];
  const seenStarts = new Set<number>();
  for (const c of sorted) {
    if (seenStarts.has(c.trace.start)) continue;
    seenStarts.add(c.trace.start);
    const replacement = c[field];
    if (!replacement || replacement.toLowerCase() === c.term.toLowerCase()) {
      skipped.push(c.term);
      continue;
    }
    text = text.slice(0, c.trace.start) + replacement + text.slice(c.trace.end);
    replaced.push(`${c.term} -> ${replacement}`);
  }
  return { text, replaced, skipped };
}

/** Build original vs generated neutral and opposite-lean headline rewrites plus traceable loaded-word callouts. */
export function buildHeadlineRemix(input: HeadlineRemixInput): HeadlineRemix {
  const headline = String(input.headline ?? "").trim();
  const now = input.now ?? new Date();
  const raw: LoadedWordCallout[] = [
    ...cueMatches(headline, LOADED_TERMS, "loaded"),
    ...cueMatches(headline, LEFT_CUES, "left_cue"),
    ...cueMatches(headline, RIGHT_CUES, "right_cue"),
    ...cueMatches(headline, ESTABLISHMENT_CUES, "establishment_cue"),
  ];
  // Keep one callout per strongest span; every callout still traces to the exact original text.
  const bySpan = new Map<string, LoadedWordCallout>();
  const priority: Record<LoadedWordCategory, number> = { loaded: 4, left_cue: 3, right_cue: 2, establishment_cue: 1 };
  for (const c of raw) {
    const key = `${c.trace.start}:${c.trace.end}`;
    const prev = bySpan.get(key);
    if (!prev || priority[c.category] > priority[prev.category] || (priority[c.category] === priority[prev.category] && c.weight > prev.weight)) bySpan.set(key, c);
  }
  const loadedWords = [...bySpan.values()].sort((a, b) => a.trace.start - b.trace.start || a.trace.end - b.trace.end);

  const neutral = applyReplacements(headline, loadedWords, "neutralReplacement");
  const neutralText = `Generated neutral rewrite: ${neutral.text}`;
  const leftHits = loadedWords.filter((c) => c.category === "left_cue").length;
  const rightHits = loadedWords.filter((c) => c.category === "right_cue").length;
  const bias = Number(input.biasScore ?? 0);
  const oppositeDirection: "left" | "right" = bias >= 15 ? "left" : bias <= -15 ? "right" : leftHits > rightHits ? "right" : "left";
  const opposite = applyReplacements(neutral.text, loadedWords, "oppositeReplacement");
  const oppositeText = `Generated ${oppositeDirection}-leaning rewrite: ${opposite.text}`;

  const neutralNotes = [
    "Generated draft, not the publisher's wording; verify facts before use.",
    neutral.replaced.length ? `Replaced loaded/cue terms: ${neutral.replaced.join("; ")}` : "No mapped loaded cue terms in the headline.",
    ...(neutral.skipped.length ? [`Unmapped or same-meaning terms kept for review: ${[...new Set(neutral.skipped)].slice(0, 6).join(", ")}`] : []),
  ];
  const oppositeNotes = [
    "Generated opposite-lean draft for framing contrast; not a factual claim or a quote.",
    opposite.replaced.length ? `Flipped framing terms: ${opposite.replaced.join("; ")}` : "No directional cue terms available to flip; headline wording retained as a draft.",
    ...(opposite.skipped.length ? [`Unchanged/neutral terms: ${[...new Set(opposite.skipped)].slice(0, 6).join(", ")}`] : []),
  ];

  return {
    version: HEADLINE_REMIX_VERSION,
    generated: true,
    label: HEADLINE_REMIX_GENERATED_LABEL,
    labelText: "Generated framing drafts - not quotes and not claims of fact.",
    original: { sourceName: input.sourceName, headline, url: input.url ?? null },
    neutralRewrite: {
      generated: true,
      label: "generated",
      labelText: "Generated neutral rewrite (not a quote)",
      text: neutralText,
      notes: neutralNotes,
    },
    oppositeLeanRewrite: {
      generated: true,
      label: "generated",
      labelText: `Generated ${oppositeDirection}-leaning rewrite (not a quote)`,
      direction: oppositeDirection,
      text: oppositeText,
      notes: oppositeNotes,
    },
    loadedWords,
    disclaimer:
      "All rewrites are clearly labelled generated framing drafts for analysis/satire, never the publisher's words and never factual assertions. Loaded-word callouts trace to the exact original headline span.",
    captionSafety: "Keep personal names out of automated captions; use the original headline with attribution for factual references.",
    provenance: { version: HEADLINE_REMIX_VERSION, method: "deterministic_lexicon_templates", computedAt: now.toISOString() },
  };
}
