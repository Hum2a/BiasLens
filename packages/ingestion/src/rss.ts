import { sanitizeText, type FeedItem } from "@biaslens/shared";

export class FeedSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedSecurityError";
  }
}

export class FeedParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedParseError";
  }
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      try {
        return String.fromCodePoint(parseInt(h, 16));
      } catch {
        return "";
      }
    })
    .replace(/&#(\d+);/g, (_, d) => {
      try {
        return String.fromCodePoint(parseInt(d, 10));
      } catch {
        return "";
      }
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function cleanXmlText(raw: string | undefined, maxLen = 280): string {
  if (!raw) return "";
  return sanitizeText(decodeXmlEntities(raw), maxLen);
}

function getTag(block: string, tagNames: string[]): string | undefined {
  for (const tag of tagNames) {
    const esc = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(`<${esc}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc}>`, "i");
    const m = block.match(rx);
    if (m) return m[1];
  }
  return undefined;
}

function getAttr(tagText: string, attr: string): string | undefined {
  const rx = new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = tagText.match(rx);
  return m ? decodeXmlEntities(m[1] ?? m[2] ?? "") : undefined;
}

function findAtomLink(block: string): string | undefined {
  const links = [...block.matchAll(/<link\b([^>]*?)\/?>(?:<\/link>)?/gi)];
  let fallback: string | undefined;
  for (const m of links) {
    const attrs = m[1] ?? "";
    const href = getAttr(attrs, "href");
    if (!href) continue;
    const rel = (getAttr(attrs, "rel") ?? "alternate").toLowerCase();
    if (rel === "alternate") return href;
    if (!fallback) fallback = href;
  }
  return fallback;
}

function toIsoDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  const t = Date.parse(cleaned);
  if (!Number.isFinite(t)) return null;
  if (t < Date.UTC(1990, 0, 1) || t > Date.now() + 2 * 86400_000) return null;
  return new Date(t).toISOString();
}

function resolveUrl(href: string | undefined, baseUrl: string | undefined): string | null {
  if (!href) return null;
  try {
    const u = new URL(href.trim(), baseUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Parse RSS 2.0, RSS 1.0/RDF or Atom XML into FeedItems.
 * Hard-rejects DTD/ENTITY declarations (XXE / billion laughs protection, PRJ-5514).
 */
export function parseFeedXml(xml: string, baseUrl?: string): FeedItem[] {
  if (typeof xml !== "string" || !xml.trim()) throw new FeedParseError("Empty feed");
  const head = xml.slice(0, 4000);
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml) || /<!ELEMENT/i.test(xml) || /<!ATTLIST/i.test(xml)) {
    throw new FeedSecurityError("XML DTD/ENTITY declarations are forbidden");
  }
  void head;
  // Remove comments and processing instructions.
  const cleaned = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
  const isAtom = /<feed[\s>]/i.test(cleaned);
  const isRdf = /<rdf:RDF[\s>]/i.test(cleaned);
  if (!isAtom && !isRdf && !/<rss[\s>]/i.test(cleaned) && !/<channel[\s>]/i.test(cleaned)) {
    throw new FeedParseError("Not an RSS/Atom/RDF feed");
  }

  const blocks: string[] = [];
  if (isAtom) {
    for (const m of cleaned.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)) blocks.push(m[1]);
  } else {
    for (const m of cleaned.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) blocks.push(m[1]);
  }
  const items: FeedItem[] = [];
  for (const block of blocks) {
    try {
      const title = cleanXmlText(getTag(block, ["title"]), 500);
      if (!title) continue;
      let href: string | undefined;
      if (isAtom) {
        href = findAtomLink(block) ?? getTag(block, ["id"]);
      } else {
        href = getTag(block, ["link"]) ?? findAtomLink(block) ?? getTag(block, ["guid"]);
      }
      // RSS <link> may contain CDATA/HTML
      if (href) href = decodeXmlEntities(href).trim();
      const url = resolveUrl(href, baseUrl);
      if (!url) continue;

      const guidRaw = getTag(block, ["guid", "id"]);
      const guid = guidRaw ? cleanXmlText(guidRaw, 200) || null : null;
      const description = getTag(block, ["description", "summary", "content"]);
      const excerpt = cleanXmlText(description, 280) || null;
      const dateRaw = getTag(block, ["pubDate", "published", "updated", "dc:date", "date"]);
      const publishedAt = toIsoDate(dateRaw ? decodeXmlEntities(dateRaw).trim() : undefined);
      const authorRaw = getTag(block, ["author", "dc:creator", "creator"]);
      let author: string | null = null;
      if (authorRaw) {
        const cleanedAuthor = cleanXmlText(authorRaw, 120);
        // Atom author block may contain <name>...
        const nameTag = cleanedAuthor.match(/<name>([\s\S]*?)<\/name>/i);
        author = (nameTag ? cleanXmlText(nameTag[1], 120) : cleanedAuthor) || null;
      }
      const categories: string[] = [];
      for (const m of block.matchAll(/<(category|dc:subject|subject)(?:\s([^>]*))?(?:>([\s\S]*?)<\/\1>)?/gi)) {
        const attrTerm = m[2] ? getAttr(m[2], "term") : undefined;
        const text = m[3] ? cleanXmlText(m[3], 60) : "";
        const val = (attrTerm || text).trim();
        if (val && categories.length < 12) categories.push(val);
      }
      const langRaw = getTag(block, ["language", "dc:language"]);
      const language = langRaw ? cleanXmlText(langRaw, 12).toLowerCase() : undefined;
      items.push({
        title,
        url,
        excerpt,
        publishedAt,
        updatedAt: null,
        guid,
        author,
        categories,
        language: language && /^[a-z]{2}(-[a-z0-9]+)?$/.test(language) ? language : undefined,
      });
    } catch {
      // Isolate per-item parse errors; skip malformed item.
      continue;
    }
  }
  return items;
}

export { decodeXmlEntities };
