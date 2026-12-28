import { sanitizeText, sanitizeUrl, type FeedItem } from "@biaslens/shared";
import { FeedParseError } from "./rss";

export interface GdeltOptions {
  query: string;
  maxRecords?: number;
  timespan?: string;
  sort?: "datedesc" | "hybridrel" | "toneasc" | "tonedesc";
}

export function buildGdeltUrl(baseUrl: string, opts: GdeltOptions): string {
  const u = new URL(baseUrl || "https://api.gdeltproject.org/api/v2/doc/doc");
  u.searchParams.set("query", opts.query.trim());
  u.searchParams.set("mode", "artlist");
  u.searchParams.set("format", "json");
  u.searchParams.set("maxrecords", String(Math.min(Math.max(opts.maxRecords ?? 50, 1), 250)));
  u.searchParams.set("timespan", opts.timespan ?? "1d");
  u.searchParams.set("sort", (opts.sort ?? "datedesc").toUpperCase() === "HYBRIDREL" ? "HybridRel" : "DateDesc");
  return u.toString();
}

export function parseGdeltDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const s = raw.trim();
  // GDELT seendate format: YYYYMMDDTHHMMSSZ
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
  if (compact) {
    const [, y, mo, d, h, mi, se] = compact;
    const iso = `${y}-${mo}-${d}T${h}:${mi}:${se}Z`;
    const t = Date.parse(iso);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  const t = Date.parse(s);
  if (!Number.isFinite(t)) return null;
  if (t < Date.UTC(1990, 0, 1) || t > Date.now() + 2 * 86400_000) return null;
  return new Date(t).toISOString();
}

const LANGUAGE_MAP: Record<string, string> = {
  english: "en", spanish: "es", french: "fr", german: "de", arabic: "ar", chinese: "zh",
  russian: "ru", portuguese: "pt", italian: "it", dutch: "nl", japanese: "ja", korean: "ko",
  hindi: "hi", turkish: "tr", polish: "pl", swedish: "sv", ukrainian: "uk",
};

/** Parse GDELT DOC 2.0 ArtList JSON (PRJ-5516). */
export function parseGdeltResponse(input: string | unknown): FeedItem[] {
  let data: unknown = input;
  if (typeof input === "string") {
    const text = input.trim();
    if (!text) throw new FeedParseError("Empty GDELT response");
    // GDELT sometimes returns a plain-text rate-limit message instead of JSON.
    if (!text.startsWith("{") && !text.startsWith("[")) {
      throw new FeedParseError(`GDELT returned non-JSON response: ${sanitizeText(text, 120)}`);
    }
    try {
      data = JSON.parse(text);
    } catch {
      throw new FeedParseError("Invalid GDELT JSON");
    }
  }
  if (!data || typeof data !== "object") throw new FeedParseError("Invalid GDELT payload");
  const articles = (data as { articles?: unknown }).articles;
  if (!Array.isArray(articles)) return [];
  const items: FeedItem[] = [];
  for (const raw of articles) {
    if (!raw || typeof raw !== "object") continue;
    const a = raw as Record<string, unknown>;
    const title = sanitizeText(a.title ?? "", 500);
    const url = sanitizeUrl(typeof a.url === "string" ? a.url : "");
    if (!title || !url) continue;
    const domain = typeof a.domain === "string" ? a.domain : undefined;
    const languageRaw = typeof a.language === "string" ? a.language.toLowerCase() : "";
    const language = LANGUAGE_MAP[languageRaw] ?? (/^[a-z]{2}$/.test(languageRaw) ? languageRaw : undefined);
    const themesRaw = typeof a.themes === "string" ? a.themes : "";
    const categories = themesRaw
      ? themesRaw.split(";").map((t) => t.replace(/^TAX_/, "").toLowerCase()).filter(Boolean).slice(0, 8)
      : undefined;
    items.push({
      title,
      url,
      excerpt: null,
      publishedAt: parseGdeltDate(a.seendate),
      updatedAt: null,
      guid: typeof a.url === "string" ? a.url : undefined,
      author: null,
      categories: categories && categories.length ? categories : domain ? [domain] : undefined,
      language,
    });
  }
  return items;
}
