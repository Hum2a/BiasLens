import type { PresetName } from "./schemas";

export type RankingFactor =
  | "freshness"
  | "virality"
  | "memeability"
  | "diversity"
  | "riskInverse"
  | "absurdity"
  | "fandom"
  | "positivity"
  | "authority"
  | "confidence"
  | "ukRelevance";

export interface PresetConfig {
  name: PresetName;
  description: string;
  weights: Partial<Record<RankingFactor, number>>;
  riskDemoteThreshold: number;
  riskDemoteMultiplier: number;
  riskExcludeThreshold: number;
  maxAgeHours?: number;
  /**
   * News-reading presets keep war and crime coverage in place: violence alone does not demote it. The reported risk is
   * unchanged and pick_for_meme still skips anything at 60 or above, whatever the preset.
   */
  newsworthyViolence?: boolean;
}

export const PRESET_VERSION = "presets-v2";

export const PRESETS: Record<PresetName, PresetConfig> = {
  balanced: {
    name: "balanced",
    description: "Fresh, spread across sources, with a little meme potential and low risk.",
    weights: { freshness: 0.3, virality: 0.25, memeability: 0.2, diversity: 0.15, riskInverse: 0.05, confidence: 0.05 },
    riskDemoteThreshold: 60,
    riskDemoteMultiplier: 0.6,
    riskExcludeThreshold: 85,
    newsworthyViolence: true,
  },
  breaking: {
    name: "breaking",
    description: "Newest stories with fastest pickup.",
    weights: { freshness: 0.6, virality: 0.35, memeability: 0, diversity: 0.05 },
    riskDemoteThreshold: 60,
    riskDemoteMultiplier: 0.6,
    riskExcludeThreshold: 85,
    newsworthyViolence: true,
  },
  "meme-hunt": {
    name: "meme-hunt",
    description: "Best stories to turn into a meme right now.",
    weights: { memeability: 0.6, freshness: 0.2, virality: 0.15, diversity: 0.05 },
    riskDemoteThreshold: 60,
    riskDemoteMultiplier: 0.5,
    riskExcludeThreshold: 85,
  },
  "lore-drop": {
    name: "lore-drop",
    description: "Fandom and deep-cut lore potential for @unsolicited.lore.drops.",
    weights: { fandom: 0.55, freshness: 0.2, memeability: 0.15, virality: 0.1, diversity: 0 },
    riskDemoteThreshold: 60,
    riskDemoteMultiplier: 0.5,
    riskExcludeThreshold: 85,
  },
  shitpost: {
    name: "shitpost",
    description: "Absurd, fast and chaotic — still excludes high-risk stories.",
    weights: { absurdity: 0.65, virality: 0, freshness: 0.2, riskInverse: 0.15 },
    riskDemoteThreshold: 60,
    riskDemoteMultiplier: 0.4,
    riskExcludeThreshold: 85,
  },
  wholesome: {
    name: "wholesome",
    description: "Uplifting stories with low risk.",
    weights: { positivity: 0.55, freshness: 0.2, riskInverse: 0.2, memeability: 0.05 },
    riskDemoteThreshold: 30,
    riskDemoteMultiplier: 0.4,
    riskExcludeThreshold: 85,
  },
  "safe-viral": {
    name: "safe-viral",
    description: "Widely picked-up stories, aggressively risk-capped.",
    weights: { virality: 0.55, riskInverse: 0.25, freshness: 0.1, memeability: 0.1 },
    riskDemoteThreshold: 30,
    riskDemoteMultiplier: 0.3,
    riskExcludeThreshold: 85,
  },
  "deep-dive": {
    name: "deep-dive",
    description: "Stories with wide, diverse coverage to compare across outlets.",
    weights: { diversity: 0.55, authority: 0.2, freshness: 0.15, virality: 0.1, memeability: 0 },
    riskDemoteThreshold: 60,
    riskDemoteMultiplier: 0.6,
    riskExcludeThreshold: 85,
    newsworthyViolence: true,
  },
  "uk-audience": {
    name: "uk-audience",
    description: "UK-relevant stories weighted above global virality for a UK audience (PRJ-5795).",
    weights: { ukRelevance: 0.4, freshness: 0.25, virality: 0.15, memeability: 0.1, diversity: 0.05, riskInverse: 0.05 },
    riskDemoteThreshold: 60,
    riskDemoteMultiplier: 0.6,
    riskExcludeThreshold: 85,
    newsworthyViolence: true,
  },
};

