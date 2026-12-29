import type { FeedItem, ImageRights, LicenceStatus } from "@biaslens/shared";

/**
 * Third-party news API adapter contract + ADR data (PRJ-6073).
 * Decision: direct feeds + open datasets (A+B) first; commercial APIs (C) stay disabled until
 * written licence, attribution/cache/redistribution constraints and explicit paid approval exist.
 */
export const NEWS_PROVIDER_VERSION = "news-provider-adapter-v1";

export type NewsProviderOption = "A" | "B" | "C";

export interface NewsProviderOptionSummary {
  id: NewsProviderOption;
  name: string;
  examples: string;
  licence: string;
  cost: string;
  pros: string[];
  cons: string[];
  selected: boolean;
}

export const NEWS_PROVIDER_ADR = {
  version: NEWS_PROVIDER_VERSION,
  decision: "A_direct_plus_B_open",
  summary: "Use direct publisher feeds/APIs (A) and open datasets such as GDELT (B) first; any commercial news API (C) requires written licence, provider policy validation and explicit paid approval before enabling.",
  options: [
    {
      id: "A",
      name: "Direct sources (RSS/Atom/sitemaps/official APIs)",
      examples: "Publisher feeds, Guardian Open Platform, NYT API",
      licence: "Per-source registry licence/ToS/robots record",
      cost: "$0 first; official API keys on free tiers where permitted",
      pros: ["Attribution/provenance strongest", "No aggregator redistribution limits", "Registry already enforces rights"],
      cons: ["More adapters to maintain", "Coverage gaps for outlets without feeds"],
      selected: true,
    },
    {
      id: "B",
      name: "Open datasets",
      examples: "GDELT DOC/GKG",
      licence: "Open dataset terms with attribution",
      cost: "$0",
      pros: ["Broad discovery/coverage gap fill", "Free, batch-friendly"],
      cons: ["Noisy dedupe/entity resolution", "Metadata/attribution must be preserved"],
      selected: true,
    },
    {
      id: "C",
      name: "Commercial news API aggregators",
      examples: "NewsAPI.org, Currents, Mediastack (evaluation only)",
      licence: "Contract-dependent; redistribution of full text/images usually restricted",
      cost: "Paid tiers / quota caps; requires approval under $0 spend policy",
      pros: ["Coverage breadth", "Uniform schema"],
      cons: ["Cost and quota limits", "Attribution/caching/redistribution restrictions", "Cannot assume paid approval"],
      selected: false,
    },
  ] as NewsProviderOptionSummary[],
  selectedOptions: ["A", "B"] as NewsProviderOption[],
  commercialPolicy: {
    enabledByDefault: false,
    requiresWrittenLicence: true,
    requiresPaidApproval: true,
    fullTextRedistribution: false,
    imageRedistributionDefault: false,
    maxCacheHoursWithoutExplicitGrant: 24,
  },
  reviewTrigger: "Revisit option C only when coverage gaps persist and Humza approves a paid provider budget/licence.",
} as const;

export interface NewsProviderPolicy {
  providerId: string;
  name: string;
  option: NewsProviderOption;
  enabled: boolean;
  licenceStatus: LicenceStatus;
  tosUrl?: string;
  requiresPaidApproval: boolean;
  paidApprovalGranted: boolean;
  costPer1kRequestsUsd: number;
  monthlyBudgetUsd: number;
  cache: { allowed: boolean; maxTtlMinutes: number; storeRaw: boolean };
  attribution: { required: boolean; text: string };
  imageRights: ImageRights;
  redistribution: {
    allowHeadline: boolean;
    allowLink: boolean;
    allowExcerpt: boolean;
    maxExcerptChars: number;
    allowImages: boolean;
    allowFullText: boolean;
  };
}

const DIRECT_POLICY: NewsProviderPolicy = {
  providerId: "direct_feeds",
  name: "Direct publisher feeds/APIs",
  option: "A",
  enabled: true,
  licenceStatus: "open_feed",
  requiresPaidApproval: false,
  paidApprovalGranted: false,
  costPer1kRequestsUsd: 0,
  monthlyBudgetUsd: 0,
  cache: { allowed: true, maxTtlMinutes: 15, storeRaw: true },
  attribution: { required: true, text: "Publisher attribution per source registry" },
  imageRights: "none",
  redistribution: { allowHeadline: true, allowLink: true, allowExcerpt: true, maxExcerptChars: 280, allowImages: false, allowFullText: false },
};

