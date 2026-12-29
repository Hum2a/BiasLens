/** Fact-check source registry + ClaimReview structured-data ingestion (PRJ-5660, PRJ-5661). */
import { z } from "zod";
import { hashText64 } from "./memeDedupe";
import type { VerdictCategory } from "./verdictTaxonomy";

export const FACT_CHECK_REGISTRY_VERSION = "fact-check-registry-v1";
export const CLAIM_REVIEW_VERSION = "claim-review-v1";
export const FACT_CHECK_REVIEW_MAX_AGE_DAYS = 365;

export const FACT_CHECK_TRUST_CRITERIA = [
  { id: "methodology_public", label: "Public methodology", weight: 20, requirement: "Public description of how claims/ratings are checked." },
  { id: "corrections_policy", label: "Corrections policy", weight: 20, requirement: "Published corrections/retraction policy." },
  { id: "funding_disclosed", label: "Funding disclosed", weight: 20, requirement: "Ownership/funding disclosed publicly." },
  { id: "nonpartisan_governance", label: "Nonpartisan governance", weight: 20, requirement: "Editorial independence/nonpartisan governance stated." },
  { id: "claim_review_published", label: "ClaimReview availability", weight: 20, requirement: "Publishes ClaimReview structured data or documented equivalent feed." },
] as const;
export type FactCheckCriterionId = (typeof FACT_CHECK_TRUST_CRITERIA)[number]["id"];

export const FactCheckSourceSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().min(1).max(120),
  homepage: z.string().url(),
  methodologyUrl: z.string().url(),
  scope: z.array(z.string().min(1).max(60)).min(1),
  claimReviewAvailability: z.enum(["yes", "no", "partial", "unknown"]),
  reviewDate: z.string().datetime(),
  reviewedBy: z.string().min(1).max(120),
  criteria: z.object({
    methodology_public: z.boolean(),
    corrections_policy: z.boolean(),
    funding_disclosed: z.boolean(),
    nonpartisan_governance: z.boolean(),
    claim_review_published: z.boolean(),
  }),
  enabled: z.boolean(),
  notes: z.string().max(500).optional(),
});
export type FactCheckSource = z.infer<typeof FactCheckSourceSchema>;

const REVIEW_DATE = "2026-12-01T00:00:00.000Z";
const ALL_CRITERIA = { methodology_public: true, corrections_policy: true, funding_disclosed: true, nonpartisan_governance: true, claim_review_published: true };

/** Seed registry: all entries carry explicit criteria + review dates. Verify live URLs/ToS before production ingestion. */
export const FACT_CHECK_SOURCES_SEED: FactCheckSource[] = [
  { id: "full-fact", name: "Full Fact", homepage: "https://fullfact.org/", methodologyUrl: "https://fullfact.org/about/our-approach/", scope: ["GB", "politics", "health", "immigration"], claimReviewAvailability: "yes", reviewDate: REVIEW_DATE, reviewedBy: "biaslens-seed", criteria: ALL_CRITERIA, enabled: true, notes: "UK-focused; seed metadata requires live ToS/robots verification." },
  { id: "reuters-fact-check", name: "Reuters Fact Check", homepage: "https://www.reuters.com/fact-check/", methodologyUrl: "https://www.reuters.com/about-us/trust-principles/", scope: ["GLOBAL", "politics", "health", "technology"], claimReviewAvailability: "yes", reviewDate: REVIEW_DATE, reviewedBy: "biaslens-seed", criteria: ALL_CRITERIA, enabled: true, notes: "Wire fact-check desk; metadata-only ingestion, no scraping." },
  { id: "ap-fact-check", name: "AP Fact Check", homepage: "https://apnews.com/hub/ap-fact-check", methodologyUrl: "https://www.ap.org/about/news-values-and-principles/", scope: ["GLOBAL", "US", "politics", "science"], claimReviewAvailability: "yes", reviewDate: REVIEW_DATE, reviewedBy: "biaslens-seed", criteria: ALL_CRITERIA, enabled: true, notes: "AP News Values & Principles; seed metadata only." },
  { id: "afp-fact-check", name: "AFP Fact Check", homepage: "https://factcheck.afp.com/", methodologyUrl: "https://www.afp.com/en/agency/about/afp-editorial-standards", scope: ["GLOBAL", "politics", "health", "technology"], claimReviewAvailability: "yes", reviewDate: REVIEW_DATE, reviewedBy: "biaslens-seed", criteria: ALL_CRITERIA, enabled: true, notes: "Multilingual network; metadata-only, respect robots/ToS." },
  { id: "snopes", name: "Snopes", homepage: "https://www.snopes.com/", methodologyUrl: "https://www.snopes.com/about-snopes/", scope: ["GLOBAL", "US", "culture", "health", "politics"], claimReviewAvailability: "yes", reviewDate: REVIEW_DATE, reviewedBy: "biaslens-seed", criteria: ALL_CRITERIA, enabled: true, notes: "Seed metadata; verify terms before enabling live ingestion." },
  { id: "politifact", name: "PolitiFact", homepage: "https://www.politifact.com/", methodologyUrl: "https://www.politifact.com/about/our-process/", scope: ["US", "politics", "economy"], claimReviewAvailability: "yes", reviewDate: REVIEW_DATE, reviewedBy: "biaslens-seed", criteria: ALL_CRITERIA, enabled: true, notes: "Poynter institute; seed metadata only." },
  { id: "factcheck-org", name: "FactCheck.org", homepage: "https://www.factcheck.org/", methodologyUrl: "https://www.factcheck.org/our-process/", scope: ["US", "politics", "health", "science"], claimReviewAvailability: "yes", reviewDate: REVIEW_DATE, reviewedBy: "biaslens-seed", criteria: ALL_CRITERIA, enabled: true, notes: "Annenberg Public Policy Center; seed metadata only." },
];