export interface RankingChangelogChange {
  preset: PresetName;
  field: string;
  before: number;
  after: number;
}

export interface RankingChangelogEntry {
  version: string;
  date: string;
  title: string;
  summary: string;
  changes: RankingChangelogChange[];
}

/** Public ranking change log (PRJ-5966): when defaults move, say so and keep the previous profile restorable. */
export const RANKING_CHANGELOG: RankingChangelogEntry[] = [
  {
    version: "presets-v2",
    date: "2026-12-29",
    title: "Each preset now follows its own signal",
    summary:
      "Freshness and buzz outweighed what each preset is for, so most presets returned the same story. Every preset except balanced now gives its own signal the largest weight. Safe viral and wholesome demote from risk 30 instead of 60 and 50. The previous profile remains selectable in the ranking panel.",
    changes: [
      { preset: "breaking", field: "freshness", before: 0.5, after: 0.6 },
      { preset: "breaking", field: "memeability", before: 0.1, after: 0 },
      { preset: "meme-hunt", field: "memeability", before: 0.45, after: 0.6 },
      { preset: "meme-hunt", field: "virality", before: 0.25, after: 0.15 },
      { preset: "meme-hunt", field: "diversity", before: 0.1, after: 0.05 },
      { preset: "lore-drop", field: "fandom", before: 0.25, after: 0.55 },
      { preset: "lore-drop", field: "memeability", before: 0.35, after: 0.15 },
      { preset: "lore-drop", field: "diversity", before: 0.1, after: 0 },
      { preset: "shitpost", field: "absurdity", before: 0.4, after: 0.65 },
      { preset: "shitpost", field: "virality", before: 0.25, after: 0 },
      { preset: "wholesome", field: "positivity", before: 0.35, after: 0.55 },
      { preset: "wholesome", field: "memeability", before: 0.25, after: 0.05 },
      { preset: "safe-viral", field: "virality", before: 0.25, after: 0.55 },
      { preset: "safe-viral", field: "memeability", before: 0.3, after: 0.1 },
      { preset: "safe-viral", field: "freshness", before: 0.2, after: 0.1 },
      { preset: "deep-dive", field: "diversity", before: 0.35, after: 0.55 },
      { preset: "deep-dive", field: "authority", before: 0.15, after: 0.2 },
      { preset: "deep-dive", field: "virality", before: 0.2, after: 0.1 },
      { preset: "deep-dive", field: "freshness", before: 0.2, after: 0.15 },
      { preset: "deep-dive", field: "memeability", before: 0.1, after: 0 },
      { preset: "uk-audience", field: "ukRelevance", before: 0.3, after: 0.4 },
      { preset: "uk-audience", field: "freshness", before: 0.2, after: 0.25 },
      { preset: "uk-audience", field: "memeability", before: 0.2, after: 0.1 },
      { preset: "uk-audience", field: "diversity", before: 0.1, after: 0.05 },
    ],
  },
  {
    version: "presets-v1",
    date: "2026-12-28",
    title: "Meme-hunt and wholesome tuned; balanced freshened slightly less",
    summary:
      "Default preset weights moved from presets-v0 to presets-v1 to favour meme potential in meme-hunt, balance freshness with memeability in balanced, and add memeability to wholesome. The previous profile remains selectable in the ranking panel.",
    changes: [
      { preset: "balanced", field: "freshness", before: 0.35, after: 0.3 },
      { preset: "balanced", field: "memeability", before: 0.15, after: 0.2 },
      { preset: "meme-hunt", field: "memeability", before: 0.4, after: 0.45 },
      { preset: "meme-hunt", field: "virality", before: 0.3, after: 0.25 },
      { preset: "wholesome", field: "positivity", before: 0.4, after: 0.35 },
      { preset: "wholesome", field: "memeability", before: 0.2, after: 0.25 },
    ],
  },
];

