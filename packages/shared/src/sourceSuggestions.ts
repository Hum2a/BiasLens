/** Readers suggest outlets, one record per website, and can see what was decided (PRJ-5981). No name, email or IP address is kept. */
export const SOURCE_SUGGESTION_VERSION = "source-suggestions-v1";

/** New websites accepted in 24 hours. Asking again for a website already listed is not counted. */
export const SUGGESTION_DAILY_LIMIT = 200;
/** Notes kept for one website until it is decided. */
export const SUGGESTION_NOTES_KEPT = 5;

export const SUGGESTION_REJECTIONS = {
  terms_forbid: "Its terms or robots file do not allow this use",
  no_feed: "It offers no public feed we may read",
  paywall: "Its reports cannot be read without paying",
  not_news: "It does not publish news",
  unreliable: "It does not meet our accuracy rules",
  duplicate: "We already read this outlet at another address",
} as const;
export type SuggestionRejection = keyof typeof SUGGESTION_REJECTIONS;

export type SuggestionStatus = "pending" | "reviewing" | "added" | "rejected";

export interface SourceSuggestionRecord {
  /** Website name without "www", such as "example.com". One record each. */
  domain: string;
  status: SuggestionStatus;
  /** How many times it was suggested. */
  times: number;
  createdAt: string;
  updatedAt: string;
  /** Private to reviewers, and deleted once decided. */
  notes: { country: string | null; why: string; at: string }[];
  rejection: SuggestionRejection | null;
  /** Public words from the reviewer. */
  comment: string | null;
  reviewer: string | null;
}

export interface SourceSuggestionView {
  domain: string;
  status: SuggestionStatus;
  times: number;
  createdAt: string;
  updatedAt: string;
  reason: string | null;
  comment: string | null;
  /** The outlet's id once BiasLens reads it. */
  sourceId: string | null;
}

/** The website name in an address a person typed, or null when it is not a public website. */
export function suggestionDomain(raw: string): string | null {
  const text = raw.trim();
  if (!text || text.length > 500) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  // The last part has letters, which rules out number addresses.
  if (host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(host)) return null;
  return /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|lan|home\.arpa)$/.test(host) ? null : host;
}
