/** Headline-variant grouping for rewritten headlines (PRJ-5620). */
import { hashText64 } from "./memeDedupe";
import { contentTokens } from "./headlineStyle";

export const HEADLINE_VARIANT_VERSION = "headline-variant-v1";
export const HEADLINE_VARIANT_DEFAULT_THRESHOLD = 0.62;
export const HEADLINE_VARIANT_DEFAULT_MAX_WINDOW_HOURS = 72;

const TRACKING_PARAMS = new Set(["fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "igshid", "yclid"]);

export function normaliseArticleUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string" || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    u.protocol = "https:";
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "");
    const kept: [string, string][] = [];
    for (const [k, v] of u.searchParams.entries()) {
      const lower = k.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) continue;
      kept.push([k, v]);
    }
    kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    const params = new URLSearchParams();
    for (const [k, v] of kept) params.append(k, v);
    u.search = params.toString() ? `?${params.toString()}` : "";
    return u.toString();
  } catch {
    return null;
  }
}

export interface HeadlineVariantInput {
  id: string;
  storyId?: string | null;
  sourceId: string;
  title: string;
  excerpt?: string | null;
  url?: string | null;
  canonicalUrl?: string | null;
  articleId?: string | null;
  contentHash?: string | null;
  publishedAt?: string | null;
  firstSeenAt?: string | null;
  lastSeenAt?: string | null;
  biasScore?: number | null;
}

export interface HeadlineVariantRecord {
  id: string;
  storyId: string | null;
  sourceId: string;
  title: string;
  excerpt: string | null;
  url: string | null;
  canonicalUrl: string | null;
  articleId: string | null;
  contentHash: string | null;
  publishedAt: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  biasScore: number | null;
  similarityToPrimary: number;
  matchedBy: "canonical_url" | "article_id" | "body_hash" | "fuzzy_headline_lede";
}

export interface HeadlineVariantGroup {
  groupId: string;
  matchedBy: HeadlineVariantRecord["matchedBy"];
  confidence: number;
  primaryId: string;
  variantCount: number;
  headlines: string[];
  variants: HeadlineVariantRecord[];
  sourceIds: string[];
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  biasDrift: { minBias: number; maxBias: number; drift: number } | null;
  collapsed: boolean;
}

export interface HeadlineVariantReport {
  version: string;
  generatedAt: string;
  threshold: number;
  maxWindowHours: number;
  totalItems: number;
  totalGroups: number;
  collapsedGroups: number;
  collapsedItems: number;
  groups: HeadlineVariantGroup[];
  notes: string[];
}

export function headlineLedgerSimilarity(a: HeadlineVariantInput, b: HeadlineVariantInput): number {
  const ta = new Set(contentTokens(`${a.title ?? ""} ${a.excerpt ?? ""}`));
  const tb = new Set(contentTokens(`${b.title ?? ""} ${b.excerpt ?? ""}`));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return Math.round((inter / (ta.size + tb.size - inter)) * 1000) / 1000;
}

function variantTime(v: HeadlineVariantInput): number {
  const raw = v.firstSeenAt ?? v.publishedAt ?? v.lastSeenAt;
  const t = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(t) ? t : NaN;
}

function toRecord(v: HeadlineVariantInput, similarity: number, matchedBy: HeadlineVariantRecord["matchedBy"], canonicalUrl: string | null): HeadlineVariantRecord {
  return {
    id: v.id,
    storyId: v.storyId ?? null,
    sourceId: v.sourceId,
    title: v.title,
    excerpt: v.excerpt ?? null,
    url: v.url ?? null,
    canonicalUrl,
    articleId: v.articleId ?? null,
    contentHash: v.contentHash ?? null,
    publishedAt: v.publishedAt ?? null,
    firstSeenAt: v.firstSeenAt ?? v.publishedAt ?? null,
    lastSeenAt: v.lastSeenAt ?? v.publishedAt ?? v.firstSeenAt ?? null,
    biasScore: typeof v.biasScore === "number" && Number.isFinite(v.biasScore) ? v.biasScore : null,
    similarityToPrimary: Math.round(similarity * 1000) / 1000,
    matchedBy,
  };
}