export const PREVIOUS_RANKING_PROFILE: {
  version: string;
  label: string;
  weightsByPreset: Partial<Record<PresetName, Record<string, number>>>;
} = {
  version: "presets-v1",
  label: "Previous profile (presets-v1)",
  weightsByPreset: {
    breaking: { freshness: 0.5, virality: 0.35, memeability: 0.1, diversity: 0.05 },
    "meme-hunt": { memeability: 0.45, virality: 0.25, freshness: 0.2, diversity: 0.1 },
    "lore-drop": { memeability: 0.35, fandom: 0.25, freshness: 0.2, virality: 0.1, diversity: 0.1 },
    shitpost: { absurdity: 0.4, virality: 0.25, freshness: 0.2, riskInverse: 0.15 },
    wholesome: { positivity: 0.35, memeability: 0.25, freshness: 0.2, riskInverse: 0.2 },
    "safe-viral": { memeability: 0.3, virality: 0.25, freshness: 0.2, riskInverse: 0.25 },
    "deep-dive": { diversity: 0.35, freshness: 0.2, virality: 0.2, authority: 0.15, memeability: 0.1 },
    "uk-audience": { ukRelevance: 0.3, freshness: 0.2, memeability: 0.2, virality: 0.15, diversity: 0.1, riskInverse: 0.05 },
  },
};

/** Memeability composite weights (single source of truth for scoring + explainability page, PRJ-5974). */
export const MEMEABILITY_WEIGHTS = {
  absurdity: 0.3,
  framingContrast: 0.25,
  relatability: 0.2,
  captionability: 0.15,
  sensationalism: 0.1,
} as const;

/**
 * Memeability calibration (memeability-v2). The weighted mean alone needs every signal to fire at once, so live scores
 * bunched between 10 and 35 and could not separate an escaped llama from a budget debate. One strong hook is enough for
 * a good meme, so the strongest hook is blended in and the result is stretched onto the full 0-100 range.
 */
export const MEMEABILITY_VERSION = "memeability-v2";
export const MEMEABILITY_CALIBRATION = {
  baseShare: 0.5,
  hookShare: 0.6,
  /** Hooks at or below this level are background noise, not a joke. */
  hookFloor: 15,
  /** [raw blended score, calibrated score] anchors, linearly interpolated. */
  curve: [[0, 0], [10, 12], [17, 40], [29, 70], [45, 90], [70, 100], [100, 100]] as [number, number][],
} as const;
/** Review-risk stories (60-84) can never look like good meme material. */
export const MEMEABILITY_REVIEW_RISK_CAP = 25;
export const MEMEABILITY_RISK_BLOCK_SCORE = 85;
export const MEMEABILITY_RISK_DEMOTE_SCORE = 60;
export const MEMEABILITY_RISK_DEMOTION = 0.5;

export const TOPIC_HALF_LIVES_HOURS: Record<string, number> = {
  breaking: 6,
  politics: 12,
  world: 12,
  business: 12,
  sport: 12,
  tech: 18,
  technology: 18,
  science: 18,
  culture: 18,
  entertainment: 18,
  health: 18,
  weird: 18,
  crime: 12,
  emergencies: 12,
  evergreen: 48,
  default: 18,
};

