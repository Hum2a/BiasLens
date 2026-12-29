/**
 * Verbatim quote extraction + verification against body text, speaker attribution
 * and headline-only quote flags (PRJ-5657). Body text is processed transiently only;
 * only quoted spans/attribution metadata are emitted (metadata-only policy).
 */
import { hashText64 } from "./memeDedupe";

export const QUOTE_VERIFICATION_VERSION = "quote-verification-v1";

export interface QuoteSpeaker {
  name: string | null;
  role: string | null;
  rule: string;
  confidence: number;
}

export interface ExtractedQuote {
  quoteId: string;
  quote: string;
  field: "headline" | "excerpt" | "body";
  start: number;
  end: number;
  exactMatchInBody: boolean | null;
  status: "verified" | "headline_only_unverified" | "excerpt_only_unverified" | "unverified_no_body";
  flags: string[];
  speaker: QuoteSpeaker | null;
}

export interface QuoteVerificationResult {
  version: string;
  quotes: ExtractedQuote[];
  summary: { total: number; verified: number; headlineOnly: number; unverified: number; attributed: number };
  provenance: { version: string; rule: string; inputHash: string };
  notes: string[];
}

const QUOTE_RE = /["“]([^"”]{2,300})["”]/g;
const ROLE_TITLES = ["Prime Minister", "Deputy Prime Minister", "Chancellor", "Home Secretary", "Foreign Secretary", "Health Secretary", "Minister", "Mayor", "First Minister", "President", "Chief Executive", "Director", "Chair", "Professor", "Doctor", "Spokesperson", "Commissioner"];
const SPEAK_VERB = "(?:said|stated|added|warned|told|explained|announced|wrote|commented|argued)";
const NAME_RE = "[A-Z][a-zA-Z'’-]+(?:\\s+[A-Z][a-zA-Z'’-]+){0,2}";

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findSpeaker(text: string, quoteStart: number, quoteEnd: number, field: "headline" | "excerpt" | "body"): QuoteSpeaker | null {
  const prefix = text.slice(0, quoteStart);
  const after = text.slice(quoteEnd);
  // Role + name before quote: "Chancellor Rachel Reeves said ..."
  const roleAlt = ROLE_TITLES.map(escapeRe).join("|");
  const roleName = new RegExp(`\\b(${roleAlt})\\s+(${NAME_RE})\\s+${SPEAK_VERB}\\b`, "i").exec(prefix);
  if (roleName) {
    return { name: roleName[2].trim(), role: roleName[1].trim(), rule: "role_name_before_quote", confidence: 0.9 };
  }
  const roleBefore = new RegExp(`\\b(${roleAlt})\\s+${SPEAK_VERB}\\b`, "i").exec(prefix);
  if (roleBefore) {
    return { name: null, role: roleBefore[1].trim(), rule: "role_before_quote", confidence: 0.7 };
  }
  const nameBefore = new RegExp(`(${NAME_RE})\\s+${SPEAK_VERB}\\s*(?:,|:)?\\s*$`, "i").exec(prefix.trimEnd() + " ");
  if (nameBefore) {
    const raw = nameBefore[1].trim();
    if (!["The", "A", "An", "It", "He", "She", "They", "We"].includes(raw.split(/\s+/)[0])) {
      return { name: raw, role: null, rule: "name_before_quote", confidence: 0.85 };
    }
  }
  const afterMatch = new RegExp(`^\\s*,?\\s*${SPEAK_VERB}\\s+(${NAME_RE})`, "i").exec(after);
  if (afterMatch) {
    return { name: afterMatch[1].trim(), role: null, rule: "name_after_quote", confidence: 0.8 };
  }
  return null;
}

/** Extract quoted spans and verify against body text character-for-character. */
export function verifyVerbatimQuotes(input: { headline: string; excerpt?: string | null; body?: string | null }): QuoteVerificationResult {
  const fields: { field: "headline" | "excerpt" | "body"; text: string }[] = [];
  if (input.headline) fields.push({ field: "headline", text: input.headline });
  if (input.excerpt) fields.push({ field: "excerpt", text: input.excerpt });
  if (input.body) fields.push({ field: "body", text: input.body });
  const body = input.body ?? null;
  const quotes: ExtractedQuote[] = [];
  for (const { field, text } of fields) {
    QUOTE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = QUOTE_RE.exec(text)) !== null) {
      const quote = m[1].trim();
      if (!quote) continue;
      const start = m.index;
      const end = m.index + m[0].length;
      const exact = body !== null ? body.includes(quote) : null;
      let status: ExtractedQuote["status"];
      const flags: string[] = [];
      if (body !== null && exact === true) {
        status = "verified";
      } else if (body === null) {
        status = field === "headline" ? "unverified_no_body" : "unverified_no_body";
        flags.push("no_body_available");
        if (field === "headline") flags.push("headline_only");
      } else if (field === "headline" || field === "excerpt") {
        status = field === "headline" ? "headline_only_unverified" : "excerpt_only_unverified";
        flags.push(field === "headline" ? "headline_only" : "excerpt_only");
        flags.push("not_found_verbatim_in_body");
      } else {
        status = "verified";
      }
      if (field === "headline" && body !== null && exact !== true) flags.push("headline_only");
      const speaker = findSpeaker(text, start, end, field);
      quotes.push({
        quoteId: `qt_${hashText64(`${field}|${start}|${quote}`).slice(0, 16)}`,
        quote,
        field,
        start,
        end,
        exactMatchInBody: exact,
        status,
        flags: [...new Set(flags)],
        speaker,
      });
    }
  }
  const verified = quotes.filter((q) => q.status === "verified").length;
  const headlineOnly = quotes.filter((q) => q.status === "headline_only_unverified" || q.flags.includes("headline_only")).length;
  return {
    version: QUOTE_VERIFICATION_VERSION,
    quotes,
    summary: { total: quotes.length, verified, headlineOnly, unverified: quotes.length - verified, attributed: quotes.filter((q) => q.speaker).length },
    provenance: { version: QUOTE_VERIFICATION_VERSION, rule: "quoted span character-for-character substring match in body; headline/excerpt-only quotes flagged; speaker from role/name + speech verb adjacency", inputHash: hashText64(`${input.headline}|${input.excerpt ?? ""}|${input.body?.length ?? 0}`).slice(0, 16) },
    notes: [
      "Verified only when quoted span matches body text character-for-character.",
      "Headline quotes absent from body are flagged headline_only; transient body text is never stored.",
    ],
  };
}

