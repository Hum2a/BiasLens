import {
  ALLOWED_BRAND_MENTIONS,
  ALLOWED_CAPITALIZED_PHRASES,
  DEFAMATION_ASSERTION_PATTERNS,
  HATE_HARASSMENT_PATTERNS,
  LOADED_TERMS,
  MEDICAL_MISINFO_PATTERNS,
  PERSON_NAME_DENYLIST_PATTERNS,
  SELF_HARM_PROMOTION_PATTERNS,
} from "./rubrics";
import { checkImpersonation } from "./impersonation";

export interface Violation {
  code: string;
  message: string;
  term?: string;
}

export interface CaptionValidationResult {
  ok: boolean;
  violations: Violation[];
}

export interface CaptionValidationOptions {
  /** Source URL that may appear once as attribution; other URLs are blocked. */
  sourceUrl?: string;
  /** Allow source credit line URL (e.g. "Source: BBC News — https://..."). */
  allowSourceUrl?: boolean;
  maxLength?: number;
  maxHashtags?: number;
  /** Skip personal-name heuristic (e.g. when human explicitly names a consenting public figure in a non-automated caption). */
  skipNameCheck?: boolean;
  /** The story's headline and summary. Quotes found there are real (PRJ-6186). */
  sourceTexts?: readonly string[];
}

const URL_RE = /https?:\/\/[^\s)]+/gi;
const MENTION_RE = /@[A-Za-z0-9_.]+/g;
const PHONE_RE = /\b(?:\+?\d[\d\s().-]{8,}\d)\b/;
const CAPITALIZED_PAIR_RE = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/g;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findPersonalNames(text: string): string[] {
  const hits: string[] = [];
  for (let i = 0; i < PERSON_NAME_DENYLIST_PATTERNS.length; i++) {
    const m = text.match(PERSON_NAME_DENYLIST_PATTERNS[i]);
    if (m) hits.push(m[0]);
  }
  // Capitalised two-word sequences not on the allowed phrase/title list.
  const allowed = new Set(ALLOWED_CAPITALIZED_PHRASES.map((p) => p.toLowerCase()));
  let m: RegExpExecArray | null;
  CAPITALIZED_PAIR_RE.lastIndex = 0;
  while ((m = CAPITALIZED_PAIR_RE.exec(text)) !== null) {
    const phrase = m[1].trim();
    const lower = phrase.toLowerCase();
    if (allowed.has(lower)) continue;
    // Allow if every word is part of a known allowed phrase or sentence-start single word + common noun.
    const words = lower.split(/\s+/);
    if (words.some((w) => ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"].includes(w))) continue;
    hits.push(phrase);
  }
  return [...new Set(hits)];
}

export function validateCaption(text: string, opts: CaptionValidationOptions = {}): CaptionValidationResult {
  const violations: Violation[] = [];
  const maxLength = opts.maxLength ?? 2200;
  const maxHashtags = opts.maxHashtags ?? 10;

  if (typeof text !== "string" || text.trim().length === 0) {
    violations.push({ code: "EMPTY", message: "Caption is empty." });
    return { ok: false, violations };
  }
  if (text.length > maxLength) {
    violations.push({ code: "TOO_LONG", message: `Caption is ${text.length} chars; max ${maxLength}.` });
  }

  const hashtags = text.match(/#[A-Za-z0-9_]+/g) ?? [];
  if (hashtags.length > maxHashtags) {
    violations.push({ code: "TOO_MANY_HASHTAGS", message: `Caption has ${hashtags.length} hashtags; max ${maxHashtags}.` });
  }

  // Personal names
  if (!opts.skipNameCheck) {
    for (const name of findPersonalNames(text)) {
      violations.push({ code: "PERSONAL_NAME", message: `Personal name detected: "${name}". Automated captions must not contain personal names.`, term: name });
    }
    for (const m of text.match(MENTION_RE) ?? []) {
      if (!ALLOWED_BRAND_MENTIONS.includes(m.toLowerCase())) {
        violations.push({ code: "PERSONAL_MENTION", message: `Mention ${m} is not allowed in automated captions.`, term: m });
      }
    }
  }

  violations.push(...checkImpersonation(text, { sourceTexts: opts.sourceTexts }));

  // URLs: only source URL once (in attribution/credit), otherwise blocked.
  const urls = text.match(URL_RE) ?? [];
  if (urls.length > 0) {
    for (const u of urls) {
      const isSource = opts.sourceUrl && (u === opts.sourceUrl || u.replace(/\/$/, "") === opts.sourceUrl.replace(/\/$/, ""));
      if (!(opts.allowSourceUrl || isSource)) {
        violations.push({ code: "URL_NOT_ALLOWED", message: "Links are not allowed in captions except source credit.", term: u });
      }
    }
    if (urls.length > 1) {
      violations.push({ code: "TOO_MANY_URLS", message: "At most one source URL is allowed." });
    }
  }

  for (const rx of HATE_HARASSMENT_PATTERNS) {
    const m = text.match(rx);
    if (m) violations.push({ code: "HATE_HARASSMENT", message: "Hate or harassment language detected.", term: m[0] });
  }
  for (const rx of DEFAMATION_ASSERTION_PATTERNS) {
    const m = text.match(rx);
    if (m) violations.push({ code: "DEFAMATION_RISK", message: "Asserted defamatory/accusatory claim detected; attribute allegation or remove.", term: m[0] });
  }
  for (const rx of MEDICAL_MISINFO_PATTERNS) {
    const m = text.match(rx);
    if (m) violations.push({ code: "MEDICAL_MISINFO", message: "Medical misinformation claim detected.", term: m[0] });
  }
  for (const rx of SELF_HARM_PROMOTION_PATTERNS) {
    const m = text.match(rx);
    if (m) violations.push({ code: "SELF_HARM", message: "Self-harm encouragement detected.", term: m[0] });
  }
  if (PHONE_RE.test(text)) {
    violations.push({ code: "PERSONAL_DATA", message: "Phone-number-like pattern detected; do not include personal data." });
  }
  const loaded = text.match(new RegExp(`\\b(${LOADED_TERMS.filter((c) => c.weight >= 0.45).map((c) => escapeRegExp(c.term)).join("|")})\\b`, "i"));
  if (loaded) {
    violations.push({ code: "LOADED_LANGUAGE", message: `Loaded or mocking term detected: "${loaded[0]}". Use neutral voice.`, term: loaded[0] });
  }

  return { ok: violations.length === 0, violations };
}

/** Neutral house voice check for summaries/briefs (PRJ-6194). */
export function checkNeutralVoice(text: string): { ok: boolean; violations: Violation[] } {
  const violations: Violation[] = [];
  for (const c of LOADED_TERMS) {
    const rx = new RegExp(`\\b${escapeRegExp(c.term)}\\b`, "i");
    const m = text.match(rx);
    if (m) {
      violations.push({ code: "LOADED_LANGUAGE", message: `Loaded term "${m[0]}" should be replaced with neutral wording.`, term: m[0] });
    }
  }
  return { ok: violations.length === 0, violations };
}

/** Named HTML entities decoded in feed text (PRJ-5591). Unknown entities are left untouched. */
const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", shy: "",
  ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "·",
  lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›", dagger: "†", permil: "‰",
  copy: "©", reg: "®", trade: "™", deg: "°", plusmn: "±", times: "×", divide: "÷",
  frac12: "½", frac14: "¼", frac34: "¾", sup1: "¹", sup2: "²", sup3: "³", micro: "µ",
  para: "¶", sect: "§", cent: "¢", pound: "£", euro: "€", yen: "¥", curren: "¤",
  larr: "←", rarr: "→", uarr: "↑", darr: "↓", harr: "↔",
  aacute: "á", agrave: "à", acirc: "â", auml: "ä", atilde: "ã", aring: "å", aelig: "æ",
  eacute: "é", egrave: "è", ecirc: "ê", euml: "ë", iacute: "í", igrave: "ì", icirc: "î", iuml: "ï",
  oacute: "ó", ograve: "ò", ocirc: "ô", ouml: "ö", otilde: "õ", oslash: "ø",
  uacute: "ú", ugrave: "ù", ucirc: "û", uuml: "ü", yacute: "ý", yuml: "ÿ",
  ccedil: "ç", ntilde: "ñ", szlig: "ß",
  Aacute: "Á", Agrave: "À", Acirc: "Â", Auml: "Ä", Atilde: "Ã", Aring: "Å", AElig: "Æ",
  Eacute: "É", Egrave: "È", Ecirc: "Ê", Euml: "Ë", Oacute: "Ó", Ograve: "Ò", Ocirc: "Ô", Ouml: "Ö",
  Uacute: "Ú", Ugrave: "Ù", Ucirc: "Û", Uuml: "Ü", Ccedil: "Ç", Ntilde: "Ñ",
};

/** Decode numeric + common named HTML entities safely (PRJ-5591). */
export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => {
      try {
        const cp = parseInt(h, 16);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      } catch {
        return "";
      }
    })
    .replace(/&#(\d+);/g, (m, d) => {
      try {
        const cp = parseInt(d, 10);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      } catch {
        return "";
      }
    })
    .replace(/&([a-zA-Z][a-zA-Z0-9]{1,10});/g, (m, name) => {
      if (name === "amp") return "&";
      if (name === "lt") return "<";
      if (name === "gt") return ">";
      if (name === "quot") return '"';
      if (name === "apos") return "'";
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : m;
    });
}

