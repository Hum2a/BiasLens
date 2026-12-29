import { sanitizeText, sanitizeUrl, type FeedItem } from "@biaslens/shared";
import { FeedParseError } from "./rss";

export interface GuardianOptions {
  query?: string;
  pageSize?: number;
  orderBy?: "newest" | "oldest" | "relevance";
  apiKey?: string;
  section?: string;
}

export function buildGuardianUrl(baseUrl: string, opts: GuardianOptions = {}): string {
  const u = new URL(baseUrl || "https://content.guardianapis.com/search");
  if (opts.query) u.searchParams.set("q", opts.query);
  if (opts.section) u.searchParams.set("section", opts.section);
  u.searchParams.set("page-size", String(Math.min(Math.max(opts.pageSize ?? 30, 1), 50)));
  u.searchParams.set("order-by", opts.orderBy ?? "newest");
  u.searchParams.set("show-fields", "trailText,byline,headline,thumbnail");
  u.searchParams.set("show-tags", "contributor");
  if (opts.apiKey) u.searchParams.set("api-key", opts.apiKey);
  return u.toString();
}

/** Parse Guardian Open Platform Content API search response (PRJ-5519). */
export function parseGuardianResponse(input: unknown): { items: FeedItem[]; total?: number } {
  let data: unknown = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch {
      throw new FeedParseError("Invalid Guardian JSON");
    }
  }
  if (!data || typeof data !== "object") throw new FeedParseError("Invalid Guardian payload");
  const resp = (data as { response?: unknown }).response;
  if (!resp || typeof resp !== "object") throw new FeedParseError("Guardian payload missing response");
  const r = resp as { results?: unknown; total?: number; status?: string };
  if (r.status && r.status !== "ok") throw new FeedParseError(`Guardian status ${r.status}`);
  if (!Array.isArray(r.results)) return { items: [], total: r.total };
  const items: FeedItem[] = [];
  for (const raw of r.results) {
    if (!raw || typeof raw !== "object") continue;
    const g = raw as Record<string, unknown>;
    const fields = (g.fields && typeof g.fields === "object" ? g.fields : {}) as Record<string, unknown>;
    const title = sanitizeText(g.webTitle ?? fields.headline ?? "", 500);
    const url = sanitizeUrl(typeof g.webUrl === "string" ? g.webUrl : "");
    if (!title || !url) continue;
    const excerpt = fields.trailText ? sanitizeText(fields.trailText, 280) : null;
    const publishedAtRaw = typeof g.webPublicationDate === "string" ? g.webPublicationDate : undefined;
    let publishedAt: string | null = null;
    if (publishedAtRaw) {
      const t = Date.parse(publishedAtRaw);
      if (Number.isFinite(t)) publishedAt = new Date(t).toISOString();
    }
    const byline = typeof fields.byline === "string" ? sanitizeText(fields.byline, 120) : null;
    const categories: string[] = [];
    if (typeof g.sectionName === "string" && g.sectionName) categories.push(g.sectionName);
    if (typeof g.pillarName === "string" && g.pillarName) categories.push(g.pillarName);
    if (Array.isArray(g.tags)) {
      for (const t of g.tags.slice(0, 5)) {
        if (t && typeof t === "object" && typeof (t as { webTitle?: string }).webTitle === "string") {
          categories.push(sanitizeText((t as { webTitle: string }).webTitle, 60));
        }
      }
    }
    const thumb = typeof fields.thumbnail === "string" ? sanitizeUrl(fields.thumbnail) : null;
    items.push({
      title,
      url,
      excerpt,
      publishedAt,
      updatedAt: null,
      guid: typeof g.id === "string" ? g.id : undefined,
      author: byline || null,
      categories: [...new Set(categories.filter(Boolean))].slice(0, 8),
      language: "en",
      ...(thumb ? { image: { url: thumb, source: "guardian_thumbnail" as const, altText: null } } : {}),
    });
  }
  return { items, total: r.total };
}