export interface QuoteAttributionFixtureCase {
  id: string;
  headline: string;
  excerpt?: string | null;
  body?: string | null;
  expectedStatus: ExtractedQuote["status"];
  expectedSpeaker: string | null;
}

/** Measure status/attribution accuracy on labelled fixture cases. */
export function evaluateQuoteAttribution(cases: QuoteAttributionFixtureCase[]): {
  version: string;
  total: number;
  statusAccuracy: number;
  speakerAccuracy: number;
  verifiedQuotes: number;
  headlineOnlyQuotes: number;
  failures: { id: string; reason: string }[];
  passed: boolean;
  thresholds: { statusAccuracy: number; speakerAccuracy: number };
} {
  const failures: { id: string; reason: string }[] = [];
  let statusCorrect = 0;
  let speakerApplicable = 0;
  let speakerCorrect = 0;
  let verifiedQuotes = 0;
  let headlineOnlyQuotes = 0;
  for (const c of cases) {
    const res = verifyVerbatimQuotes({ headline: c.headline, excerpt: c.excerpt, body: c.body });
    verifiedQuotes += res.summary.verified;
    headlineOnlyQuotes += res.summary.headlineOnly;
    const primary = res.quotes.find((q) => q.field === "headline") ?? res.quotes[0];
    if (!primary || primary.status !== c.expectedStatus) failures.push({ id: c.id, reason: `status ${primary?.status ?? "none"} != ${c.expectedStatus}` });
    else statusCorrect++;
    if (c.expectedSpeaker) {
      speakerApplicable++;
      const names = res.quotes.map((q) => q.speaker?.name ?? "").filter(Boolean);
      if (names.some((n) => n.toLowerCase().includes(c.expectedSpeaker!.toLowerCase()) || c.expectedSpeaker!.toLowerCase().includes(n.toLowerCase()))) speakerCorrect++;
      else failures.push({ id: c.id, reason: `speaker missing ${c.expectedSpeaker}` });
    }
  }
  const statusAccuracy = cases.length ? Math.round((statusCorrect / cases.length) * 10000) / 10000 : 0;
  const speakerAccuracy = speakerApplicable ? Math.round((speakerCorrect / speakerApplicable) * 10000) / 10000 : 1;
  const thresholds = { statusAccuracy: 0.9, speakerAccuracy: 0.8 };
  return {
    version: QUOTE_VERIFICATION_VERSION,
    total: cases.length,
    statusAccuracy,
    speakerAccuracy,
    verifiedQuotes,
    headlineOnlyQuotes,
    failures,
    passed: cases.length > 0 && statusAccuracy >= thresholds.statusAccuracy && speakerAccuracy >= thresholds.speakerAccuracy,
    thresholds,
  };
}