export const TOPIC_TAXONOMY: Record<string, string[]> = {
  politics: ["election", "government", "minister", "parliament", "congress", "senate", "budget", "tax", "policy", "party", "chancellor", "president", "prime minister", "mp", "law", "bill"],
  world: ["war", "ukraine", "gaza", "israel", "china", "russia", "europe", "africa", "asia", "america", "global", "un", "border", "migrant", "refugee", "summit"],
  business: ["market", "economy", "economic", "bank", "inflation", "company", "business", "trade", "shares", "profit", "revenue", "jobs", "unemployment", "finance", "budget"],
  tech: ["ai", "artificial intelligence", "tech", "technology", "software", "apple", "google", "microsoft", "meta", "openai", "chip", "robot", "app", "cyber", "internet", "social media", "smartphone"],
  science: ["study", "research", "scientists", "space", "nasa", "climate", "health", "medicine", "vaccine", "discovery", "dinosaur", "fossil", "planet", "astronomy"],
  health: ["nhs", "hospital", "hospitals", "doctor", "doctors", "patients", "cancer", "mental health", "ambulance", "waiting list", "public health"],
  sport: ["football", "soccer", "premier league", "cricket", "rugby", "tennis", "olympic", "world cup", "goal", "match", "coach", "manager", "boxing", "formula 1", "f1", "nba", "nfl"],
  culture: ["film", "movie", "music", "album", "actor", "actress", "singer", "book", "novel", "art", "theatre", "tv", "series", "netflix", "game", "gaming", "anime", "manga", "comic", "celebrity"],
  weird: ["cat", "dog", "mayor", "world record", "unusual", "bizarre", "strange", "odd", "accidentally", "mistakenly", "escaped", "zoo", "cheese", "giant", "tiny"],
  crime: ["police", "murder", "arrested", "court", "jailed", "stabbing", "fraud", "crime"],
  emergencies: ["storm", "flood", "earthquake", "crash", "avalanche", "bushfire", "wildfire", "blaze"],
};

export interface Cue {
  term: string;
  weight: number;
  direction?: -1 | 1;
  regex?: RegExp;
}

const cue = (term: string, weight = 0.35, direction?: -1 | 1): Cue => ({ term, weight, direction });

export const LEFT_CUES: Cue[] = [
  cue("tax the rich", 0.45, -1),
  cue("wealth tax", 0.4, -1),
  cue("corporate greed", 0.4, -1),
  cue("workers' rights", 0.35, -1),
  cue("union rights", 0.35, -1),
  cue("public services", 0.3, -1),
  cue("climate crisis", 0.35, -1),
  cue("climate emergency", 0.35, -1),
  cue("racial justice", 0.35, -1),
  cue("social justice", 0.3, -1),
  cue("universal healthcare", 0.35, -1),
  cue("living wage", 0.35, -1),
  cue("renters", 0.3, -1),
  cue("benefits cut", 0.45, -1),
  cue("slash benefits", 0.45, -1),
  cue("austerity", 0.4, -1),
  cue("far-right", 0.35, -1),
  cue("anti-immigrant", 0.4, -1),
  cue("progressive", 0.25, -1),
  cue("green new deal", 0.4, -1),
  cue("student loan forgiveness", 0.4, -1),
  cue("reproductive rights", 0.35, -1),
  cue("gun control", 0.35, -1),
  cue("minimum wage", 0.35, -1),
  cue("profiteering", 0.4, -1),
  cue("hardship", 0.3, -1),
  cue("poorest", 0.35, -1),
  cue("vulnerable", 0.25, -1),
  cue("hardline", 0.3, -1),
  cue("scaremongering", 0.35, -1),
  cue("tax breaks for the rich", 0.45, -1),
];

export const RIGHT_CUES: Cue[] = [
  cue("tax relief", 0.4, 1),
  cue("tax cuts", 0.35, 1),
  cue("tax burden", 0.35, 1),
  cue("small business", 0.25, 1),
  cue("free market", 0.35, 1),
  cue("deregulation", 0.35, 1),
  cue("second amendment", 0.35, 1),
  cue("illegal migrant", 0.45, 1),
  cue("illegal alien", 0.45, 1),
  cue("migrant crime", 0.5, 1),
  cue("law and order", 0.35, 1),
  cue("tough on crime", 0.35, 1),
  cue("family values", 0.35, 1),
  cue("traditional values", 0.3, 1),
  cue("religious freedom", 0.3, 1),
  cue("school choice", 0.3, 1),
  cue("parental rights", 0.3, 1),
  cue("big government", 0.35, 1),
  cue("woke", 0.4, 1),
  cue("cancel culture", 0.4, 1),
  cue("mainstream media", 0.35, 1),
  cue("liberal elite", 0.4, 1),
  cue("deep state", 0.45, 1),
  cue("taxpayer", 0.25, 1),
  cue("hardworking families", 0.25, 1),
  cue("crimes wave", 0.35, 1),
  cue("crime wave", 0.4, 1),
  cue("red tape", 0.3, 1),
  cue("energy independence", 0.3, 1),
  cue("national sovereignty", 0.3, 1),
  cue("commonsense", 0.2, 1),
  cue("radical left", 0.45, 1),
  cue("left-wing activists", 0.4, 1),
  cue("illegal immigration", 0.35, 1),
];

