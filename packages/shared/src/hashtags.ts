/** Hashtag & keyword strategy: topic/entity hashtag bank, banned checks, ranked suggestions within cap (PRJ-5894). */
export const HASHTAG_STRATEGY_VERSION = "hashtag-strategy-v1";
export const HASHTAG_STRATEGY_CAP = 5;

export const BANNED_HASHTAGS = new Set([
  "fyp", "foryou", "foryoupage", "viral", "trending", "follow", "followme", "like", "likeforlike", "subscribe", "sub4sub", "spam", "giveaway", "freefollowers", "clickbait", "ad", "sponsored", "nsfw", "porn", "gambling", "crypto100x",
]);

export interface HashtagBankEntry {
  tag: string;
  topics: string[];
  keywords: string[];
  /** Approximate relative discoverability weight (0-100); higher = broader search volume/monetisation-safe. */
  volume: number;
}

export const HASHTAG_BANK: HashtagBankEntry[] = [
  { tag: "#ukpolitics", topics: ["politics"], keywords: ["westminster", "parliament", "mps", "election", "government", "minister", "prime minister", "chancellor"], volume: 90 },
  { tag: "#politics", topics: ["politics", "world"], keywords: ["council", "policy", "reform", "bill", "protest"], volume: 85 },
  { tag: "#ukeconomy", topics: ["business", "politics"], keywords: ["inflation", "budget", "bank of england", "interest rates", "cost of living", "economy", "markets", "tax"], volume: 82 },
  { tag: "#business", topics: ["business"], keywords: ["company", "profit", "sales", "market", "shares"], volume: 70 },
  { tag: "#football", topics: ["sport"], keywords: ["premier league", "match", "goal", "transfer", "derby", "football"], volume: 88 },
  { tag: "#sport", topics: ["sport"], keywords: ["match", "cup", "league", "final", "championship"], volume: 75 },
  { tag: "#tech", topics: ["tech", "technology"], keywords: ["ai", "software", "app", "chip", "startup", "robot"], volume: 80 },
  { tag: "#ai", topics: ["tech", "technology"], keywords: ["ai", "artificial intelligence", "chatbot", "model", "machine learning"], volume: 92 },
  { tag: "#climate", topics: ["climate", "environment", "science"], keywords: ["climate", "emissions", "weather", "cop", "storm", "rainfall", "met office"], volume: 72 },
  { tag: "#health", topics: ["health", "science"], keywords: ["nhs", "hospital", "doctor", "patients", "vaccine", "medicine", "study"], volume: 78 },
  { tag: "#media", topics: ["culture", "media"], keywords: ["press", "headline", "broadcast", "newspaper", "journalist", "bbc", "itv", "channel"], volume: 68 },
  { tag: "#culture", topics: ["culture", "entertainment", "arts"], keywords: ["film", "tv", "music", "album", "book", "award", "festival"], volume: 65 },
  { tag: "#gaming", topics: ["gaming", "tech"], keywords: ["game", "console", "xbox", "playstation", "nintendo", "steam", "dlc", "patch"], volume: 84 },
  { tag: "#anime", topics: ["anime", "culture"], keywords: ["anime", "manga", "crunchyroll", "episode", "studio"], volume: 76 },
  { tag: "#memes", topics: ["culture", "meme"], keywords: ["meme", "internet", "viral", "funny", "joke"], volume: 74 },
  { tag: "#uknews", topics: ["politics", "world"], keywords: ["uk", "britain", "british", "nhs", "council", "police"], volume: 86 },
];

