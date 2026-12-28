/** Numeric claim parsing & normalisation with vague quantifier detection + cross-source conflicts (PRJ-5653). */
export const NUMERIC_CLAIMS_VERSION = "numeric-claims-v1";

export type NumericClaimKind = "money" | "percentage" | "date" | "quantity" | "range" | "number";

export interface NumericClaim {
  kind: NumericClaimKind;
  raw: string;
  field: "headline" | "excerpt";
  start: number;
  end: number;
  canonical: string;
  value?: number;
  min?: number;
  max?: number;
  unit?: string;
  currency?: string;
}

export interface VagueQuantifier {
  term: string;
  field: "headline" | "excerpt";
  start: number;
  end: number;
}

export interface NumericClaimsResult {
  version: string;
  claims: NumericClaim[];
  vague: VagueQuantifier[];
  count: number;
}

const MONTHS: Record<string, string> = {
  jan: "01", january: "01", feb: "02", february: "02", mar: "03", march: "03", apr: "04", april: "04",
  may: "05", jun: "06", june: "06", jul: "07", july: "07", aug: "08", august: "08", sep: "09", sept: "09",
  september: "09", oct: "10", october: "10", nov: "11", november: "11", dec: "12", december: "12",
};

const SCALE: Record<string, number> = { bn: 1e9, billion: 1e9, m: 1e6, million: 1e6, k: 1e3, thousand: 1e3 };
const CURRENCY: Record<string, string> = { "£": "GBP", $: "USD", "€": "EUR", pound: "GBP", pounds: "GBP", dollar: "USD", dollars: "USD", euro: "EUR", euros: "EUR" };

const UNIT_CANON: Record<string, string> = {
  km: "km", kilometre: "km", kilometres: "km", kilometer: "km", kilometers: "km",
  mile: "mi", miles: "mi", mph: "mph",
  kg: "kg", kilogram: "kg", kilograms: "kg",
  tonne: "t", tonnes: "t", ton: "t", tons: "t",
  "°c": "°C", c: "°C", "degrees celsius": "°C", "degree celsius": "°C",
  litre: "L", litres: "L", liter: "L", liters: "L",
  metre: "m", metres: "m", meter: "m", meters: "m",
  foot: "ft", feet: "ft", ft: "ft", inch: "in", inches: "in",
  year: "years", years: "years", month: "months", months: "months", week: "weeks", weeks: "weeks",
  day: "days", days: "days", hour: "hours", hours: "hours",
};