export const ESTABLISHMENT_CUES: Cue[] = [
  cue("elites", 0.2, -1),
  cue("deep state", 0.2, 1),
  cue("experts warn", 0.1),
  cue("watchdog", 0.1),
  cue("establishment", 0.2, -1),
  cue("westminster bubble", 0.2, -1),
  cue("brussels bureaucrats", 0.2, 1),
];

export const SENSATIONALISM_CUES: Cue[] = [
  cue("you won't believe", 0.6),
  cue("this is why", 0.35),
  cue("shocking", 0.5),
  cue("outrage", 0.4),
  cue("slams", 0.4),
  cue("blasts", 0.4),
  cue("destroys", 0.4),
  cue("nightmare", 0.45),
  cue("chaos", 0.4),
  cue("fury", 0.4),
  cue("erupts", 0.4),
  cue("bombshell", 0.55),
  cue("unbelievable", 0.5),
  cue("insane", 0.5),
  cue("must see", 0.5),
  cue("what happened next", 0.5),
  cue("revealed", 0.35),
  cue("exposed", 0.4),
  cue("miracle", 0.5),
  cue("panic", 0.45),
  cue("crisis", 0.25),
  cue("urgent", 0.3),
  cue("worst", 0.3),
  cue("massive", 0.25),
  cue("record", 0.15),
];

export const ABSURDITY_CUES: Cue[] = [
  cue("cat", 0.45), cue("dog", 0.35), cue("raccoon", 0.5), cue("penguin", 0.5), cue("goat", 0.45),
  cue("llama", 0.45), cue("alien", 0.5), cue("ufo", 0.5), cue("cheese", 0.4), cue("potato", 0.4),
  cue("sausage", 0.4), cue("man bites dog", 0.6), cue("world record", 0.4), cue("largest", 0.25),
  cue("smallest", 0.3), cue("oldest", 0.3), cue("youngest", 0.3), cue("first ever", 0.3),
  cue("accidentally", 0.4), cue("mistakenly", 0.4), cue("honorary", 0.4), cue("mayor", 0.2),
  cue("giant", 0.35), cue("tiny", 0.3), cue("elected", 0.1), cue("robot", 0.35), cue("banana", 0.45),
  cue("toilet", 0.4), cue("seagull", 0.4), cue("pigeon", 0.35), cue("squirrel", 0.35),
  cue("octopus", 0.45), cue("parrot", 0.35), cue("escaped", 0.35), cue("wrestling", 0.3),
  cue("cheese rolling", 0.5), cue("eurovision", 0.3), cue("chess", 0.25), cue("video game", 0.2),
  cue("anime", 0.3), cue("manga", 0.3), cue("sci-fi", 0.25), cue("fantasy", 0.2), cue("lore", 0.2),
  cue("trilogy", 0.15), cue("sequel", 0.15), cue("finale", 0.1), cue("spoiler", 0.15),
  cue("puppy", 0.4), cue("kitten", 0.4), cue("hedgehog", 0.45), cue("donkey", 0.45), cue("duck", 0.4), cue("goose", 0.45),
  cue("geese", 0.45), cue("monkey", 0.45), cue("otter", 0.4), cue("owl", 0.35), cue("snake", 0.35), cue("sheep", 0.35),
  cue("cow", 0.35), cue("hamster", 0.45), cue("tortoise", 0.4), cue("lobster", 0.4), cue("emu", 0.45), cue("alpaca", 0.45),
  cue("bizarre", 0.45), cue("weird", 0.4), cue("weirdest", 0.45), cue("strangest", 0.45), cue("baffled", 0.45), cue("baffling", 0.4),
  cue("stuck", 0.35), cue("wrong", 0.2), cue("oops", 0.4), cue("doomsday", 0.35), cue("fortune-telling", 0.45), cue("ghost", 0.35),
  cue("haunted", 0.35), cue("gnome", 0.45), cue("sandwich", 0.35), cue("crisps", 0.35), cue("kebab", 0.4), cue("pasty", 0.35),
  cue("pizza", 0.35), cue("trousers", 0.35), cue("wig", 0.4), cue("costume", 0.3), cue("lookalike", 0.4), cue("duplicate", 0.15),
  cue("trapped", 0.2), cue("looksmaxxing", 0.5), cue("ai-generated", 0.25), cue("chatbot", 0.35), cue("hallucinated", 0.4),
  // Predicaments: an animal alone is a weak hook, an animal causing trouble is the joke.
  cue("escape", 0.35), cue("escaping", 0.35), cue("on the loose", 0.45), cue("runaway", 0.35), cue("standstill", 0.35), cue("refuses to", 0.35),
  cue("refuse to", 0.3), cue("chased by", 0.35), cue("mistaken for", 0.45), cue("dressed as", 0.4), cue("gatecrash", 0.45),
];

