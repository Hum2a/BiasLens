/** Deterministic per-article language detection with confidence + Welsh/UK handling (PRJ-5694). */

export interface LanguageDetection {
  language: string;
  confidence: number;
  lowConfidence: boolean;
  method: "declared" | "heuristic" | "mixed" | "fallback";
}

const STOPWORDS: Record<string, string[]> = {
  en: ["the", "and", "of", "to", "in", "a", "is", "that", "for", "it", "as", "was", "with", "be", "by", "on", "not", "he", "she", "they", "this", "from", "at", "but", "have", "has", "will", "are", "were", "or", "an", "which", "said", "after", "new", "over", "years", "year", "people", "would", "could", "should", "about", "more", "than", "into", "its", "their", "been", "also", "when", "who", "what", "how", "council", "government", "minister", "police"],
  cy: ["a", "ac", "y", "yr", "yn", "i", "o", "ar", "bod", "mae", "wedi", "ddim", "cymru", "cymraeg", "ei", "eu", "ein", "ni", "chi", "nhw", "ef", "hi", "gan", "dros", "dan", "am", "fel", "neu", "ond", "hefyd", "rhaid", "gallu", "bydd", "roedd", "sydd", "ym", "â", "î", "ô", "ŵ", "ŷ", "gyda", "wedi", "pobl", "llywodraeth", "cyngor", "heddlu", "newydd", "dros", "drwy", "rhwng", "ers", "mewn", "allan", "fod", "eu", "hyn", "hynny", "sut", "pam", "ble", "pryd", "pwy"],
  es: ["el", "la", "los", "las", "de", "del", "que", "y", "en", "un", "una", "por", "para", "con", "no", "se", "su", "sus", "al", "es", "son", "como", "más", "pero", "gobierno", "nuevo"],
  fr: ["le", "la", "les", "des", "de", "du", "et", "en", "un", "une", "que", "qui", "pour", "pas", "sur", "dans", "avec", "est", "sont", "au", "aux", "ce", "cette", "mais", "gouvernement", "nouveau"],
  de: ["der", "die", "das", "den", "dem", "des", "und", "in", "ein", "eine", "ist", "sind", "nicht", "mit", "von", "zu", "auf", "für", "als", "auch", "sich", "bei", "nach", "wird", "regierung", "neue"],
  it: ["il", "lo", "la", "gli", "le", "di", "del", "della", "che", "e", "in", "un", "una", "per", "con", "non", "sono", "come", "ma", "governo", "nuovo"],
  pt: ["o", "a", "os", "as", "de", "do", "da", "que", "e", "em", "um", "uma", "para", "com", "não", "se", "por", "mais", "governo", "novo"],
  nl: ["de", "het", "een", "en", "van", "in", "op", "dat", "die", "niet", "met", "voor", "zijn", "is", "wordt", "regering", "nieuwe"],
};

const SUPPORTED = Object.keys(STOPWORDS);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'’-]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Detect language from headline + excerpt. `declared` (feed/publisher hint) acts as a small prior.
 * Mixed-language text and short/ambiguous text return lowConfidence=true (flagged, not silently scored).
 */
export function detectLanguage(text: string, declared?: string | null, opts: { minConfidence?: number } = {}): LanguageDetection {
  const minConfidence = opts.minConfidence ?? 0.6;
  const declaredNorm = declared ? declared.toLowerCase().split("-")[0] : undefined;
  const declaredValid = declaredNorm && SUPPORTED.includes(declaredNorm) ? declaredNorm : undefined;
  const words = tokens(text ?? "");
  const scores: Record<string, number> = Object.fromEntries(SUPPORTED.map((l) => [l, 0]));
  for (const w of words) {
    for (const l of SUPPORTED) {
      if (STOPWORDS[l].includes(w)) scores[l] += l === "cy" && w.length <= 2 ? 1.2 : 1; // short Welsh function words are highly diagnostic
    }
  }
  // Distinctive Welsh orthography: circumflex vowels (ŵ/ŷ) anywhere, or word-initial ll/dd/ff (not English internal "ll").
  const raw = text ?? "";
  const welshFeatureHits = (raw.match(/\b(?:ll|dd|ff)[a-zŵŷ]+|\w*[ŵŷ]\w*/gi) ?? []).length;
  if (welshFeatureHits > 0) scores.cy += Math.min(4, welshFeatureHits * 0.8);
  if (declaredValid) scores[declaredValid] += 1.5;

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const [topLang, topScore] = ranked[0];
  const secondScore = ranked[1]?.[1] ?? 0;
  const total = ranked.reduce((s, [, v]) => s + v, 0);
  if (topScore < 1.5 || total === 0) {
    return { language: declaredValid ?? "und", confidence: 0.2, lowConfidence: true, method: "fallback" };
  }
  const confidence = Math.round(Math.min(0.99, topScore / (topScore + secondScore + 0.5)) * 100) / 100;
  const mixed = secondScore > 0 && secondScore >= topScore * 0.65;
  const method: LanguageDetection["method"] = mixed ? "mixed" : declaredValid === topLang ? "declared" : "heuristic";
  return {
    language: mixed && confidence < 0.55 ? declaredValid ?? topLang : topLang,
    confidence,
    lowConfidence: mixed || confidence < minConfidence,
    method,
  };
}
