/** Meme format catalogue: map story types to meme formats with fit scores (PRJ-5881). */
export const FORMAT_CATALOGUE_VERSION = "meme-format-catalogue-v1";

export interface MemeFormatDef {
  id: string;
  name: string;
  description: string;
  aliases: string[];
  storyTypes: ("comparison" | "reaction" | "chart" | "headline_remix" | "lore" | "timeline" | "list" | "explainer")[];
  /** All formats are renderable with original/BiasLens-owned assets or user-owned assets only; no copyrighted stills. */
  assetPolicy: "original_layout_only" | "cc0_assets_only" | "user_owned_assets_only";
  templateId: string;
  bestFor: string;
}

export const MEME_FORMATS: MemeFormatDef[] = [
  { id: "headline-remix", name: "Headline remix", description: "Pair the original headline with a wry reaction line or visual contrast.", aliases: ["headline_remix", "remix"], storyTypes: ["headline_remix", "comparison", "reaction"], assetPolicy: "original_layout_only", templateId: "headline-remix", bestFor: "Any headline; strongest when wording or framing is the joke." },
  { id: "two-panel-pov", name: "Two-panel POV", description: "Contrast two perspectives or outlets side by side.", aliases: ["two-panel", "two_panel", "pov", "two-panel-pov"], storyTypes: ["comparison", "reaction"], assetPolicy: "original_layout_only", templateId: "two-panel-pov", bestFor: "Clusters with multiple outlets or framing spread." },
  { id: "reaction-caption", name: "Reaction caption", description: "One-line reaction caption over a neutral card.", aliases: ["reaction", "reaction_caption", "caption"], storyTypes: ["reaction", "headline_remix"], assetPolicy: "original_layout_only", templateId: "reaction-caption", bestFor: "Quirky, emotional or absurd stories with a clear punchline." },
  { id: "before-after", name: "Before / after", description: "Show a change over time or a promise vs reality.", aliases: ["before_after", "beforeafter", "then-vs-now"], storyTypes: ["timeline", "comparison"], assetPolicy: "original_layout_only", templateId: "before-after", bestFor: "U-turns, policy changes, launches, resignations and timelines." },
  { id: "lore-card", name: "Lore card", description: "Deep-cut context card for fans of a franchise or long-running story.", aliases: ["lore_card", "lore"], storyTypes: ["lore", "explainer"], assetPolicy: "cc0_assets_only", templateId: "lore-card", bestFor: "Fandom deep cuts, canon debates and backstory." },
  { id: "tier-list", name: "Tier list", description: "Rank items, outlets or reactions into tiers.", aliases: ["tier_list", "tierlist", "ranking"], storyTypes: ["list", "comparison"], assetPolicy: "original_layout_only", templateId: "tier-list", bestFor: "Lists, rankings, best/worst round-ups and multi-item stories." },
  { id: "chart", name: "Framing chart", description: "Show bias spread or numbers as a clean chart card.", aliases: ["chart_card", "graph", "framing-chart"], storyTypes: ["chart", "explainer", "comparison"], assetPolicy: "original_layout_only", templateId: "chart", bestFor: "Stories with numbers, polling or high framing spread across outlets." },
  { id: "long-description", name: "Long-description card", description: "Explainer-style card with the facts and why it matters.", aliases: ["long_description", "explainer", "longform"], storyTypes: ["explainer", "timeline", "chart"], assetPolicy: "original_layout_only", templateId: "long-description", bestFor: "Complex policy, economic or multi-source stories needing context." },
];

export function normalizeFormatKey(raw: string): string {
  return String(raw ?? "").trim().toLowerCase().replace(/\s+/g, "-");
}

/** Resolve a format id or alias to its canonical catalogue id; returns null for unknown formats. */
export function resolveFormatId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const key = normalizeFormatKey(raw);
  for (const f of MEME_FORMATS) {
    if (f.id === key || f.aliases.includes(key) || normalizeFormatKey(f.name) === key) return f.id;
  }
  return null;
}

export function formatDef(raw: string | null | undefined): MemeFormatDef | null {
  const id = resolveFormatId(raw);
  return id ? MEME_FORMATS.find((f) => f.id === id) ?? null : null;
}

export function isKnownFormat(raw: string | null | undefined): boolean {
  return resolveFormatId(raw) !== null;
}

export interface FormatFitInput {
  title: string;
  excerpt?: string | null;
  topics?: string[];
  biasSpread?: number;
  memberCount?: number;
  riskScore?: number;
  fandomTop?: string | null;
  fandomDepth?: "deep_cut" | "surface" | "none";
}

export interface FormatFitScore {
  formatId: string;
  name: string;
  score: number;
  reasons: string[];
  assetPolicy: MemeFormatDef["assetPolicy"];
}

