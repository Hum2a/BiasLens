import { checkSafeUrl, FetchError, SafeFetcher } from "./http";
import { canonicaliseFeedUrl, redactUrlSecrets } from "./feedUrl";
import { decodeXmlEntities } from "./rss";
import { RobotsManager } from "./robots";

export const FEED_DISCOVERY_VERSION = "feed-discovery-v1";
export const MAX_DISCOVERY_CANDIDATES = 50;

/** Ordered, conservative list of well-known feed locations to probe (PRJ-5503). */
export const WELL_KNOWN_FEED_PATHS = [
  "/.well-known/feed.json",
  "/.well-known/feed.xml",
  "/.well-known/rss.xml",
  "/.well-known/atom.xml",
  "/feed",
  "/feed.xml",
  "/rss.xml",
  "/atom.xml",
] as const;

export type FeedCandidateKind = "rss" | "atom" | "json" | "sitemap" | "unknown";
export type FeedDiscoverySource = "homepage_link" | "well_known";

export interface DiscoveredFeedCandidate {
  url: string;
  canonicalUrl: string;
  kind: FeedCandidateKind;
  mediaType?: string;
  title?: string;
  source: FeedDiscoverySource;
  httpStatus?: number;
}

export interface DiscoverySkip {
  url?: string;
  href?: string;
  reason: string;
}

export interface HtmlLinkDiscovery {
  version: string;
  baseUrl: string;
  candidates: DiscoveredFeedCandidate[];
  skipped: DiscoverySkip[];
}

export interface FeedErrorInfo {
  url: string;
  code: string;
  message: string;
}

export interface WellKnownProbeResult {
  version: string;
  baseUrl: string;
  probed: string[];
  candidates: DiscoveredFeedCandidate[];
  skipped: DiscoverySkip[];
  errors: FeedErrorInfo[];
  stoppedEarly: boolean;
}

export interface HomepageDiscoveryResult {
  version: string;
  homepageUrl: string;
  finalHomepageUrl: string | null;
  candidates: DiscoveredFeedCandidate[];
  html: {
    fetched: boolean;
    candidates: DiscoveredFeedCandidate[];
    skipped: DiscoverySkip[];
    error: FeedErrorInfo | null;
  };
  wellKnown: WellKnownProbeResult;
  suggestedDraft: {
    enabled: false;
    licenceStatus: "metadata_only";
    excerptLimit: 160;
    imageRights: "none";
    robotsStatus: "unchecked";
    note: string;
  };
  note: string;
}

const FEED_LINK_TYPES: Record<string, FeedCandidateKind> = {
  "application/rss+xml": "rss",
  "application/rdf+xml": "rss",
  "text/rss+xml": "rss",
  "application/atom+xml": "atom",
  "application/feed+json": "json",
  "application/json": "json",
  "application/xml": "unknown",
  "text/xml": "unknown",
};

function parseAttributes(tagAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const rx = /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(tagAttrs))) {
    const raw = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[m[1].toLowerCase()] = decodeXmlEntities(raw).trim();
  }
  return attrs;
}

function kindFromMediaType(mediaType: string | undefined): FeedCandidateKind | null {
  if (!mediaType) return null;
  return FEED_LINK_TYPES[mediaType.toLowerCase().split(";")[0].trim()] ?? null;
}

function pushUniqueCandidate(list: DiscoveredFeedCandidate[], skipped: DiscoverySkip[], seen: Set<string>, rawHref: string, baseUrl: string, opts: { kind: FeedCandidateKind; mediaType?: string; title?: string; source: FeedDiscoverySource }): void {
  let url: string;
  try {
    const resolved = new URL(rawHref, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      skipped.push({ href: rawHref, reason: "non_http_url" });
      return;
    }
    url = resolved.toString();
  } catch {
    skipped.push({ href: rawHref, reason: "invalid_url" });
    return;
  }
  const unsafe = checkSafeUrl(url);
  if (unsafe) {
    skipped.push({ href: rawHref, url, reason: unsafe });
    return;
  }
  const canonicalUrl = canonicaliseFeedUrl(url).canonicalUrl;
  if (seen.has(canonicalUrl)) return;
  if (list.length >= MAX_DISCOVERY_CANDIDATES) {
    skipped.push({ href: rawHref, url, reason: "candidate_cap" });
    return;
  }
  seen.add(canonicalUrl);
  list.push({
    url,
    canonicalUrl,
    kind: opts.kind,
    ...(opts.mediaType ? { mediaType: opts.mediaType } : {}),
    ...(opts.title ? { title: opts.title } : {}),
    source: opts.source,
  });
}

