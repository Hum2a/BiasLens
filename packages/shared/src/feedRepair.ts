/** Broken feed repair workflow helpers: replacement source discovery with licence/rights checks (PRJ-5602). */
import type { Feed, Publisher, SourceRegistry } from "./schemas";

export const FEED_REPAIR_VERSION = "feed-repair-v1";
export const FEED_REPAIR_CHECKLIST = [
  "Confirm status stale/degraded/error in /api/v1/sources/health (lastSuccessAt, consecutiveFailures, errorClass)",
  "Keep the broken feed paused/disabled; preserve fetch attempts and audit trail",
  "Check redirects, canonical URL, robots.txt, ToS/licence expiry and 429/5xx rate limits before editing the endpoint",
  "Run recorded-fixture/contract test against the repaired URL; never bypass paywalls or robots",
  "Discover a replacement source in the same region/language/vertical with recorded licence/ToS/robots approval",
  "Smoke-fetch replacement (metadata/excerpt only), verify rights/excerpt caps, enable and monitor next 3 cycles",
];

export interface ReplacementFeedSuggestion {
  feedId: string;
  sourceId: string;
  publisherName: string;
  url: string;
  kind: string;
  region: string;
  language: string;
  licenceStatus: string;
  score: number;
  reasons: string[];
}

export interface ReplacementFeedOptions {
  limit?: number;
  /** Include feeds from the same source as a last-resort fallback (default false). */
  includeSameSource?: boolean;
}

/** Rank replacement feed candidates in the same region/language/vertical with acceptable licence/robots status (PRJ-5602). */
export function suggestReplacementFeeds(
  brokenFeed: Feed,
  registry: SourceRegistry,
  opts: ReplacementFeedOptions = {},
): ReplacementFeedSuggestion[] {
  const limit = Math.max(1, Math.min(20, Math.floor(opts.limit ?? 5)));
  const publishers = new Map<string, Publisher>((registry.publishers ?? []).map((p) => [p.id, p]));
  const brokenPub = publishers.get(brokenFeed.sourceId);
  const brokenVerticals = new Set(brokenPub?.verticals ?? []);
  const out: ReplacementFeedSuggestion[] = [];
  for (const f of registry.feeds ?? []) {
    if (f.id === brokenFeed.id || f.url === brokenFeed.url) continue;
    if (f.sourceId === brokenFeed.sourceId && !opts.includeSameSource) continue;
    if (!["open_feed", "api_free", "api_key_free_tier", "licensed"].includes(f.licenceStatus)) continue;
    if (f.paywall) continue;
    if (f.licenceExpiresAt && Date.parse(f.licenceExpiresAt) <= Date.now()) continue;
    if (f.robotsStatus === "pending") continue;
    const pub = publishers.get(f.sourceId);
    const reasons: string[] = [];
    let score = 0;
    if (f.region === brokenFeed.region) { score += 25; reasons.push(`same region (${f.region})`); }
    if (f.language === brokenFeed.language) { score += 25; reasons.push(`same language (${f.language})`); }
    const sharedVerticals = (pub?.verticals ?? []).filter((v) => brokenVerticals.has(v));
    if (sharedVerticals.length) { score += Math.min(30, sharedVerticals.length * 15); reasons.push(`shared verticals: ${sharedVerticals.join(", ")}`); }
    if (f.enabled) { score += 10; reasons.push("currently enabled and healthy-ready"); }
    if ((f.robotsStatus === "checked" || f.robotsStatus === "api") && f.tosUrl && f.tosCheckedAt) { score += 8; reasons.push("ToS/robots checked"); }
    if (typeof pub?.trustTier === "number") score += Math.max(0, 6 - pub.trustTier) * 2;
    if (pub?.ownershipType && pub.ownershipType !== brokenPub?.ownershipType) { score += 4; reasons.push("different ownership type (diversifies coverage)"); }
    if (reasons.length === 0) reasons.push("eligible feed candidate");
    out.push({
      feedId: f.id,
      sourceId: f.sourceId,
      publisherName: pub?.name ?? f.sourceId,
      url: f.url,
      kind: f.kind,
      region: f.region,
      language: f.language,
      licenceStatus: f.licenceStatus,
      score: Math.min(100, score),
      reasons,
    });
  }
  return out.sort((a, b) => b.score - a.score || a.feedId.localeCompare(b.feedId)).slice(0, limit);
}