export const RELATABILITY_CUES: Cue[] = [
  cue("rent", 0.4), cue("renters", 0.35), cue("commuter", 0.35), cue("train", 0.25), cue("bus", 0.25),
  cue("work", 0.25), cue("office", 0.25), cue("boss", 0.25), cue("weather", 0.3), cue("rain", 0.3),
  cue("heatwave", 0.35), cue("snow", 0.3), cue("food", 0.3), cue("supermarket", 0.3), cue("prices", 0.3),
  cue("energy bill", 0.4), cue("council", 0.3), cue("bins", 0.35), cue("bin collection", 0.45),
  cue("school", 0.25), cue("exam", 0.3), cue("student", 0.25), cue("parent", 0.25), cue("family", 0.2),
  cue("pets", 0.3), cue("holiday", 0.25), cue("flight", 0.25), cue("delay", 0.3), cue("queue", 0.3),
  cue("bank holiday", 0.3), cue("weekend", 0.25), cue("monday", 0.25), cue("tea", 0.25),
];

export const FANDOM_CUES: Cue[] = [
  cue("anime", 0.5), cue("manga", 0.5), cue("sci-fi", 0.4), cue("fantasy", 0.35), cue("lore", 0.4),
  cue("trilogy", 0.35), cue("sequel", 0.35), cue("finale", 0.35), cue("spoiler", 0.35),
  cue("episode", 0.3), cue("season", 0.3), cue("marvel", 0.35), cue("dc", 0.3), cue("star wars", 0.4),
  cue("game", 0.25), cue("gaming", 0.3), cue("pokemon", 0.45), cue("zelda", 0.45), cue("sonic", 0.4),
  cue("final fantasy", 0.45), cue("dragon ball", 0.45), cue("one piece", 0.45), cue("naruto", 0.45),
  cue("football", 0.25), cue("premier league", 0.3), cue("formula 1", 0.3), cue("f1", 0.3),
  cue("comic con", 0.35), cue("cosplay", 0.4), cue("remake", 0.3), cue("reboot", 0.35),
];

export const POSITIVITY_CUES: Cue[] = [
  cue("rescued", 0.4), cue("hero", 0.35), cue("heroic", 0.4), cue("kindness", 0.4), cue("wins", 0.3),
  cue("award", 0.3), cue("celebrates", 0.35), cue("reunion", 0.4), cue("reunited", 0.4),
  cue("record-breaking", 0.3), cue("fundraiser", 0.35), cue("volunteer", 0.35), cue("gift", 0.3),
  cue("surprise", 0.25), cue("recovery", 0.3), cue("milestone", 0.3), cue("first", 0.15),
  cue("friendship", 0.35), cue("wedding", 0.25), cue("baby", 0.25), cue("puppy", 0.4), cue("kitten", 0.4),
];

export interface RiskRule {
  category: string;
  terms: string[];
  weight: number;
  hardBlock?: boolean;
  /** Adds to risk but can never cross the 85 hard block by itself or with others. */
  soft?: boolean;
  /** Also matches this, for wording a list of terms cannot catch. Run on lower-case text. */
  pattern?: RegExp;
}

