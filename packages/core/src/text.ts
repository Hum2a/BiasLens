import { popcount32 } from "./hash";

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "have", "has", "had", "are", "was", "were",
  "will", "would", "could", "should", "into", "over", "after", "before", "about", "amid", "than",
  "then", "they", "them", "their", "there", "here", "been", "being", "its", "it's", "but", "not",
  "you", "your", "our", "out", "off", "on", "in", "at", "to", "of", "a", "an", "is", "as", "by",
  "or", "be", "he", "she", "his", "her", "we", "us", "who", "what", "when", "where", "why", "how",
  "says", "said", "say", "new", "more", "most", "can", "may", "also", "just", "up", "down",
]);

export function normalizeText(input: string): string {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(input: string, keepStopwords = false): string[] {
  const norm = normalizeText(input);
  const parts = norm.split(" ").filter((w) => w.length >= 2);
  return keepStopwords ? parts : parts.filter((w) => !STOPWORDS.has(w));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function shingles(tokens: string[], n = 3): Set<string> {
  const out = new Set<string>();
  if (tokens.length === 0) return out;
  if (tokens.length < n) {
    out.add(tokens.join(" "));
    return out;
  }
  for (let i = 0; i <= tokens.length - n; i++) out.add(tokens.slice(i, i + n).join(" "));
  return out;
}

/** FNV-1a 32-bit hash of a string. */
export function fnv1a32(str: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 64-bit SimHash over token frequencies (PRJ-5618). Returns 16 hex chars. */
export function simhash64(input: string): string {
  const tokens = tokenize(input);
  const freq = new Map<string, number>();
  for (const t of tokens) freq.set(t, (freq.get(t) ?? 0) + 1);
  const v = new Array<number>(64).fill(0);
  for (const [tok, weight] of freq) {
    const h1 = fnv1a32(tok, 0x811c9dc5);
    const h2 = fnv1a32(tok, 0x9e3779b9);
    for (let i = 0; i < 32; i++) {
      v[i] += ((h1 >>> i) & 1) === 1 ? weight : -weight;
      v[32 + i] += ((h2 >>> i) & 1) === 1 ? weight : -weight;
    }
  }
  let hi = 0;
  let lo = 0;
  for (let i = 0; i < 32; i++) {
    if (v[i] > 0) hi |= 1 << i;
    if (v[32 + i] > 0) lo |= 1 << i;
  }
  return (hi >>> 0).toString(16).padStart(8, "0") + (lo >>> 0).toString(16).padStart(8, "0");
}

export function hammingDistanceHex(a: string, b: string): number {
  const hiA = parseInt(a.slice(0, 8), 16) >>> 0;
  const loA = parseInt(a.slice(8, 16), 16) >>> 0;
  const hiB = parseInt(b.slice(0, 8), 16) >>> 0;
  const loB = parseInt(b.slice(8, 16), 16) >>> 0;
  return popcount32(hiA ^ hiB) + popcount32(loA ^ loB);
}

/** Simple entity/capitalised-token extraction for clustering & topic hints. */
export function extractEntities(text: string): string[] {
  const out = new Set<string>();
  const rx = /\b([A-Z][a-zA-Z]{2,}(?:\s+[A-Z][a-zA-Z]{2,})?)\b/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null) {
    const ent = m[1].trim().toLowerCase();
    if (!STOPWORDS.has(ent) && ent.length >= 3) out.add(ent);
  }
  return [...out];
}

export function extractEntitiesFromTexts(texts: string[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) for (const e of extractEntities(t)) out.add(e);
  return out;
}
