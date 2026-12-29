import { sanitizeText, type FeedItem, type LicenceStatus } from "@biaslens/shared";
import { SafeFetcher, checkSafeUrl } from "./http";
import { RobotsManager } from "./robots";

/**
 * HTML headline extraction fallback with copyright boundaries (PRJ-6072):
 * permitted sources only, metadata-only headline/link, versioned selectors, drift alerts
 * and a per-source kill switch. Never bypasses paywalls/robots/ToS and never extracts body text/images.
 */
export const HTML_HEADLINE_VERSION = "html-headlines-v1";
export const HTML_HEADLINE_SELECTOR_VERSION = "html-selectors-v1";
export const HTML_FALLBACK_EXCERPT_LIMIT = 160;

export interface HtmlHeadlineSourcePolicy {
  sourceId: string;
  /** Operator explicitly enabled HTML fallback after recording licence/ToS evidence. */
  htmlFallbackEnabled: boolean;
  robotsAllowed: boolean;
  paywall: boolean;
  licenceStatus: LicenceStatus;
  tosAllowsHtmlExtraction: boolean;
  /** Per-source kill switch; true stops extraction immediately. */
  killSwitch?: boolean;
  /** Excerpt cap for metadata-only HTML fallback, hard-capped at 160. */
  excerptLimit?: number;
}

export interface HtmlHeadlineSelectorProfile {
  version: string;
  itemTags: string[];
  headlineTags: string[];
}

export const HTML_HEADLINE_SELECTOR_PROFILES: Record<string, HtmlHeadlineSelectorProfile> = {
  "html-selectors-v1": { version: "html-selectors-v1", itemTags: ["article"], headlineTags: ["h1", "h2", "h3"] },
};

export const DEFAULT_HTML_HEADLINE_PROFILE = HTML_HEADLINE_SELECTOR_PROFILES[HTML_HEADLINE_SELECTOR_VERSION];

export interface HtmlHeadlineLineage {
  sourceId: string;
  pageUrl: string;
  selectorVersion: string;
  extractedVia: "html_fallback";
  extractedAt: string;
}

export type HtmlHeadlineItem = FeedItem & { lineage: HtmlHeadlineLineage };
export type HtmlHeadlineRefusal =
  | "kill_switch"
  | "html_fallback_disabled"
  | "robots_disallowed"
  | "paywall_refused"
  | "licence_not_clear"
  | "tos_not_permitted";

export interface HtmlHeadlineDriftAlert {
  type: "selector_drift";
  selectorVersion: string;
  pageUrl: string;
  extracted: number;
  previousCount: number | null;
  published: false;
  action: "quarantined_no_publish";
  message: string;
}

export interface HtmlHeadlineResult {
  version: string;
  status: "ok" | "refused" | "drift";
  sourceId: string;
  pageUrl: string;
  selectorVersion: string;
  reason?: HtmlHeadlineRefusal | "selector_drift";
  items: HtmlHeadlineItem[];
  alert?: HtmlHeadlineDriftAlert;
  extractedCount: number;
  skippedUnsafeLinks: number;
  excerptLimit: number;
}

const ALLOWED_HTML_LICENCES: LicenceStatus[] = ["open_feed", "api_free", "api_key_free_tier", "licensed", "metadata_only"];

export function refusalReasonForSource(source: HtmlHeadlineSourcePolicy): HtmlHeadlineRefusal | null {
  if (source.killSwitch) return "kill_switch";
  if (!source.htmlFallbackEnabled) return "html_fallback_disabled";
  if (source.paywall) return "paywall_refused";
  if (!source.robotsAllowed) return "robots_disallowed";
  if (!ALLOWED_HTML_LICENCES.includes(source.licenceStatus)) return "licence_not_clear";
  if (!source.tosAllowsHtmlExtraction) return "tos_not_permitted";
  return null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const rx = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(tag))) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return out;
}

function cleanHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, "");
}

function metaContent(html: string, names: string[]): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const a = attrs(tag);
    const key = (a.property ?? a.name ?? "").toLowerCase();
    if (names.includes(key) && a.content) return a.content.trim();
  }
  return null;
}

function clampExcerpt(raw: string | null, limit: number): string | null {
  if (!raw) return null;
  const text = sanitizeText(stripTags(raw), limit);
  return text || null;
}

function parseDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}

/**
 * Extract permitted metadata-only headlines from an HTML document fixture.
 * Returns `refused` when source policy forbids fallback; returns `drift` (no items, alert set)
 * when selectors match nothing or a sharp drop, so callers quarantine instead of publishing garbage.
 */