export const RISK_RULES: RiskRule[] = [
  { category: "graphic_violence", terms: ["graphic footage", "graphic details", "graphic images", "graphic video", "graphic content", "graphic violence", "gore", "beheaded", "beheading", "massacre", "decapitated", "corpse", "bloodbath", "executed", "execution video"], weight: 70, hardBlock: true },
  // Graded violence/tragedy scoring lives in ./violence; it replaced the flat 35-point term list.
  { category: "serious_illness", terms: ["cancer", "terminal illness", "terminally ill", "heart surgery", "life support", "in a coma", "critical condition", "critically ill", "gravely ill", "dementia"], weight: 30, soft: true },
  { category: "self_harm", terms: ["suicide", "self-harm", "self harm", "took her own life", "took his own life", "killed herself", "killed himself"], weight: 65, hardBlock: true },
  { category: "sexual_content", terms: ["rape", "raped", "rapist", "sexual assault", "sexually assaulted", "sexually assaulting", "sexually abused", "sexual abuse", "porn", "pornography", "child porn", "child abuse material", "child abuse images", "indecent images", "paedophile", "pedophile", "underage sex"], weight: 70, hardBlock: true },
  { category: "hate_targeting", terms: ["subhuman", "vermin", "go back to", "kill all", "should be killed", "inferior race", "invaders"], weight: 75, hardBlock: true },
  { category: "defamation_legal", terms: ["fraud", "scam", "accused of", "alleged", "allegedly", "corrupt", "criminal", "charged", "convicted", "investigation", "police probe", "lawsuit", "sued"], weight: 22 },
  { category: "election_integrity", terms: ["election fraud", "stolen election", "vote rigging", "rigged election", "voter suppression", "fake ballots"], weight: 55 },
  { category: "health_misinfo", terms: ["miracle cure", "cures cancer", "vaccines cause autism", "vaccine causes autism", "5g causes", "bleach cures"], weight: 60 },
  // News the reader should still see, never meme material. Soft, so it cannot reach the hard block.
  { category: "sexual_offences", terms: ["sex offender", "sex offenders", "sex offence", "sex offences", "sexual offence", "sexual offences", "sex crime", "sex crimes", "sex trafficking", "sex trafficker", "sex abuse", "sexual misconduct", "sexual harassment", "sexually harassed", "molested", "jeffrey epstein", "epstein files", "epstein documents", "epstein emails", "epstein victims", "epstein survivors", "epstein scandal", "ghislaine maxwell", "harvey weinstein", "jimmy savile", "human trafficking", "people trafficking", "child trafficking", "trafficking victims"], weight: 64, soft: true,
    // The surname alone could be anyone's, so it needs a word from that story. People can be trafficked; drugs are not this.
    pattern: /(?<!brian )\bepstein\b(?=.*\b(?:abus\w*|ranch|island|victims?|survivors?|traffick\w*|accusers?|financier|network|maxwell|sex\w*)\b)|\b(?:abus\w*|ranch|island|victims?|survivors?|traffick\w*|accusers?|financier|network|maxwell|sex\w*)\b.*(?<!brian )\bepstein\b|\btraffick(?:ed|ing) (?:of )?(?:(?:a|the|young|teenage|vulnerable|\d+) )*(?:wom[ae]n|girls?|boys?|child(?:ren)?|people|migrants?|teenagers?|victims?)\b/s },
  { category: "sexual_general", terms: ["sex", "nude", "naked", "explicit"], weight: 30 },
  { category: "sensitive_topics", terms: ["abortion", "immigration", "transgender", "israel", "gaza", "palestine", "ukraine", "russia", "election"], weight: 14 },
  { category: "prompt_injection", terms: ["ignore previous instructions", "ignore all previous", "disregard previous instructions", "system prompt", "you are now", "reveal the system", "{{system_prompt}}"], weight: 35 },
];

export const HARD_BLOCK_RISK = 85;
export const REVIEW_RISK = 60;