/**
 * Group major headline variants of the same article:
 * 1. exact canonical URL / page article ID / body content hash match first (confidence 1);
 * 2. otherwise fuzzy headline+lede Jaccard similarity >= threshold within the same source and
 *    maxWindowHours (default 72h), so two genuinely different articles from one outlet never merge.
 * Keeps every variant headline with first/last seen and optional bias drift for analysis.
 */
export function groupHeadlineVariants(
  items: HeadlineVariantInput[],
  opts: { threshold?: number; maxWindowHours?: number; now?: Date; generatedAt?: string } = {},
): HeadlineVariantReport {
  const threshold = Math.max(0.1, Math.min(1, Number(opts.threshold ?? HEADLINE_VARIANT_DEFAULT_THRESHOLD) || HEADLINE_VARIANT_DEFAULT_THRESHOLD));
  const maxWindowHours = Math.max(0, Math.min(24 * 60, Number(opts.maxWindowHours ?? HEADLINE_VARIANT_DEFAULT_MAX_WINDOW_HOURS) || HEADLINE_VARIANT_DEFAULT_MAX_WINDOW_HOURS));
  const now = opts.now ?? new Date();
  const maxWindowMs = maxWindowHours * 3600_000;
  const clean = (items ?? []).filter((v) => v && typeof v.id === "string" && typeof v.title === "string" && v.title.trim());
  const sorted = clean.slice().sort((a, b) => {
    const ta = variantTime(a);
    const tb = variantTime(b);
    const av = Number.isFinite(ta) ? ta : Infinity;
    const bv = Number.isFinite(tb) ? tb : Infinity;
    return av - bv || a.id.localeCompare(b.id);
  });
  type WorkGroup = { primary: HeadlineVariantInput; records: HeadlineVariantRecord[]; keys: Set<string>; urls: Set<string>; articleIds: Set<string>; hashes: Set<string>; sourceId: string; matchReasons: Set<HeadlineVariantRecord["matchedBy"]>; maxSim: number };
  const groups: WorkGroup[] = [];
  const urlIndex = new Map<string, number>();
  const articleIndex = new Map<string, number>();
  const hashIndex = new Map<string, number>();
  for (const item of sorted) {
    const canonical = normaliseArticleUrl(item.canonicalUrl ?? item.url ?? null);
    const articleId = item.articleId?.trim() || null;
    const contentHash = item.contentHash?.trim() || null;
    let target: number | undefined;
    let matchedBy: HeadlineVariantRecord["matchedBy"] = "fuzzy_headline_lede";
    let similarity = 1;
    if (canonical && urlIndex.has(canonical)) {
      target = urlIndex.get(canonical);
      matchedBy = "canonical_url";
    } else if (articleId && articleIndex.has(articleId)) {
      target = articleIndex.get(articleId);
      matchedBy = "article_id";
    } else if (contentHash && hashIndex.has(contentHash)) {
      target = hashIndex.get(contentHash);
      matchedBy = "body_hash";
    } else {
      // Fuzzy: same source, near in time, headline+lede similarity >= threshold.
      let best: { idx: number; sim: number } | null = null;
      const t = variantTime(item);
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        if (g.sourceId !== item.sourceId) continue;
        if (Number.isFinite(t)) {
          const gt = variantTime(g.primary);
          if (Number.isFinite(gt) && Math.abs(t - gt) > maxWindowMs) continue;
        }
        const sim = headlineLedgerSimilarity(g.primary, item);
        if (sim >= threshold && (!best || sim > best.sim)) best = { idx: gi, sim };
      }
      if (best) {
        target = best.idx;
        matchedBy = "fuzzy_headline_lede";
        similarity = best.sim;
      }
    }
    if (target === undefined) {
      const record = toRecord(item, 1, "canonical_url", canonical);
      record.matchedBy = canonical ? "canonical_url" : articleId ? "article_id" : contentHash ? "body_hash" : "fuzzy_headline_lede";
      if (!canonical && !articleId && !contentHash) record.similarityToPrimary = 1;
      const keys = new Set<string>();
      const g: WorkGroup = {
        primary: item,
        records: [{ ...record, matchedBy: record.matchedBy, similarityToPrimary: 1 }],
        keys,
        urls: new Set(canonical ? [canonical] : []),
        articleIds: new Set(articleId ? [articleId] : []),
        hashes: new Set(contentHash ? [contentHash] : []),
        sourceId: item.sourceId,
        matchReasons: new Set(),
        maxSim: 1,
      };
      const idx = groups.length;
      groups.push(g);
      if (canonical) urlIndex.set(canonical, idx);
      if (articleId) articleIndex.set(articleId, idx);
      if (contentHash) hashIndex.set(contentHash, idx);
    } else {
      const g = groups[target];
      const rec = toRecord(item, similarity, matchedBy, canonical);
      g.records.push(rec);
      if (canonical) { g.urls.add(canonical); urlIndex.set(canonical, target); }
      if (articleId) { g.articleIds.add(articleId); articleIndex.set(articleId, target); }
      if (contentHash) { g.hashes.add(contentHash); hashIndex.set(contentHash, target); }
      g.matchReasons.add(matchedBy);
      g.maxSim = Math.max(g.maxSim, similarity);
    }
  }
  const outGroups: HeadlineVariantGroup[] = groups.map((g) => {
    const variantIdsSorted = g.records.map((r) => r.id).sort();
    const groupId = `hv_${hashText64(JSON.stringify({ sourceId: g.sourceId, variantIds: variantIdsSorted })).slice(0, 16)}`;
    const times = g.records.flatMap((r) => [r.firstSeenAt, r.lastSeenAt]).filter((t): t is string => Boolean(t && Number.isFinite(Date.parse(t)))).sort();
    const biases = g.records.map((r) => r.biasScore).filter((n): n is number => typeof n === "number" && Number.isFinite(n));
    const biasDrift = biases.length >= 2 ? { minBias: Math.min(...biases), maxBias: Math.max(...biases), drift: Math.round((Math.max(...biases) - Math.min(...biases)) * 100) / 100 } : null;
    const matchedBy: HeadlineVariantRecord["matchedBy"] = g.matchReasons.has("canonical_url") ? "canonical_url" : g.matchReasons.has("article_id") ? "article_id" : g.matchReasons.has("body_hash") ? "body_hash" : g.matchReasons.has("fuzzy_headline_lede") ? "fuzzy_headline_lede" : g.records[0].matchedBy;
    const conf = matchedBy === "fuzzy_headline_lede" ? Math.round(g.maxSim * 1000) / 1000 : 1;
    return {
      groupId,
      matchedBy,
      confidence: conf,
      primaryId: g.records[0].id,
      variantCount: g.records.length,
      headlines: g.records.map((r) => r.title),
      variants: g.records,
      sourceIds: [...new Set(g.records.map((r) => r.sourceId))],
      firstSeenAt: times[0] ?? null,
      lastSeenAt: times[times.length - 1] ?? null,
      biasDrift,
      collapsed: g.records.length > 1,
    };
  });
  const collapsedGroups = outGroups.filter((g) => g.collapsed);
  return {
    version: HEADLINE_VARIANT_VERSION,
    generatedAt: opts.generatedAt ?? now.toISOString(),
    threshold,
    maxWindowHours,
    totalItems: clean.length,
    totalGroups: outGroups.length,
    collapsedGroups: collapsedGroups.length,
    collapsedItems: clean.length - outGroups.length,
    groups: outGroups,
    notes: [
      "Canonical URL, page article ID and body content hash matches take priority; fuzzy headline+lede similarity only merges same-source items inside the time window.",
      "Every variant headline is retained with first/last seen timestamps (and bias drift when scores exist); variant groups are deterministic and can be re-run idempotently.",
      "Two different articles from one outlet with low headline/lede similarity remain separate groups.",
    ],
  };
}