const OPEN_DATASET_POLICY: NewsProviderPolicy = {
  providerId: "gdelt_open",
  name: "GDELT open dataset",
  option: "B",
  enabled: true,
  licenceStatus: "api_free",
  tosUrl: "https://www.gdeltproject.org/about.html",
  requiresPaidApproval: false,
  paidApprovalGranted: false,
  costPer1kRequestsUsd: 0,
  monthlyBudgetUsd: 0,
  cache: { allowed: true, maxTtlMinutes: 240, storeRaw: true },
  attribution: { required: true, text: "GDELT Project" },
  imageRights: "none",
  redistribution: { allowHeadline: true, allowLink: true, allowExcerpt: true, maxExcerptChars: 160, allowImages: false, allowFullText: false },
};

const COMMERCIAL_POLICY: NewsProviderPolicy = {
  providerId: "commercial_news_api",
  name: "Commercial news API (evaluation placeholder)",
  option: "C",
  enabled: false,
  licenceStatus: "unknown",
  requiresPaidApproval: true,
  paidApprovalGranted: false,
  costPer1kRequestsUsd: 0.05,
  monthlyBudgetUsd: 0,
  cache: { allowed: false, maxTtlMinutes: 0, storeRaw: false },
  attribution: { required: true, text: "" },
  imageRights: "unknown",
  redistribution: { allowHeadline: false, allowLink: false, allowExcerpt: false, maxExcerptChars: 0, allowImages: false, allowFullText: false },
};

export const DEFAULT_NEWS_PROVIDER_POLICIES: NewsProviderPolicy[] = [DIRECT_POLICY, OPEN_DATASET_POLICY, COMMERCIAL_POLICY];

export function getDefaultProviderPolicy(providerId: string): NewsProviderPolicy | undefined {
  const p = DEFAULT_NEWS_PROVIDER_POLICIES.find((x) => x.providerId === providerId);
  return p ? clonePolicy(p) : undefined;
}

function clonePolicy(p: NewsProviderPolicy): NewsProviderPolicy {
  return { ...p, cache: { ...p.cache }, attribution: { ...p.attribution }, redistribution: { ...p.redistribution } };
}

export interface ProviderValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

/** Validate provider constraints; errors block the adapter from running/redistributing. */
export function validateProviderPolicy(policy: NewsProviderPolicy): ProviderValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (policy.redistribution.allowFullText) errors.push("full_text_redistribution_forbidden");
  if (policy.redistribution.maxExcerptChars > 280 || policy.redistribution.maxExcerptChars < 0) errors.push("excerpt_cap_out_of_range");
  if (policy.redistribution.allowExcerpt && policy.redistribution.maxExcerptChars === 0) errors.push("excerpt_enabled_with_zero_cap");
  if (!policy.redistribution.allowLink && policy.redistribution.allowHeadline) errors.push("headline_without_link_not_supported");
  if (policy.attribution.required && !policy.attribution.text.trim()) errors.push("attribution_text_missing");
  if (policy.option === "C" && policy.enabled && policy.licenceStatus === "unknown") errors.push("commercial_provider_licence_unknown");
  if (policy.requiresPaidApproval && policy.enabled && !policy.paidApprovalGranted) errors.push("paid_provider_approval_missing");
  if (policy.enabled && policy.option === "C" && policy.monthlyBudgetUsd <= 0 && policy.costPer1kRequestsUsd > 0) errors.push("paid_provider_budget_missing");
  if (policy.redistribution.allowImages && policy.imageRights !== "licensed" && policy.imageRights !== "owned" && policy.imageRights !== "cc0") errors.push("image_rights_not_licensed");
  if (!policy.cache.allowed && policy.cache.maxTtlMinutes > 0) errors.push("cache_ttl_set_while_cache_disabled");
  if (policy.cache.storeRaw && !policy.cache.allowed) errors.push("raw_cache_without_cache_permission");
  if (policy.licenceStatus === "unknown" && policy.enabled) errors.push("unknown_licence_cannot_enable");
  if ((policy.licenceStatus === "metadata_only" || policy.licenceStatus === "licensed_wire") && policy.redistribution.maxExcerptChars > 160) {
    errors.push("metadata_only_excerpt_exceeds_160");
  }
  if (policy.cache.allowed && policy.cache.maxTtlMinutes > 24 * 60) warnings.push("cache_ttl_over_24h_review");
  if (policy.imageRights !== "none") warnings.push(`image_rights_${policy.imageRights}_requires_licence_record`);
  if (policy.option === "C" && !policy.enabled) warnings.push("commercial_provider_disabled_by_default");
  return { ok: errors.length === 0, errors, warnings };
}