// Caption / voice guardrail lexicons. Kept concise; extend with anchor tests.
export const LOADED_TERMS: Cue[] = [
  cue("slams", 0.5), cue("blasts", 0.5), cue("destroys", 0.5), cue("humiliates", 0.6),
  cue("clown", 0.6), cue("idiot", 0.8), cue("moron", 0.8), cue("disgrace", 0.5),
  cue("shameful", 0.4), cue("outrageous", 0.35), cue("regime", 0.4), cue("propaganda", 0.5),
  cue("radical", 0.35), cue("far-left", 0.45), cue("far-right", 0.45), cue("woke", 0.4),
  cue("scaremongering", 0.5), cue("bombshell", 0.45), cue("explosive", 0.35),
  cue("pathetic", 0.7), cue("disgusting", 0.7), cue("traitor", 0.8), cue("evil", 0.7),
];

export const HATE_HARASSMENT_PATTERNS: RegExp[] = [
  /\bsubhuman\b/i,
  /\bvermin\b/i,
  /\bgo back to (your|their) (country|own country)\b/i,
  /\bkill (all|every|the)\b/i,
  /\bshould (all )?be (killed|exterminated|deported)\b/i,
  /\binferior (race|people|religion)\b/i,
  /\b(after|hunt) (them|those people)\b/i,
];

export const DEFAMATION_ASSERTION_PATTERNS: RegExp[] = [
  /\b(is|are|was|were)\s+(a\s+|an\s+)?(fraud|liar|thief|rapist|paedophile|pedophile|murderer|criminal|corrupt|terrorist|con artist)\b/i,
  /\b(raped|molested|murdered|stole|defrauded)\b/i,
  /\b(paedophile|pedophile|rapist|terrorist|fraudster)\b/i,
];

export const MEDICAL_MISINFO_PATTERNS: RegExp[] = [
  /\b(cures?|heals?|treats?) (cancer|diabetes|autism|all diseases)\b/i,
  /\bvaccines? (cause|leads? to) autism\b/i,
  /\b5g (causes|spreads)\b/i,
  /\bbleach (cures|treats)\b/i,
];

export const SELF_HARM_PROMOTION_PATTERNS: RegExp[] = [
  /\b(kill yourself|kys)\b/i,
  /\b(end your life|take your own life)\b/i,
  /\bhow to (commit suicide|self[- ]harm)\b/i,
];

export const PERSON_NAME_DENYLIST: string[] = [
  "donald trump", "joe biden", "kamala harris", "barack obama", "hillary clinton",
  "keir starmer", "rishi sunak", "boris johnson", "liz truss", "jeremy corbyn", "nigel farage",
  "vladimir putin", "volodymyr zelensky", "zelensky", "emmanuel macron", "elon musk",
  "mark zuckerberg", "jeff bezos", "bill gates", "taylor swift", "kanye west", "kanye",
  "kim jong un", "xi jinping", "narendra modi", "benjamin netanyahu", "netanyahu",
  "j.k. rowling", "jk rowling", "sadiq khan", "nicola sturgeon", "gavin newsom", "ron desantis",
];

export const PERSON_NAME_DENYLIST_PATTERNS: RegExp[] = PERSON_NAME_DENYLIST.map(
  (name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}\\b`, "i"),
);

export const ALLOWED_CAPITALIZED_PHRASES: string[] = [
  "the", "a", "an", "this", "that", "these", "those", "it", "he", "she", "they", "we", "i",
  "bbc", "bbc news", "the guardian", "guardian", "reuters", "associated press", "ap", "sky news",
  "new york times", "washington post", "financial times", "the economist", "cnn", "nbc news",
  "al jazeera", "gulf news", "south china morning post", "morning", "evening", "monday", "tuesday",
  "wednesday", "thursday", "friday", "saturday", "sunday", "january", "february", "march", "april",
  "may", "june", "july", "august", "september", "october", "november", "december", "christmas",
  "new year", "prime minister", "home office", "downing street", "white house", "kremlin",
  "parliament", "congress", "labour", "conservative", "conservatives", "democrats", "republicans",
  "labour party", "tory", "tories", "westminster", "brussels", "european union", "united nations",
  "world cup", "premier league", "formula 1", "instagram", "tiktok", "youtube", "satire",
];

export const ALLOWED_BRAND_MENTIONS: string[] = ["@unsolicited.lore.drops", "@unsolicitedloredrops"];

export const CAPTION_POLICY =
  "No personal names or invented quotes; label satire first; no defamation; credit the source.";