export function normalizeHashtag(raw: string): string | null {
  const cleaned = String(raw ?? "").trim().toLowerCase().replace(/^#+/, "").replace(/[^a-z0-9_]/g, "");
  return cleaned.length >= 2 && cleaned.length <= 30 ? `#${cleaned}` : null;
}

export function isHashtagBanned(tag: string): boolean {
  const norm = normalizeHashtag(tag);
  if (!norm) return true;
  return BANNED_HASHTAGS.has(norm.slice(1));
}

export function isHashtagAllowed(tag: string): boolean {
  return !isHashtagBanned(tag);
}

export interface HashtagSuggestion {
  tag: string;
  score: number;
  volume: number;
  reasons: string[];
}

export interface HashtagStrategyResult {
  version: string;
  cap: number;
  hashtags: HashtagSuggestion[];
  keywords: string[];
  bannedRejected: string[];
  note: string;
}

/** Suggest ranked hashtags from the topic/entity bank within the cap; every returned tag passes the banned check. */
export function suggestHashtags(input: {
  title: string;
  excerpt?: string | null;
  topics?: string[];
  entities?: { name: string; type: string }[];
  maxTags?: number;
}): HashtagStrategyResult {
  const cap = Math.max(1, Math.min(HASHTAG_STRATEGY_CAP, Math.floor(input.maxTags ?? HASHTAG_STRATEGY_CAP)));
  const hay = `${input.title ?? ""} ${input.excerpt ?? ""}`.toLowerCase();
  const topics = new Set((input.topics ?? []).map((t) => t.toLowerCase()));
  const suggested: HashtagSuggestion[] = [];
  for (const entry of HASHTAG_BANK) {
    if (isHashtagBanned(entry.tag)) continue; // bank entries must also pass the banned check
    const topicHits = entry.topics.filter((t) => topics.has(t));
    const keywordHits = entry.keywords.filter((k) => new RegExp(`(?:^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`, "i").test(hay));
    if (topicHits.length === 0 && keywordHits.length === 0) continue;
    const reasons: string[] = [];
    if (topicHits.length) reasons.push(`topic: ${topicHits.join(", ")}`);
    if (keywordHits.length) reasons.push(`matched: ${keywordHits.slice(0, 3).join(", ")}`);
    const score = Math.min(100, Math.round(entry.volume * 0.6 + Math.min(25, topicHits.length * 12) + Math.min(15, keywordHits.length * 6)));
    suggested.push({ tag: entry.tag, score, volume: entry.volume, reasons });
  }
  // Entity-derived hashtags (org/place only; personal names are never turned into hashtags).
  for (const e of input.entities ?? []) {
    if (e.type === "person") continue;
    const tag = normalizeHashtag(e.name.replace(/\s+/g, ""));
    if (!tag || isHashtagBanned(tag)) continue;
    if (suggested.some((s) => s.tag === tag)) continue;
    if (tag.length < 4) continue;
    suggested.push({ tag, score: 50, volume: 40, reasons: [`entity (${e.type}): ${e.name}`] });
  }
  suggested.sort((a, b) => b.score - a.score || b.volume - a.volume || a.tag.localeCompare(b.tag));
  const chosen = suggested.slice(0, cap);
  const chosenSet = new Set(chosen.map((c) => c.tag));
  const rejectedBank = HASHTAG_BANK.filter((b) => isHashtagBanned(b.tag) && !chosenSet.has(b.tag)).map((b) => b.tag);
  // Keyword strategy: top ranked hashtag stems + meaningful content terms from keyphrases/topics.
  const keywords = [...new Set([...chosen.map((c) => c.tag.slice(1)), ...(input.topics ?? []).map((t) => t.toLowerCase())])].slice(0, Math.min(8, cap + 3));
  return {
    version: HASHTAG_STRATEGY_VERSION,
    cap,
    hashtags: chosen.filter((c) => isHashtagAllowed(c.tag)),
    keywords,
    bannedRejected: [...new Set([...[...BANNED_HASHTAGS].filter((b) => hay.includes(b)).map((b) => `#${b}`), ...rejectedBank])].slice(0, 10),
    note: `All suggested hashtags pass the banned check and stay within the ${cap}-tag cap (caption validator default max 10). Personal names are never converted into hashtags.`,
  };
}