export class ProviderPolicyError extends Error {
  errors: string[];
  constructor(providerId: string, errors: string[]) {
    super(`News provider ${providerId} policy blocked: ${errors.join(", ")}`);
    this.name = "ProviderPolicyError";
    this.errors = errors;
  }
}

export interface RedistributionResult {
  version: string;
  providerId: string;
  items: FeedItem[];
  rawCount: number;
  dropped: number;
  droppedReasons: string[];
  excerptsTruncated: number;
  imagesStripped: number;
  attributionText: string;
}

/** Enforce provider redistribution rights on normalised feed items (never redistributes beyond config). */
export function enforceProviderRedistribution(items: FeedItem[], policy: NewsProviderPolicy): RedistributionResult {
  const validation = validateProviderPolicy(policy);
  if (!validation.ok) throw new ProviderPolicyError(policy.providerId, validation.errors);
  if (!policy.enabled) return { version: NEWS_PROVIDER_VERSION, providerId: policy.providerId, items: [], rawCount: items.length, dropped: items.length, droppedReasons: ["provider_disabled"], excerptsTruncated: 0, imagesStripped: 0, attributionText: policy.attribution.text };
  const out: FeedItem[] = [];
  let dropped = 0;
  let excerptsTruncated = 0;
  let imagesStripped = 0;
  const droppedReasons: string[] = [];
  const excerptCap = Math.min(policy.redistribution.maxExcerptChars, policy.licenceStatus === "metadata_only" || policy.licenceStatus === "licensed_wire" ? 160 : 280);
  const imagesAllowed = policy.redistribution.allowImages && (policy.imageRights === "licensed" || policy.imageRights === "owned" || policy.imageRights === "cc0");
  for (const item of items) {
    if (!policy.redistribution.allowLink || !item.url) {
      dropped++;
      droppedReasons.push("link_redistribution_not_allowed");
      continue;
    }
    let excerpt = item.excerpt ?? null;
    if (!policy.redistribution.allowExcerpt || excerptCap <= 0) {
      excerpt = null;
    } else if (excerpt && excerpt.length > excerptCap) {
      excerpt = excerpt.slice(0, excerptCap);
      excerptsTruncated++;
    }
    let image = item.image;
    if (image && !imagesAllowed) {
      image = undefined;
      imagesStripped++;
    }
    const next: FeedItem = {
      ...item,
      title: policy.redistribution.allowHeadline ? item.title : "",
      url: item.url,
      excerpt,
    };
    if (image) next.image = { ...image, rights: policy.imageRights, usableInMemes: policy.imageRights === "licensed" || policy.imageRights === "owned" || policy.imageRights === "cc0" };
    else delete next.image;
    out.push(next);
  }
  return { version: NEWS_PROVIDER_VERSION, providerId: policy.providerId, items: out, rawCount: items.length, dropped, droppedReasons, excerptsTruncated, imagesStripped, attributionText: policy.attribution.text };
}

export interface ProviderAdapterContract {
  version: string;
  providerId: string;
  policy: NewsProviderPolicy;
  /** Parse + enforce redistribution for a fixture/API payload; throws ProviderPolicyError for invalid policy. */
  fetch(payload: unknown): Promise<RedistributionResult & { fetchedAt: string }>;
}

/** Build a provider adapter with a fixture-safe parser; policy validation gates every fetch. */
export function createProviderAdapter(policy: NewsProviderPolicy, opts: { parse: (payload: unknown) => FeedItem[]; now?: () => Date }): ProviderAdapterContract {
  const clone = clonePolicy(policy);
  const validation = validateProviderPolicy(clone);
  if (!validation.ok) throw new ProviderPolicyError(clone.providerId, validation.errors);
  return {
    version: NEWS_PROVIDER_VERSION,
    providerId: clone.providerId,
    policy: clone,
    async fetch(payload: unknown) {
      const current = validateProviderPolicy(clone);
      if (!current.ok) throw new ProviderPolicyError(clone.providerId, current.errors);
      const raw = opts.parse(payload);
      const enforced = enforceProviderRedistribution(raw, clone);
      return { ...enforced, fetchedAt: (opts.now?.() ?? new Date()).toISOString() };
    },
  };
}
