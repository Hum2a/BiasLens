import { sanitizeText, type FeedItem } from "@biaslens/shared";
import { FeedParseError, FeedSecurityError, decodeXmlEntities } from "./rss";

function getTag(block: string, tagNames: string[]): string | undefined {
  for (const tag of tagNames) {
    const esc = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(`<${esc}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc}>`, "i");
    const m = block.match(rx);
    if (m) return m[1];
  }
  return undefined;
}

function toIsoDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const t = Date.parse(decodeXmlEntities(raw).trim());
  if (!Number.isFinite(t)) return null;
  if (t < Date.UTC(1990, 0, 1) || t > Date.now() + 2 * 86400_000) return null;
  return new Date(t).toISOString();
}

function resolveLoc(raw: string | undefined, baseUrl?: string): string | null {
  if (!raw) return null;
  const text = decodeXmlEntities(raw).trim();
  if (!text) return null;
  try {
    const u = new URL(text, baseUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function rejectDtd(xml: string): void {
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml) || /<!ELEMENT/i.test(xml) || /<!ATTLIST/i.test(xml)) {
    throw new FeedSecurityError("XML DTD/ENTITY declarations are forbidden");
  }
}

/** True when the XML looks like a sitemap or sitemap index (PRJ-5500/5501). */
export function isSitemapXml(xml: string): boolean {
  if (typeof xml !== "string") return false;
  return /<(?:[a-z0-9_-]+:)?(urlset|sitemapindex)[\s>]/i.test(xml);
}

/**
 * Parse a Google News sitemap (<urlset> with <news:news> blocks) into FeedItems (PRJ-5500).
 * Metadata-only: loc, news:title, publication_date, keywords; no article text or images.
 * Entries without a valid news title are skipped (or use `fallbackSlugTitle` for plain sitemaps).
 */
export function parseNewsSitemap(xml: string, baseUrl?: string, opts: { maxItems?: number; fallbackSlugTitle?: boolean } = {}): FeedItem[] {
  if (typeof xml !== "string" || !xml.trim()) throw new FeedParseError("Empty sitemap");
  rejectDtd(xml);
  const cleaned = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
  if (!isSitemapXml(cleaned)) throw new FeedParseError("Not a sitemap document");
  if (/<(?:[a-z0-9_-]+:)?sitemapindex[\s>]/i.test(cleaned)) {
    throw new FeedParseError("Expected a news urlset, got a sitemap index (expand child sitemaps first)");
  }
  const maxItems = Math.min(Math.max(opts.maxItems ?? 1000, 1), 5000);
  const items: FeedItem[] = [];
  const urlBlocks = cleaned.matchAll(/<url(?:\s[^>]*)?>([\s\S]*?)<\/url>/gi);
  for (const m of urlBlocks) {
    if (items.length >= maxItems) break;
    const block = m[1];
    const url = resolveLoc(getTag(block, ["loc"]), baseUrl);
    if (!url) continue;
    let titleRaw = getTag(block, ["news:title", "title"]);
    if (!titleRaw) {
      if (!opts.fallbackSlugTitle) continue;
      try {
        const u = new URL(url);
        const slug = u.pathname.split("/").filter(Boolean).pop() ?? "";
        titleRaw = slug.replace(/\.(html?|php|aspx?)$/i, "").replace(/[-_]+/g, " ");
      } catch {
        continue;
      }
    }
    const title = sanitizeText(decodeXmlEntities(titleRaw), 500);
    if (!title) continue;
    const dateRaw = getTag(block, ["news:publication_date", "lastmod", "publication_date"]);
    const keywordsRaw = getTag(block, ["news:keywords", "keywords"]);
    const categories = keywordsRaw
      ? decodeXmlEntities(keywordsRaw)
          .split(",")
          .map((k) => sanitizeText(k, 60))
          .filter(Boolean)
          .slice(0, 12)
      : [];
    const langRaw = getTag(block, ["news:language", "language"]);
    const language = langRaw ? sanitizeText(decodeXmlEntities(langRaw), 12).toLowerCase() : undefined;
    const locRaw = decodeXmlEntities(getTag(block, ["loc"]) ?? "").trim();
    items.push({
      title,
      url,
      excerpt: null,
      publishedAt: toIsoDate(dateRaw),
      updatedAt: null,
      guid: locRaw ? sanitizeText(locRaw, 200) || null : null,
      author: null,
      categories,
      language: language && /^[a-z]{2}(-[a-z0-9]+)?$/.test(language) ? language : undefined,
    });
  }
  return items;
}

export interface SitemapIndexEntry {
  loc: string;
  lastmod: string | null;
}

/** Parse a sitemap index into child entries with optional lastmod (PRJ-5501/PRJ-6071 helper). */
export function parseSitemapIndexEntries(xml: string, baseUrl?: string): SitemapIndexEntry[] {
  if (typeof xml !== "string" || !xml.trim()) throw new FeedParseError("Empty sitemap index");
  rejectDtd(xml);
  const cleaned = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
  if (!/<(?:[a-z0-9_-]+:)?sitemapindex[\s>]/i.test(cleaned)) throw new FeedParseError("Not a sitemap index");
  const out: SitemapIndexEntry[] = [];
  const seen = new Set<string>();
  for (const m of cleaned.matchAll(/<sitemap(?:\s[^>]*)?>([\s\S]*?)<\/sitemap>/gi)) {
    const loc = resolveLoc(getTag(m[1], ["loc"]), baseUrl);
    if (loc && !seen.has(loc) && out.length < 500) {
      seen.add(loc);
      out.push({ loc, lastmod: toIsoDate(getTag(m[1], ["lastmod"])) });
    }
  }
  return out;
}

/** Parse a sitemap index into child sitemap URLs (PRJ-5501 helper). */
export function parseSitemapIndex(xml: string, baseUrl?: string): string[] {
  return parseSitemapIndexEntries(xml, baseUrl).map((e) => e.loc);
}