export interface FactCheckSourceAssessment {
  sourceId: string;
  valid: boolean;
  errors: string[];
  warnings: string[];
  trustScore: number;
  trustStatus: "verified" | "needs_review" | "unverified";
  reviewAgeDays: number | null;
  reviewStale: boolean;
  canPublishVerdict: boolean;
  criteria: { id: FactCheckCriterionId; label: string; passed: boolean; weight: number }[];
}

export function assessFactCheckSource(source: FactCheckSource, now: Date = new Date()): FactCheckSourceAssessment {
  const errors: string[] = [];
  const warnings: string[] = [];
  const parsed = FactCheckSourceSchema.safeParse(source);
  if (!parsed.success) errors.push(...parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  const reviewMs = Date.parse(source.reviewDate);
  const reviewAgeDays = Number.isFinite(reviewMs) ? Math.max(0, Math.round(((now.getTime() - reviewMs) / 86_400_000) * 100) / 100) : null;
  if (reviewAgeDays === null) errors.push("reviewDate invalid");
  const reviewStale = reviewAgeDays !== null && reviewAgeDays > FACT_CHECK_REVIEW_MAX_AGE_DAYS;
  if (reviewStale) warnings.push(`review older than ${FACT_CHECK_REVIEW_MAX_AGE_DAYS} days`);
  const criteria = FACT_CHECK_TRUST_CRITERIA.map((c) => ({ id: c.id, label: c.label, passed: Boolean(source.criteria?.[c.id]), weight: c.weight }));
  const missing = criteria.filter((c) => !c.passed).map((c) => c.id);
  for (const id of missing) errors.push(`missing criterion: ${id}`);
  if (source.claimReviewAvailability === "no") warnings.push("ClaimReview availability is no");
  if (source.claimReviewAvailability === "unknown") warnings.push("ClaimReview availability unknown");
  if (!source.methodologyUrl) errors.push("methodologyUrl required");
  if (!source.scope || source.scope.length === 0) errors.push("scope required");
  const trustScore = Math.round(criteria.reduce((s, c) => s + (c.passed ? c.weight : 0), 0));
  const trustStatus = errors.length === 0 && !reviewStale ? "verified" : reviewStale && missing.length === 0 ? "needs_review" : "unverified";
  return {
    sourceId: source.id,
    valid: errors.length === 0,
    errors,
    warnings,
    trustScore,
    trustStatus,
    reviewAgeDays,
    reviewStale,
    canPublishVerdict: source.enabled && errors.length === 0 && reviewAgeDays !== null && !reviewStale,
    criteria,
  };
}

export interface FactCheckRegistryReport {
  version: string;
  generatedAt: string;
  registryVersion: string;
  sources: (FactCheckSource & { assessment: FactCheckSourceAssessment })[];
  summary: { total: number; enabled: number; verified: number; needsReview: number; unverified: number };
  criteria: typeof FACT_CHECK_TRUST_CRITERIA;
  notes: string[];
}

export function buildFactCheckRegistryReport(sources: FactCheckSource[], now: Date = new Date()): FactCheckRegistryReport {
  const assessed = sources.map((s) => ({ ...s, assessment: assessFactCheckSource(s, now) }));
  return {
    version: FACT_CHECK_REGISTRY_VERSION,
    generatedAt: now.toISOString(),
    registryVersion: FACT_CHECK_REGISTRY_VERSION,
    sources: assessed,
    summary: {
      total: assessed.length,
      enabled: assessed.filter((s) => s.enabled).length,
      verified: assessed.filter((s) => s.assessment.trustStatus === "verified").length,
      needsReview: assessed.filter((s) => s.assessment.trustStatus === "needs_review").length,
      unverified: assessed.filter((s) => s.assessment.trustStatus === "unverified").length,
    },
    criteria: FACT_CHECK_TRUST_CRITERIA,
    notes: [
      "Unregistered, disabled, stale-review or missing-criteria fact-check sources cannot publish verdict labels.",
      "Seed registry metadata (URLs/scope/availability) is provisional and must be live-verified for ToS/robots before production ingestion; no full article scraping.",
    ],
  };
}

export function findFactCheckSource(id: string, sources: FactCheckSource[] = FACT_CHECK_SOURCES_SEED): FactCheckSource | undefined {
  return sources.find((s) => s.id === id);
}

// ---------------- ClaimReview ingestion (PRJ-5661) ----------------

export const ClaimReviewRecordSchema = z.object({
  version: z.literal(CLAIM_REVIEW_VERSION),
  reviewId: z.string().regex(/^cr_[a-z0-9]+$/),
  recordId: z.string().regex(/^crv_[0-9]+_[a-z0-9]+$/),
  logicalVersion: z.number().int().min(1),
  sourceId: z.string(),
  sourceName: z.string(),
  url: z.string().url(),
  claimReviewed: z.string().min(1).max(1000),
  originalRating: z.string().min(1).max(200),
  normalizedVerdict: z.enum(["supported", "disputed", "false", "unverified", "missing_context", "corrected", "retracted", "satire"]),
  ratingRule: z.string(),
  ratingConfidence: z.number().min(0).max(1),
  reviewDate: z.string().datetime().nullable(),
  publisherName: z.string().nullable(),
  itemReviewedName: z.string().nullable(),
  claimUrl: z.string().url().nullable(),
  provenance: z.object({ version: z.string(), sourceId: z.string(), fetchedAt: z.string().datetime(), contentHash: z.string() }),
  supersedes: z.string().nullable(),
  fetchedAt: z.string().datetime(),
});
export type ClaimReviewRecord = z.infer<typeof ClaimReviewRecordSchema>;

export interface ClaimReviewRatingMapping {
  category: VerdictCategory;
  rule: string;
  confidence: number;
}

/** Map an external ClaimReview rating string to one internal verdict taxonomy category. */
export function mapClaimReviewRating(originalRating: string): ClaimReviewRatingMapping {
  const r = String(originalRating ?? "").trim().toLowerCase();
  const has = (...terms: string[]) => terms.some((t) => r.includes(t));
  if (has("satire", "parody", "humour", "humor")) return { category: "satire", rule: "rating:satire_or_parody", confidence: 0.95 };
  if (has("retracted", "withdrawn")) return { category: "retracted", rule: "rating:retracted", confidence: 0.95 };
  if (has("corrected", "correction", "updated")) return { category: "corrected", rule: "rating:corrected", confidence: 0.85 };
  if (has("missing context", "needs context", "out of context", "misleading", "incomplete")) return { category: "missing_context", rule: "rating:missing_context_or_misleading", confidence: 0.85 };
  if (has("unproven", "unverified", "unsupported", "no verdict", "unknown")) return { category: "unverified", rule: "rating:unverified_or_unproven", confidence: 0.7 };
  if (has("mostly false", "partly false", "partly true", "half true", "half-true", "mixed", "mixture", "disputed", "questionable", "doubtful", "misrepresent")) return { category: "disputed", rule: "rating:disputed_or_mixed", confidence: 0.75 };
  if (has("not true", "false", "fake", "fabricated", "incorrect", "wrong", "hoax", "scam", "untrue", "no evidence", "baseless")) return { category: "false", rule: "rating:false_or_fabricated", confidence: 0.9 };
  if (has("mostly true", "true", "correct", "accurate", "verified", "supported", "legit", "confirmed")) return { category: "supported", rule: "rating:supported_or_true", confidence: 0.85 };
  return { category: "unverified", rule: "rating:unmapped_default_unverified", confidence: 0.4 };
}

function normaliseDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const t = Date.parse(raw.trim());
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function textOf(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (Array.isArray(v)) {
    for (const x of v) {
      const t = textOf(x);
      if (t) return t;
    }
    return null;
  }
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return textOf(o.name) ?? textOf(o["@value"]) ?? textOf(o.url) ?? null;
  }
  return null;
}

