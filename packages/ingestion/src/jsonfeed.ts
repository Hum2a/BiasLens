import { sanitizeText, type FeedItem } from "@biaslens/shared";
import { FeedParseError } from "./rss";

function isoDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const t = Date.parse(raw.trim());
  if (!Number.isFinite(t)) return null;
  if (t < Date.UTC(1990, 0, 1) || t > Date.now() + 2 * 86400_000) return null;
  return new Date(t).toISOString();
}

function resolveItemUrl(raw: unknown, baseUrl?: string): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim(), baseUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Parse JSON Feed 1.0 / 1.1 (https://jsonfeed.org/version/1.1) into FeedItems (PRJ-5499).
 * Metadata-only: title + url + short excerpt (≤280 chars), never full content.
 */
export function parseJsonFeed(input: string, baseUrl?: string): FeedItem[] {
  if (typeof input !== "string" || !input.trim()) throw new FeedParseError("Empty JSON feed");
  let data: unknown;
  try {
    data = JSON.parse(input);
  } catch {
    throw new FeedParseError("Invalid JSON feed: not JSON");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new FeedParseError("Invalid JSON feed: expected object");
  const doc = data as Record<string, unknown>;
  const version = typeof doc.version === "string" ? doc.version : "";
  if (version && !/^https?:\/\/jsonfeed\.org\/version\//i.test(version)) {
    throw new FeedParseError(`Unsupported JSON Feed version: ${version.slice(0, 40)}`);
  }
  if (!Array.isArray(doc.items)) throw new FeedParseError("Invalid JSON feed: missing items array");
  const docLang = typeof doc.language === "string" && /^[a-z]{2}(-[a-z0-9]+)?$/i.test(doc.language) ? doc.language.toLowerCase() : undefined;
  const items: FeedItem[] = [];
  for (const raw of doc.items.slice(0, 500)) {
    if (!raw || typeof raw !== "object") continue;
    const it = raw as Record<string, unknown>;
    const title = sanitizeText(it.title, 500);
    if (!title) continue;
    const url = resolveItemUrl(it.url ?? it.external_url, baseUrl);
    if (!url) continue;
    const excerptSource = it.content_text ?? it.summary ?? it.content_html ?? null;
    const excerpt = excerptSource === null ? null : sanitizeText(excerptSource, 280) || null;
    const idRaw = it.id;
    const guid = typeof idRaw === "string" || typeof idRaw === "number" ? sanitizeText(String(idRaw), 200) || null : null;
    let author: string | null = null;
    if (Array.isArray(it.authors) && it.authors[0] && typeof it.authors[0] === "object") {
      const name = (it.authors[0] as Record<string, unknown>).name;
      if (typeof name === "string") author = sanitizeText(name, 120) || null;
    }
    if (author === null && it.author && typeof it.author === "object") {
      const name = (it.author as Record<string, unknown>).name;
      if (typeof name === "string") author = sanitizeText(name, 120) || null;
    }
    const categories = Array.isArray(it.tags)
      ? it.tags.filter((t): t is string => typeof t === "string").map((t) => sanitizeText(t, 60)).filter(Boolean).slice(0, 12)
      : [];
    const langRaw = typeof it.language === "string" ? it.language.toLowerCase() : docLang;
    const language = langRaw && /^[a-z]{2}(-[a-z0-9]+)?$/.test(langRaw) ? langRaw : undefined;
    const imageUrl = resolveItemUrl(it.image ?? it.banner_image, baseUrl);
    const imageAlt = typeof it.image_alt === "string" ? sanitizeText(it.image_alt, 300) || null : null;
    const image = imageUrl && typeof (it.image ?? it.banner_image) === "string"
      ? { url: imageUrl, source: "json_feed_image" as const, altText: imageAlt }
      : undefined;
    items.push({
      title,
      url,
      excerpt,
      publishedAt: isoDate(it.date_published) ?? isoDate(it.date_modified),
      updatedAt: isoDate(it.date_modified),
      guid,
      author,
      categories,
      language,
      ...(image ? { image } : {}),
    });
  }
  return items;
}