/**
 * Discover feed candidates from HTML <link rel="alternate" type="application/rss+xml|atom+xml|feed+json" href="...">
 * tags (PRJ-5502). Pure HTML parser: relative hrefs resolved against baseUrl, DTD/script content ignored,
 * unsafe URLs skipped, canonical-URL deduped. Never fetches anything.
 */
export function discoverFeedLinksFromHtml(html: string, baseUrl: string): HtmlLinkDiscovery {
  const candidates: DiscoveredFeedCandidate[] = [];
  const skipped: DiscoverySkip[] = [];
  if (typeof html !== "string" || !html.trim()) return { version: FEED_DISCOVERY_VERSION, baseUrl, candidates, skipped };
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return { version: FEED_DISCOVERY_VERSION, baseUrl, candidates, skipped: [{ reason: "invalid_base_url" }] };
  }
  const seen = new Set<string>();
  const cleaned = html.replace(/<!--[\s\S]*?-->/g, "");
  const linkRx = /<link\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRx.exec(cleaned))) {
    const attrs = parseAttributes(m[1] ?? "");
    const href = attrs.href;
    if (!href) continue;
    const relTokens = (attrs.rel ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!relTokens.includes("alternate") && !relTokens.includes("feed")) continue;
    const mediaType = (attrs.type ?? "").trim().toLowerCase().split(";")[0].trim() || undefined;
    const kind = kindFromMediaType(mediaType);
    if (!kind) {
      // Ignore non-feed alternate links (e.g. hreflang/text/html) silently; only report explicit feed-ish unknown types.
      if (mediaType && /(rss|atom|feed|json|xml)/i.test(mediaType)) skipped.push({ href, reason: `unsupported_type:${mediaType}` });
      continue;
    }
    pushUniqueCandidate(candidates, skipped, seen, href, base.toString(), {
      kind,
      mediaType,
      title: attrs.title || undefined,
      source: "homepage_link",
    });
  }
  return { version: FEED_DISCOVERY_VERSION, baseUrl, candidates, skipped };
}

/** Build ordered well-known feed candidate URLs for a homepage URL (PRJ-5503). */
export function wellKnownFeedCandidates(baseUrl: string, opts: { maxPaths?: number } = {}): string[] {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    return [];
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return [];
  const maxPaths = Math.max(1, Math.min(opts.maxPaths ?? 6, WELL_KNOWN_FEED_PATHS.length));
  return WELL_KNOWN_FEED_PATHS.slice(0, maxPaths).map((p) => `${u.origin}${p}`);
}