function urlOf(v: unknown): string | null {
  const s = textOf(v);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function extractClaimReviewNodes(raw: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const visit = (v: unknown) => {
    if (!v) return;
    if (Array.isArray(v)) {
      for (const x of v) visit(x);
      return;
    }
    if (typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    const type = o["@type"];
    const types = Array.isArray(type) ? type.map(String) : [String(type ?? "")];
    if (types.some((t) => t.toLowerCase() === "claimreview")) out.push(o);
    if (o["@graph"]) visit(o["@graph"]);
  };
  visit(raw);
  return out;
}

export interface ClaimReviewIngestResult {
  outcome: "created" | "versioned" | "duplicate" | "rejected";
  record: ClaimReviewRecord | null;
  reasons: string[];
}

export interface ClaimReviewIngestReport {
  version: string;
  sourceId: string;
  fetchedAt: string;
  sourceAssessment: FactCheckSourceAssessment | null;
  nodesFound: number;
  created: number;
  versioned: number;
  duplicates: number;
  rejected: number;
  results: ClaimReviewIngestResult[];
  notes: string[];
}

/**
 * Pure ClaimReview plan: normalise JSON-LD ClaimReview nodes from a registered source, map ratings to the
 * internal verdict taxonomy, skip exact duplicates and version changed reviews instead of duplicating them.
 * Unregistered/disabled/stale sources cannot publish labels (all nodes rejected).
 */
export function planClaimReviewIngest(input: {
  sourceId: string;
  raw: unknown;
  existing?: ClaimReviewRecord[];
  sources?: FactCheckSource[];
  now?: Date;
  fetchedAt?: Date;
}): ClaimReviewIngestReport {
  const now = input.now ?? new Date();
  const fetchedAt = (input.fetchedAt ?? now).toISOString();
  const sources = input.sources ?? FACT_CHECK_SOURCES_SEED;
  const source = findFactCheckSource(input.sourceId, sources);
  const assessment = source ? assessFactCheckSource(source, now) : null;
  const nodes = extractClaimReviewNodes(input.raw);
  const existing = input.existing ?? [];
  const results: ClaimReviewIngestResult[] = [];
  const notes: string[] = [];
  if (!source) {
    for (let i = 0; i < Math.max(1, nodes.length); i++) results.push({ outcome: "rejected", record: null, reasons: ["unregistered_fact_check_source"] });
    return { version: CLAIM_REVIEW_VERSION, sourceId: input.sourceId, fetchedAt, sourceAssessment: null, nodesFound: nodes.length, created: 0, versioned: 0, duplicates: 0, rejected: results.length, results, notes: ["Unregistered verdict sources cannot publish labels."] };
  }
  if (!assessment || !assessment.canPublishVerdict) {
    const reasons = ["source_not_authorized_to_publish_verdict", ...(assessment?.errors ?? []), ...(assessment?.warnings ?? [])];
    for (let i = 0; i < Math.max(1, nodes.length); i++) results.push({ outcome: "rejected", record: null, reasons });
    return { version: CLAIM_REVIEW_VERSION, sourceId: source.id, fetchedAt, sourceAssessment: assessment, nodesFound: nodes.length, created: 0, versioned: 0, duplicates: 0, rejected: results.length, results, notes: ["Disabled/stale/unverified fact-check source cannot publish verdict labels."] };
  }
  for (const node of nodes) {
    const reasons: string[] = [];
    const url = urlOf(node.url ?? node["@id"]);
    const claimReviewed = textOf(node.claimReviewed);
    const ratingObj = node.reviewRating && typeof node.reviewRating === "object" ? (node.reviewRating as Record<string, unknown>) : null;
    const originalRating = textOf(ratingObj?.ratingValue ?? node.reviewRating);
    if (!url) reasons.push("missing_or_invalid_url");
    if (!claimReviewed) reasons.push("missing_claimReviewed");
    if (!originalRating) reasons.push("missing_ratingValue");
    if (reasons.length > 0 || !url || !claimReviewed || !originalRating) {
      results.push({ outcome: "rejected", record: null, reasons });
      continue;
    }
    const mapping = mapClaimReviewRating(originalRating);
    const key = hashText64(`${source.id}|${url}`).slice(0, 16);
    const reviewId = `cr_${key}`;
    const contentFingerprint = hashText64(JSON.stringify({ url, claimReviewed, originalRating, verdict: mapping.category, reviewDate: normaliseDate(node.reviewDate ?? node.datePublished) })).slice(0, 32);
    const prior = existing.filter((r) => r.reviewId === reviewId);
    const latest = prior.slice().sort((a, b) => b.logicalVersion - a.logicalVersion)[0];
    if (latest && latest.provenance.contentHash === contentFingerprint) {
      results.push({ outcome: "duplicate", record: null, reasons: ["duplicate_review_noop"] });
      continue;
    }
    const logicalVersion = latest ? latest.logicalVersion + 1 : 1;
    const itemReviewed = node.itemReviewed && typeof node.itemReviewed === "object" ? (node.itemReviewed as Record<string, unknown>) : null;
    const author = node.author && typeof node.author === "object" ? (node.author as Record<string, unknown>) : null;
    const record: ClaimReviewRecord = {
      version: CLAIM_REVIEW_VERSION,
      reviewId,
      recordId: `crv_${logicalVersion}_${key}`,
      logicalVersion,
      sourceId: source.id,
      sourceName: source.name,
      url,
      claimReviewed: claimReviewed.slice(0, 1000),
      originalRating: originalRating.slice(0, 200),
      normalizedVerdict: mapping.category,
      ratingRule: mapping.rule,
      ratingConfidence: mapping.confidence,
      reviewDate: normaliseDate(node.reviewDate ?? node.datePublished),
      publisherName: textOf(author?.name) ?? textOf(node.publisher),
      itemReviewedName: textOf(itemReviewed?.name) ?? textOf(node.itemReviewed),
      claimUrl: urlOf(itemReviewed?.url ?? itemReviewed?.sameAs),
      provenance: { version: CLAIM_REVIEW_VERSION, sourceId: source.id, fetchedAt, contentHash: contentFingerprint },
      supersedes: latest ? latest.recordId : null,
      fetchedAt,
    };
    results.push({ outcome: latest ? "versioned" : "created", record, reasons: [] });
  }
  const created = results.filter((r) => r.outcome === "created").length;
  const versioned = results.filter((r) => r.outcome === "versioned").length;
  const duplicates = results.filter((r) => r.outcome === "duplicate").length;
  const rejected = results.filter((r) => r.outcome === "rejected").length;
  if (created) notes.push("New ClaimReview records normalised to internal verdict taxonomy; original rating text and URL retained.");
  if (versioned) notes.push("Changed reviews versioned with `supersedes`; prior versions retained.");
  if (duplicates) notes.push("Exact duplicate reviews ignored (no-op).");
  if (nodes.length === 0) notes.push("No ClaimReview JSON-LD nodes found in payload.");
  return { version: CLAIM_REVIEW_VERSION, sourceId: source.id, fetchedAt, sourceAssessment: assessment, nodesFound: nodes.length, created, versioned, duplicates, rejected, results, notes };
}

export function latestClaimReviews(records: ClaimReviewRecord[]): ClaimReviewRecord[] {
  const byReview = new Map<string, ClaimReviewRecord>();
  for (const r of records) {
    const cur = byReview.get(r.reviewId);
    if (!cur || r.logicalVersion > cur.logicalVersion) byReview.set(r.reviewId, r);
  }
  return [...byReview.values()].sort((a, b) => (b.reviewDate ?? "").localeCompare(a.reviewDate ?? "") || b.fetchedAt.localeCompare(a.fetchedAt) || a.reviewId.localeCompare(b.reviewId));
}