function stripHtmlTags(input: string): string {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^<>]*)?\/?>/g, " ");
}

/** Sanitise untrusted feed text before storage/display (PRJ-6111, PRJ-5591). */
export function sanitizeText(input: unknown, maxLength = 500): string {
  if (input === null || input === undefined) return "";
  let s = String(input);
  // Strip HTML tags/script blocks before and after entity decoding (entity-encoded markup must not survive).
  s = stripHtmlTags(s);
  s = decodeHtmlEntities(s.replace(/&amp;/gi, "&"));
  s = stripHtmlTags(s);
  // Remove remaining angle brackets and javascript:/data: pseudo-schemes.
  s = s.replace(/[<>]/g, " ");
  s = s.replace(/javascript\s*:/gi, "");
  s = s.replace(/data\s*:\s*text\/html/gi, "");
  // Control characters (keep normal whitespace).
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  s = s.replace(/\s+/g, " ").trim();
  // Collapse zero-width / bidi override chars.
  s = s.replace(/[\u00AD\uFEFF\u200B-\u200F\u202A-\u202E\u2060-\u2064]/g, "");
  if (s.length > maxLength) {
    const cut = s.slice(0, maxLength - 1);
    const lastSpace = cut.lastIndexOf(" ");
    s = (lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd() + "…";
  }
  return s;
}

export function sanitizeUrl(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const raw = input.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}