const VAGUE_TERMS = [
  "vast majority", "significant number", "large number", "almost all", "nearly all", "a lot", "hundreds", "thousands",
  "millions", "billions", "numerous", "countless", "dozens", "majority", "handful", "plenty", "many", "most", "some",
  "several", "few",
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseNumber(s: string): number {
  return Number(s.replace(/,/g, ""));
}

function moneyValue(amount: string, scale: string | undefined): number {
  const n = parseNumber(amount);
  const mult = scale ? (SCALE[scale.toLowerCase()] ?? 1) : 1;
  return Math.round(n * mult * 100) / 100;
}

function formatNumber(n: number): string {
  return String(Number.isInteger(n) ? n : round2(n));
}

function pushRegex(
  text: string,
  field: "headline" | "excerpt",
  rx: RegExp,
  build: (m: RegExpExecArray) => Omit<NumericClaim, "field" | "start" | "end" | "raw"> | null,
  out: { claim: NumericClaim; priority: number }[],
  priority: number,
) {
  const re = new RegExp(rx.source, rx.flags.includes("g") ? rx.flags : rx.flags + "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const built = build(m);
    if (!built) continue;
    out.push({ claim: { ...built, raw: m[0].trim(), field, start: m.index, end: m.index + m[0].length }, priority });
  }
}

function parseField(field: "headline" | "excerpt", text: string): { claims: NumericClaim[]; vague: VagueQuantifier[] } {
  if (!text) return { claims: [], vague: [] };
  const candidates: { claim: NumericClaim; priority: number }[] = [];

  // Ranges (priority highest so they win over individual endpoints)
  pushRegex(
    text,
    field,
    /([£$€])\s?(\d[\d,]*(?:\.\d+)?)\s?(billion|million|thousand|bn|m|k)?\s*(?:to|-|–)\s*(?:([£$€])\s?)?(\d[\d,]*(?:\.\d+)?)\s?(billion|million|thousand|bn|m|k)?/gi,
    (m) => {
      const cur = CURRENCY[m[1]] ?? "GBP";
      const min = moneyValue(m[2], m[3]);
      const max = moneyValue(m[5], m[6]);
      return { kind: "range", canonical: `${cur} ${formatNumber(Math.min(min, max))}–${formatNumber(Math.max(min, max))}`, min, max, currency: cur };
    },
    candidates,
    10,
  );
  pushRegex(
    text,
    field,
    /(\d[\d,]*(?:\.\d+)?)\s*(?:to|-|–)\s*(\d[\d,]*(?:\.\d+)?)\s*(?:%|per cent\b|percent\b)/gi,
    (m) => {
      const a = parseNumber(m[1]);
      const b = parseNumber(m[2]);
      return { kind: "range", canonical: `${formatNumber(Math.min(a, b))}–${formatNumber(Math.max(a, b))}%`, min: Math.min(a, b), max: Math.max(a, b), unit: "%" };
    },
    candidates,
    10,
  );
  // Money: prefixed currency and amount + currency word
  pushRegex(
    text,
    field,
    /([£$€])\s?(\d[\d,]*(?:\.\d+)?)\s?(billion|million|thousand|bn|m|k)?\b/gi,
    (m) => {
      const cur = CURRENCY[m[1]] ?? "GBP";
      const v = moneyValue(m[2], m[3]);
      return { kind: "money", canonical: `${cur} ${formatNumber(v)}`, value: v, currency: cur };
    },
    candidates,
    8,
  );
  pushRegex(
    text,
    field,
    /\b(\d[\d,]*(?:\.\d+)?)\s?(billion|million|thousand)?\s?(pounds?|dollars?|euros?)\b/gi,
    (m) => {
      const cur = CURRENCY[m[3].toLowerCase()] ?? "GBP";
      const v = moneyValue(m[1], m[2]);
      return { kind: "money", canonical: `${cur} ${formatNumber(v)}`, value: v, currency: cur };
    },
    candidates,
    8,
  );
  // Dates
  pushRegex(
    text,
    field,
    /\b(\d{4})-(\d{2})-(\d{2})\b/g,
    (m) => {
      const mo = Number(m[2]);
      const d = Number(m[3]);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
      const iso = `${m[1]}-${m[2]}-${m[3]}`;
      return { kind: "date", canonical: iso, value: Date.parse(`${iso}T00:00:00Z`) };
    },
    candidates,
    7,
  );
  pushRegex(
    text,
    field,
    /\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+(\d{4})\b/gi,
    (m) => {
      const mo = MONTHS[m[2].toLowerCase()];
      const d = Number(m[1]);
      if (!mo || d < 1 || d > 31) return null;
      const iso = `${m[3]}-${mo}-${String(d).padStart(2, "0")}`;
      return { kind: "date", canonical: iso, value: Date.parse(`${iso}T00:00:00Z`) };
    },
    candidates,
    7,
  );
  pushRegex(
    text,
    field,
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+(\d{1,2}),?\s+(\d{4})\b/gi,
    (m) => {
      const mo = MONTHS[m[1].toLowerCase()];
      const d = Number(m[2]);
      if (!mo || d < 1 || d > 31) return null;
      const iso = `${m[3]}-${mo}-${String(d).padStart(2, "0")}`;
      return { kind: "date", canonical: iso, value: Date.parse(`${iso}T00:00:00Z`) };
    },
    candidates,
    7,
  );
  pushRegex(
    text,
    field,
    /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g,
    (m) => {
      const d = Number(m[1]);
      const mo = Number(m[2]);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
      const iso = `${m[3]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      return { kind: "date", canonical: iso, value: Date.parse(`${iso}T00:00:00Z`) };
    },
    candidates,
    7,
  );
  // Percentages
  pushRegex(
    text,
    field,
    /(\d[\d,]*(?:\.\d+)?)\s?(?:%|per cent\b|percent\b)/gi,
    (m) => {
      const v = parseNumber(m[1]);
      return { kind: "percentage", canonical: `${formatNumber(v)}%`, value: v, unit: "%" };
    },
    candidates,
    6,
  );
  // Quantities
  pushRegex(
    text,
    field,
    /(\d[\d,]*(?:\.\d+)?)\s?(km|kilometres?|kilometers?|miles?|mph|kg|kilograms?|tonnes?|tons?|°c|degrees?\s?celsius|litres?|liters?|metres?|meters?|feet|ft|inches?|years?|months?|weeks?|days?|hours?)\b/gi,
    (m) => {
      const unitRaw = m[2].toLowerCase().replace(/\s+/g, " ");
      const unit = UNIT_CANON[unitRaw] ?? UNIT_CANON[unitRaw.replace(/s$/, "")] ?? unitRaw;
      const v = parseNumber(m[1]);
      return { kind: "quantity", canonical: `${formatNumber(v)} ${unit}`, value: v, unit };
    },
    candidates,
    5,
  );

  // Resolve overlaps: earliest start first, then longer match / higher priority.
  candidates.sort((a, b) => a.claim.start - b.claim.start || b.claim.end - b.claim.start - (a.claim.end - a.claim.start) || b.priority - a.priority);
  const claims: NumericClaim[] = [];
  for (const c of candidates) {
    if (claims.some((x) => c.claim.start < x.end && c.claim.end > x.start)) continue;
    claims.push(c.claim);
  }
  claims.sort((a, b) => a.start - b.start);

  // Vague quantifiers (outside numeric claim spans)
  const vague: VagueQuantifier[] = [];
  const lower = text.toLowerCase();
  const sortedTerms = [...VAGUE_TERMS].sort((a, b) => b.length - a.length);
  for (const term of sortedTerms) {
    const rx = new RegExp(`(?:^|[^a-z0-9])(${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?=$|[^a-z0-9])`, "gi");
    let m: RegExpExecArray | null;
    while ((m = rx.exec(lower)) !== null) {
      const start = m.index + m[0].lastIndexOf(m[1]);
      const end = start + m[1].length;
      if (claims.some((c) => start < c.end && end > c.start)) continue;
      if (vague.some((v) => start < v.end && end > v.start)) continue;
      vague.push({ term: m[1].toLowerCase(), field, start, end });
    }
  }
  vague.sort((a, b) => a.start - b.start);
  return { claims, vague };
}

/** Parse numeric claims and vague quantifiers from headline/excerpt, retaining original text and spans. */
export function extractNumericClaims(title: string, excerpt?: string | null): NumericClaimsResult {
  const h = parseField("headline", title ?? "");
  const e = parseField("excerpt", excerpt ?? "");
  const claims = [...h.claims, ...e.claims];
  const vague = [...h.vague, ...e.vague];
  return { version: NUMERIC_CLAIMS_VERSION, claims, vague, count: claims.length };
}

export interface NumericConflict {
  key: string;
  values: { storyId: string; sourceId: string; sourceName?: string; raw: string; value: number }[];
}

export interface NumericConflictResult {
  version: string;
  conflicts: NumericConflict[];
}

/** Cross-source numeric comparison: flag conflicting values for the same canonical metric key. */
export function findNumericConflicts(
  entries: { storyId: string; sourceId: string; sourceName?: string; claims: NumericClaim[] }[],
): NumericConflictResult {
  const byKey = new Map<string, { storyId: string; sourceId: string; sourceName?: string; raw: string; value: number }[]>();
  for (const e of entries) {
    for (const c of e.claims) {
      if (c.value === undefined || c.value === null) continue;
      let key = "";
      if (c.kind === "money" && c.currency) key = `money:${c.currency}`;
      else if (c.kind === "percentage") key = "percentage:%";
      else if (c.kind === "quantity" && c.unit) key = `quantity:${c.unit}`;
      else continue;
      const arr = byKey.get(key) ?? [];
      arr.push({ storyId: e.storyId, sourceId: e.sourceId, ...(e.sourceName ? { sourceName: e.sourceName } : {}), raw: c.raw, value: c.value });
      byKey.set(key, arr);
    }
  }
  const conflicts: NumericConflict[] = [];
  for (const [key, values] of byKey.entries()) {
    const distinct = new Set(values.map((v) => v.value));
    if (distinct.size > 1) conflicts.push({ key, values: values.sort((a, b) => a.value - b.value || a.storyId.localeCompare(b.storyId)) });
  }
  return { version: NUMERIC_CLAIMS_VERSION, conflicts: conflicts.sort((a, b) => a.key.localeCompare(b.key)) };
}