/** Detect feed/sitemap document kind from body (and optional content type). */
export function detectFeedDocument(body: string, contentType?: string | null): FeedCandidateKind | null {
  if (typeof body !== "string" || !body.trim()) return null;
  const head = body.slice(0, 4096).replace(/^\uFEFF/, "").trimStart();
  if (/^[{[]/.test(head) || (contentType ?? "").toLowerCase().includes("json")) {
    try {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      if (Array.isArray(parsed?.items) && typeof parsed?.version === "string" && parsed.version.includes("jsonfeed")) return "json";
      if (Array.isArray(parsed?.items)) return "json";
      return null;
    } catch {
      return null;
    }
  }
  const xml = head.replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "").trimStart();
  if (/^<(?:[a-z0-9_-]+:)?rss[\s>]/i.test(xml)) return "rss";
  if (/^<(?:[a-z0-9_-]+:)?feed[\s>]/i.test(xml)) return "atom";
  if (/^<(?:[a-z0-9_-]+:)?rdf:RDF[\s>]/i.test(xml)) return "rss";
  if (/^<(?:[a-z0-9_-]+:)?(?:urlset|sitemapindex)[\s>]/i.test(xml)) return "sitemap";
  return null;
}

const WELL_KNOWN_TYPES = [
  "application/feed+json",
  "application/json",
  "application/rss+xml",
  "application/atom+xml",
  "application/rdf+xml",
  "application/xml",
  "text/xml",
  "text/plain",
];

function errorInfo(url: string, err: unknown): FeedErrorInfo {
  const e = err as { code?: string; message?: string };
  return { url, code: e?.code ?? "ERROR", message: e?.message ?? "Unknown error" };
}

/**
 * Respectfully probe well-known feed paths on a homepage origin (PRJ-5503):
 * honours robots.txt, sequential (rate-limited by SafeFetcher), capped path count,
 * stops at the first confirmed feed by default, and never fetches more than maxPaths.
 */
export async function probeWellKnownFeeds(
  fetcher: SafeFetcher,
  baseUrl: string,
  opts: { maxPaths?: number; respectRobots?: boolean; robots?: RobotsManager; now?: () => number; stopAfterFirst?: boolean } = {},
): Promise<WellKnownProbeResult> {
  const urls = wellKnownFeedCandidates(baseUrl, { maxPaths: opts.maxPaths });
  const robots = opts.robots ?? new RobotsManager(fetcher, { now: opts.now });
  const respectRobots = opts.respectRobots !== false;
  const stopAfterFirst = opts.stopAfterFirst !== false;
  const candidates: DiscoveredFeedCandidate[] = [];
  const skipped: DiscoverySkip[] = [];
  const errors: FeedErrorInfo[] = [];
  const probed: string[] = [];
  let stoppedEarly = false;
  const seen = new Set<string>();
  for (const url of urls) {
    probed.push(url);
    if (respectRobots) {
      const check = await robots.check(url);
      if (!check.allowed) {
        skipped.push({ url, reason: check.reason ?? "robots_disallowed" });
        continue;
      }
    }
    try {
      const res = await fetcher.fetchText(url, {
        accept: "application/feed+json, application/json;q=0.8, application/rss+xml, application/atom+xml, application/xml;q=0.7, text/xml;q=0.6, */*;q=0.1",
        allowedContentTypes: WELL_KNOWN_TYPES,
      });
      const kind = res.notModified ? null : detectFeedDocument(res.body, res.contentType);
      if (!kind) {
        skipped.push({ url, reason: "not_a_feed" });
        continue;
      }
      pushUniqueCandidate(candidates, skipped, seen, res.finalUrl || url, baseUrl, {
        kind,
        title: `${new URL(url).hostname}${new URL(url).pathname}`,
        source: "well_known",
      });
      if (candidates.length > 0) {
        candidates[candidates.length - 1].httpStatus = res.status;
      }
      if (stopAfterFirst && candidates.length > 0) {
        stoppedEarly = probed.length < urls.length;
        break;
      }
    } catch (err) {
      if (err instanceof FetchError && (err.status === 404 || err.status === 410)) {
        skipped.push({ url, reason: `http_${err.status}` });
      } else {
        errors.push(errorInfo(url, err));
      }
    }
  }
  return { version: FEED_DISCOVERY_VERSION, baseUrl, probed, candidates, skipped, errors, stoppedEarly };
}

/**
 * Admin discovery flow (PRJ-5502, PRJ-5503): optionally fetch homepage HTML <link> tags,
 * then respectfully probe well-known paths, returning suggestions only (disabled by default).
 */
export async function discoverFeedsFromHomepage(
  fetcher: SafeFetcher,
  rawUrl: string,
  opts: {
    includeHtml?: boolean;
    includeWellKnown?: boolean;
    maxWellKnown?: number;
    respectRobots?: boolean;
    stopAfterFirst?: boolean;
    robots?: RobotsManager;
    now?: () => number;
  } = {},
): Promise<HomepageDiscoveryResult> {
  const includeHtml = opts.includeHtml !== false;
  const includeWellKnown = opts.includeWellKnown !== false;
  const robots = opts.robots ?? new RobotsManager(fetcher, { now: opts.now });
  const respectRobots = opts.respectRobots !== false;
  const candidates: DiscoveredFeedCandidate[] = [];
  const seen = new Set<string>();
  const htmlResult = { fetched: false, candidates: [] as DiscoveredFeedCandidate[], skipped: [] as DiscoverySkip[], error: null as FeedErrorInfo | null };
  let finalHomepageUrl: string | null = null;
  if (includeHtml) {
    const unsafe = checkSafeUrl(rawUrl);
    if (unsafe) {
      htmlResult.error = { url: rawUrl, code: unsafe.startsWith("INVALID") ? "INVALID_URL" : "BLOCKED_URL", message: `Unsafe URL rejected: ${unsafe}` };
    } else if (respectRobots) {
      const check = await robots.check(rawUrl);
      if (!check.allowed) htmlResult.error = { url: rawUrl, code: "ROBOTS_DISALLOWED", message: check.reason ?? "disallowed_by_robots" };
      else {
        try {
          const res = await fetcher.fetchText(rawUrl, { accept: "text/html, application/xhtml+xml;q=0.9", allowedContentTypes: ["text/html", "application/xhtml+xml"], allowReservedContentType: false });
          htmlResult.fetched = true;
          finalHomepageUrl = redactUrlSecrets(res.finalUrl || rawUrl);
          const found = discoverFeedLinksFromHtml(res.body, res.finalUrl || rawUrl);
          htmlResult.candidates = found.candidates;
          htmlResult.skipped = found.skipped;
        } catch (err) {
          htmlResult.error = errorInfo(rawUrl, err);
        }
      }
    } else {
      try {
        const res = await fetcher.fetchText(rawUrl, { accept: "text/html, application/xhtml+xml;q=0.9", allowedContentTypes: ["text/html", "application/xhtml+xml"], allowReservedContentType: false });
        htmlResult.fetched = true;
        finalHomepageUrl = redactUrlSecrets(res.finalUrl || rawUrl);
        const found = discoverFeedLinksFromHtml(res.body, res.finalUrl || rawUrl);
        htmlResult.candidates = found.candidates;
        htmlResult.skipped = found.skipped;
      } catch (err) {
        htmlResult.error = errorInfo(rawUrl, err);
      }
    }
  }
  for (const c of htmlResult.candidates) {
    const key = c.canonicalUrl;
    if (!seen.has(key)) {
      seen.add(key);
      candidates.push(c);
    }
  }
  let wellKnown: WellKnownProbeResult;
  if (includeWellKnown) {
    wellKnown = await probeWellKnownFeeds(fetcher, finalHomepageUrl || rawUrl, {
      maxPaths: opts.maxWellKnown,
      respectRobots,
      robots,
      now: opts.now,
      stopAfterFirst: opts.stopAfterFirst,
    });
    for (const c of wellKnown.candidates) {
      if (!seen.has(c.canonicalUrl)) {
        seen.add(c.canonicalUrl);
        candidates.push(c);
      }
    }
    // If the HTML fetch already yielded links, still keep well-known candidates but avoid duplicate probes/results.
  } else {
    wellKnown = { version: FEED_DISCOVERY_VERSION, baseUrl: rawUrl, probed: [], candidates: [], skipped: [], errors: [], stoppedEarly: false };
  }
  return {
    version: FEED_DISCOVERY_VERSION,
    homepageUrl: redactUrlSecrets(rawUrl),
    finalHomepageUrl,
    candidates,
    html: htmlResult,
    wellKnown,
    suggestedDraft: {
      enabled: false,
      licenceStatus: "metadata_only",
      excerptLimit: 160,
      imageRights: "none",
      robotsStatus: "unchecked",
      note: "Discovery suggestions only. Do not enable until publisher identity, robots/ToS, licence and image rights are verified and recorded in the registry.",
    },
    note: "Candidates are suggestions only and never auto-enabled; review legal/robots/licence before adding to data/source-registry.seed.json.",
  };
}
