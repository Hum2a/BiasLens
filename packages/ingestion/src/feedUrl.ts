/**
 * Feed URL canonicalisation and redirect tracking helpers (PRJ-5505).
 * Pure functions: normalise safe, reversible URL differences without changing path semantics.
 */

export const FEED_URL_TRACKING_PARAMS = [
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "yclid",
] as const;

export interface FeedUrlCanonicalisation {
  raw: string;
  canonicalUrl: string;
  changed: boolean;
  reasons: string[];
}

/** Redact secret-looking query parameter values from a URL before storing/logging it (API keys must never leak). */
export function redactUrlSecrets(raw: string): string {
  try {
    const u = new URL(raw);
    let changed = false;
    for (const key of [...u.searchParams.keys()]) {
      if (/^(api[-_]?key|key|token|access_token|refresh_token|secret|client_secret|password|passwd|auth)$/i.test(key)) {
        if (u.searchParams.get(key) !== "REDACTED") {
          u.searchParams.set(key, "REDACTED");
          changed = true;
        }
      }
    }
    return changed ? u.toString() : u.toString();
  } catch {
    return raw;
  }
}

export const FEED_URL_AUDIT_VERSION = "feed-url-audit-v1";

export interface FeedUrlAuditItem {
  feedId: string;
  enabled: boolean;
  url: string;
  canonicalUrl: string;
  changed: boolean;
  reasons: string[];
}

export interface FeedUrlAuditReport {
  version: string;
  summary: { total: number; nonCanonical: number; enabledNonCanonical: number };
  nonCanonical: FeedUrlAuditItem[];
  items: FeedUrlAuditItem[];
}

/** Audit registry feed URLs for canonicalisation issues (pure; no network). */
export function auditRegistryFeedUrls(feeds: { id: string; url: string; enabled?: boolean }[]): FeedUrlAuditReport {
  const items: FeedUrlAuditItem[] = feeds.map((f) => {
    const c = canonicaliseFeedUrl(f.url);
    return { feedId: f.id, enabled: f.enabled !== false, url: redactUrlSecrets(f.url), canonicalUrl: redactUrlSecrets(c.canonicalUrl), changed: c.changed, reasons: c.reasons };
  });
  const nonCanonical = items.filter((i) => i.changed);
  return {
    version: FEED_URL_AUDIT_VERSION,
    summary: { total: items.length, nonCanonical: nonCanonical.length, enabledNonCanonical: nonCanonical.filter((i) => i.enabled).length },
    nonCanonical,
    items,
  };
}

export interface FeedUrlRedirectSummary {
  requestedUrl: string;
  finalUrl: string;
  canonicalRequestedUrl: string;
  canonicalFinalUrl: string;
  redirected: boolean;
  requestCanonicalChanged: boolean;
  finalCanonicalChanged: boolean;
  permanentRedirect: boolean;
  updateRecommended: boolean;
  redirectCount: number;
  notes: string[];
}

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith("utm_") || (FEED_URL_TRACKING_PARAMS as readonly string[]).includes(lower);
}

/**
 * Canonicalise a feed URL for dedupe/registry comparison:
 * - lowercase scheme/host and strip default ports (WHATWG URL already normalises these)
 * - drop fragments and known tracking parameters (utm_*, fbclid, gclid, etc.)
 * - sort remaining query parameters deterministically
 * - leave path/trailing slash untouched (servers can treat them differently)
 */
export function canonicaliseFeedUrl(raw: string): FeedUrlCanonicalisation {
  const reasons: string[] = [];
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { raw, canonicalUrl: raw.trim(), changed: raw.trim() !== raw, reasons: ["invalid_url"] };
  }
  const before = u.toString();
  if (u.hash) {
    u.hash = "";
    reasons.push("fragment_removed");
  }
  if (u.username || u.password) {
    // Never normalise credentials away silently as equivalent; preserve them so validation blocks the URL.
    reasons.push("credentials_present");
  }
  const kept: [string, string][] = [];
  for (const [k, v] of u.searchParams.entries()) {
    if (isTrackingParam(k)) {
      reasons.push(`tracking_param_removed:${k.toLowerCase()}`);
      continue;
    }
    kept.push([k, v]);
  }
  kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  const params = new URLSearchParams();
  for (const [k, v] of kept) params.append(k, v);
  const query = params.toString();
  // Assign the assembled query directly so URLSearchParams encodes consistently.
  u.search = query ? `?${query}` : "";
  // Uppercase scheme/host normalization is done by URL; lower-case hostname defensively.
  if (u.hostname !== u.hostname.toLowerCase()) u.hostname = u.hostname.toLowerCase();
  const canonicalUrl = u.toString();
  const changed = canonicalUrl !== before || canonicalUrl !== raw;
  // A raw URL differing only by case in scheme/host will compare different before URL canonicalises.
  if (canonicalUrl !== raw && !changed) reasons.push("normalised");
  if (reasons.length === 0 && canonicalUrl !== raw) reasons.push("normalised");
  return { raw, canonicalUrl, changed, reasons: [...new Set(reasons)].sort() };
}

/**
 * Compare the requested feed URL with the final URL after redirects and decide whether
 * the registry endpoint should be updated to the canonical final URL.
 */
export function summariseFeedUrlRedirect(input: {
  requestedUrl: string;
  finalUrl?: string | null;
  redirectChain?: { from: string; to: string; status: number }[];
}): FeedUrlRedirectSummary {
  const requested = canonicaliseFeedUrl(input.requestedUrl);
  const finalRaw = input.finalUrl && input.finalUrl.trim() ? input.finalUrl : input.requestedUrl;
  const final = canonicaliseFeedUrl(finalRaw);
  const chain = input.redirectChain ?? [];
  const redirected = chain.length > 0 || requested.canonicalUrl !== final.canonicalUrl;
  const permanentRedirect = chain.length > 0 && chain.every((h) => h.status === 301 || h.status === 308);
  const notes: string[] = [];
  if (redirected) notes.push(chain.length ? `Redirect chain (${chain.length} hop${chain.length === 1 ? "" : "s"}) ends at ${final.canonicalUrl}` : `Final URL differs from requested URL (${final.canonicalUrl})`);
  if (permanentRedirect) notes.push("All redirects are permanent (301/308); registry URL update recommended after review.");
  else if (redirected) notes.push("Temporary redirect detected; keep current registry URL until stable.");
  if (requested.changed) notes.push("Registered URL is not canonical (tracking params/fragment/order/case).");
  return {
    requestedUrl: input.requestedUrl,
    finalUrl: finalRaw,
    canonicalRequestedUrl: requested.canonicalUrl,
    canonicalFinalUrl: final.canonicalUrl,
    redirected,
    requestCanonicalChanged: requested.changed,
    finalCanonicalChanged: final.changed,
    permanentRedirect,
    updateRecommended: redirected && permanentRedirect && requested.canonicalUrl !== final.canonicalUrl,
    redirectCount: chain.length,
    notes,
  };
}