const CN = /\b(before|after|then|now|new|resign|resigns|resigned|launch|launches|launched|approved|approves|bans?|banned|u-?turn|reverses?|scrapped|delayed)\b/i;
const REACTION = /\b(shock|shocking|fury|furious|outrage|ridiculous|chaos|meltdown|slams?|blasts?|cheers?|brutal|hilarious|unbelievable|awkward|weird|strange|cat|dog|mayor)\b/i;
const LORE = /\b(lore|canon|timeline|retcon|sequel|prequel|finale|franchise|fandom|anime|manga|marvel|star wars|universe|origin story|backstory)\b/i;
const LIST = /\b(top|best|worst|ranking|ranked|tier|list|every|five|ten|\d+ things|round-?up)\b/i;
const EXPLAINER = /\b(explained|explainer|how|why|what|guide|budget|policy|bill|act|reform|inflation|rates|economy|election)\b/i;
const HAS_NUMBER = /\b\d[\d,.]*(%|bn|billion|million|m|k)?\b|\b(one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
const CONTESTED_TOPICS = new Set(["politics", "business", "world", "health", "science", "climate", "tech", "technology"]);

/** Score how well each catalogue format fits a story using deterministic, explainable signals (PRJ-5881). */
export function scoreFormatFit(input: FormatFitInput, opts: { catalogue?: MemeFormatDef[] } = {}): FormatFitScore[] {
  const catalogue = opts.catalogue ?? MEME_FORMATS;
  const hay = `${input.title ?? ""} ${input.excerpt ?? ""}`;
  const topics = (input.topics ?? []).map((t) => t.toLowerCase());
  const spread = Math.max(0, Number(input.biasSpread ?? 0));
  const members = Math.max(1, Number(input.memberCount ?? 1));
  const risk = Number(input.riskScore ?? 0);
  const hasNumber = HAS_NUMBER.test(hay);
  const comparison = spread >= 15 || members >= 2;
  const timeline = CN.test(hay);
  const reaction = REACTION.test(hay);
  const lore = LORE.test(hay) || input.fandomDepth === "deep_cut";
  const list = LIST.test(hay);
  const explainer = EXPLAINER.test(hay) || topics.some((t) => CONTESTED_TOPICS.has(t));
  const out: FormatFitScore[] = [];
  for (const f of catalogue) {
    let score = 25;
    const reasons: string[] = [];
    const add = (pts: number, why: string) => {
      score += pts;
      reasons.push(why);
    };
    const typeHit = (t: MemeFormatDef["storyTypes"][number]) => f.storyTypes.includes(t);
    if (f.id === "headline-remix") {
      add(30, "works for any headline");
      if (comparison) add(15, `framing spread/multi-source (${spread} spread, ${members} source${members === 1 ? "" : "s"})`);
      if (reaction) add(10, "reaction wording in headline");
      if (f.storyTypes.includes("headline_remix")) add(5, "core catalogue default");
    } else if (f.id === "two-panel-pov") {
      if (comparison) add(35, `contrast available (${members} source(s), spread ${spread})`);
      if (typeHit("comparison")) add(10, "comparison story type");
      if (reaction) add(8, "reaction framing");
      if (!comparison) add(-10, "single-source low-spread story weakens two-panel contrast");
    } else if (f.id === "reaction-caption") {
      if (reaction) add(35, "reaction/absurd wording");
      if (typeHit("reaction")) add(10, "reaction story type");
      if (risk >= 60) add(-15, "high-risk story needs caution before reaction format");
    } else if (f.id === "before-after") {
      if (timeline) add(35, "change/timeline cue");
      if (typeHit("timeline")) add(10, "timeline story type");
      if (comparison) add(10, "outlet contrast supports before/after");
    } else if (f.id === "lore-card") {
      if (lore) add(35, "lore/canon/fandom cue");
      if (input.fandomDepth === "deep_cut") add(15, "deep-cut fandom reference");
      else if (input.fandomDepth === "surface") add(5, "surface fandom mention");
      if (input.fandomTop) add(10, `fandom: ${input.fandomTop}`);
      if (!lore && !input.fandomTop) add(-12, "no lore/fandom hook");
    } else if (f.id === "tier-list") {
      if (list) add(35, "ranking/list phrasing");
      if (members >= 3) add(10, "multiple outlets/items to rank");
      if (typeHit("list")) add(10, "list story type");
    } else if (f.id === "chart") {
      if (hasNumber) add(25, "number/quantity in story");
      if (spread >= 20) add(30, `high framing spread (${spread})`);
      if (members >= 2) add(15, `${members} sources to chart`);
      if (explainer) add(8, "explainer/data-friendly topic");
      if (!hasNumber && spread < 10) add(-12, "no numbers or meaningful spread");
    } else if (f.id === "long-description") {
      if (explainer) add(25, "explainer/policy topic cue");
      if (members >= 3) add(20, "multi-source context to summarise");
      if (hasNumber) add(8, "numbers to explain");
      if (typeHit("explainer")) add(8, "explainer story type");
    }
    if (f.id === "two-panel-pov" || f.id === "reaction-caption") {
      if ((topics.includes("sport") || topics.includes("sport")) && !reaction) add(-5, "sport story has weaker reaction hook");
    }
    const clamped = Math.max(0, Math.min(100, Math.round(score)));
    out.push({ formatId: f.id, name: f.name, score: clamped, reasons: reasons.length ? reasons : ["baseline catalogue fit"], assetPolicy: f.assetPolicy });
  }
  return out.sort((a, b) => b.score - a.score || a.formatId.localeCompare(b.formatId));
}

/** Ranked format suggestions for a story, restricted to catalogue formats whose template is publishable. */
export function suggestFormatsForStory(input: FormatFitInput, opts: { limit?: number; filterIds?: (id: string) => boolean } = {}): FormatFitScore[] {
  const limit = Math.max(1, Math.min(5, opts.limit ?? 4));
  return scoreFormatFit(input)
    .filter((s) => (opts.filterIds ? opts.filterIds(s.formatId) : true))
    .slice(0, limit);
}