export function extractHtmlHeadlines(input: {
  html: string;
  pageUrl: string;
  baseUrl?: string;
  source: HtmlHeadlineSourcePolicy;
  profile?: HtmlHeadlineSelectorProfile;
  previousItemCount?: number;
  extractedAt?: string;
}): HtmlHeadlineResult {
  const profile = input.profile ?? DEFAULT_HTML_HEADLINE_PROFILE;
  const excerptLimit = Math.max(0, Math.min(input.source.excerptLimit ?? HTML_FALLBACK_EXCERPT_LIMIT, HTML_FALLBACK_EXCERPT_LIMIT));
  const base: HtmlHeadlineResult = {
    version: HTML_HEADLINE_VERSION,
    status: "ok",
    sourceId: input.source.sourceId,
    pageUrl: input.pageUrl,
    selectorVersion: profile.version,
    items: [],
    extractedCount: 0,
    skippedUnsafeLinks: 0,
    excerptLimit,
  };
  const refusal = refusalReasonForSource(input.source);
  if (refusal) return { ...base, status: "refused", reason: refusal };
  if (typeof input.html !== "string" || !input.html.trim()) {
    return { ...base, status: "drift", reason: "selector_drift", alert: driftAlert(profile.version, input.pageUrl, 0, input.previousItemCount ?? null) };
  }
  const html = cleanHtml(input.html);
  const description = clampExcerpt(metaContent(html, ["description", "og:description", "twitter:description"]), excerptLimit);
  const pagePublished = parseDate(metaContent(html, ["article:published_time", "date", "pubdate"]));
  const itemTagRx = new RegExp(`<(${profile.itemTags.join("|")})\\b[\\s\\S]*?<\\/\\1>`, "gi");
  const headlineTagRx = new RegExp(`<(${profile.headlineTags.join("|")})\\b[^>]*>([\\s\\S]*?)<\\/\\1>`, "i");
  const seen = new Set<string>();
  let skippedUnsafeLinks = 0;
  const items: HtmlHeadlineItem[] = [];

  for (const blockMatch of html.matchAll(itemTagRx)) {
    const block = blockMatch[0];
    const headMatch = block.match(headlineTagRx);
    if (!headMatch) continue;
    const headingHtml = headMatch[2];
    const anchor = headingHtml.match(/<a\b([^>]*)>([\s\S]*?)<\/a>/i) ?? block.match(/<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const a = attrs(anchor[1]);
    const href = a.href?.trim();
    if (!href) continue;
    let url: string;
    try {
      const resolved = new URL(href, input.baseUrl ?? input.pageUrl);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
        skippedUnsafeLinks++;
        continue;
      }
      if (resolved.username || resolved.password) {
        skippedUnsafeLinks++;
        continue;
      }
      url = resolved.toString();
    } catch {
      skippedUnsafeLinks++;
      continue;
    }
    const unsafe = checkSafeUrl(url);
    if (unsafe) {
      skippedUnsafeLinks++;
      continue;
    }
    if (seen.has(url)) continue;
    const title = sanitizeText(stripTags(anchor[2] || headingHtml), 300);
    if (!title) continue;
    seen.add(url);
    const timeTag = block.match(/<time\b[^>]*>/i)?.[0];
    const published = parseDate(timeTag ? attrs(timeTag).datetime : null) ?? pagePublished;
    const excerpt = description;
    items.push({
      title,
      url,
      excerpt,
      publishedAt: published,
      updatedAt: null,
      guid: null,
      author: null,
      categories: [],
      lineage: {
        sourceId: input.source.sourceId,
        pageUrl: input.pageUrl,
        selectorVersion: profile.version,
        extractedVia: "html_fallback",
        extractedAt: input.extractedAt ?? new Date().toISOString(),
      },
    });
  }

  const dropThreshold = input.previousItemCount && input.previousItemCount > 0 ? Math.max(1, Math.ceil(input.previousItemCount * 0.5)) : 1;
  if (items.length < dropThreshold) {
    return {
      ...base,
      status: "drift",
      reason: "selector_drift",
      skippedUnsafeLinks,
      alert: driftAlert(profile.version, input.pageUrl, items.length, input.previousItemCount ?? null),
    };
  }
  return { ...base, status: "ok", items, extractedCount: items.length, skippedUnsafeLinks };
}

function driftAlert(selectorVersion: string, pageUrl: string, extracted: number, previousCount: number | null): HtmlHeadlineDriftAlert {
  return {
    type: "selector_drift",
    selectorVersion,
    pageUrl,
    extracted,
    previousCount,
    published: false,
    action: "quarantined_no_publish",
    message: `HTML selector profile ${selectorVersion} extracted ${extracted} headline(s)${previousCount !== null ? ` (previous ${previousCount})` : ""}; quarantined for review instead of publishing garbage.`,
  };
}

/** Fetch an allowed HTML page respectfully (robots + SafeFetcher guards) and extract metadata-only headlines. */
export async function fetchHtmlHeadlines(input: {
  fetcher: SafeFetcher;
  pageUrl: string;
  source: HtmlHeadlineSourcePolicy;
  profile?: HtmlHeadlineSelectorProfile;
  previousItemCount?: number;
  robots?: RobotsManager;
  now?: () => number;
}): Promise<HtmlHeadlineResult> {
  const robots = input.robots ?? new RobotsManager(input.fetcher, { now: input.now });
  const policy: HtmlHeadlineSourcePolicy = { ...input.source, robotsAllowed: input.source.robotsAllowed && (await robots.check(input.pageUrl)).allowed };
  const pre = refusalReasonForSource(policy);
  if (pre) {
    return {
      version: HTML_HEADLINE_VERSION,
      status: "refused",
      sourceId: policy.sourceId,
      pageUrl: input.pageUrl,
      selectorVersion: (input.profile ?? DEFAULT_HTML_HEADLINE_PROFILE).version,
      reason: pre,
      items: [],
      extractedCount: 0,
      skippedUnsafeLinks: 0,
      excerptLimit: Math.min(policy.excerptLimit ?? HTML_FALLBACK_EXCERPT_LIMIT, HTML_FALLBACK_EXCERPT_LIMIT),
    };
  }
  const res = await input.fetcher.fetchText(input.pageUrl, {
    accept: "text/html, application/xhtml+xml;q=0.9",
    allowedContentTypes: ["text/html", "application/xhtml+xml"],
  });
  return extractHtmlHeadlines({
    html: res.body,
    pageUrl: res.finalUrl || input.pageUrl,
    baseUrl: res.finalUrl || input.pageUrl,
    source: policy,
    profile: input.profile,
    previousItemCount: input.previousItemCount,
    extractedAt: new Date(input.now?.() ?? Date.now()).toISOString(),
  });
}
