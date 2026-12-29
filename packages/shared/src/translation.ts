/**
 * Translation routing, caching, cost caps, headline/summary translation and quality checks
 * with entity glossary and per-language ranking enablement reports (PRJ-5695, PRJ-5696, PRJ-5698).
 * Deterministic/offline and $0 by default: production providers are free deterministic-core;
 * paid providers require explicit approval and are capped per language pair/month.
 */
import { hashText64 } from "./memeDedupe";
import { extractEntities } from "./timelineUpdates";

export const TRANSLATION_VERSION = "translation-v1";
export const TRANSLATION_ROUTING_VERSION = "translation-routing-v1";
export const TRANSLATION_QUALITY_VERSION = "translation-quality-v1";
export const TRANSLATION_SPEND_VERSION = "translation-spend-v1";
export const TRANSLATION_GLOSSARY_VERSION = "translation-glossary-v1";
export const TRANSLATION_DEGRADE_MODE = "headline_only" as const;

export type TranslationUnitKind = "headline" | "summary" | "body";
export type TranslationMode = "headline_summary" | "body_on_demand";

export interface TranslationProviderPolicy {
  providerId: string;
  provider: string;
  model: string;
  promptVersion: string;
  qualityScore: number; // 0..1
  costPer1kCharsUsd: number;
  maxCharsPerRequest: number;
  latencyMs: number;
  supportedPairs: string[];
  enabled: boolean;
}

export const DEFAULT_TRANSLATION_PROVIDERS: TranslationProviderPolicy[] = [
  {
    providerId: "deterministic-glossary-v1",
    provider: "deterministic-core",
    model: "translation-rules-v1",
    promptVersion: "translate-template-v1",
    qualityScore: 0.86,
    costPer1kCharsUsd: 0,
    maxCharsPerRequest: 1200,
    latencyMs: 8,
    supportedPairs: ["es->en", "fr->en", "de->en", "ar->en", "cy->en"],
    enabled: true,
  },
];

export interface TranslationGlossaryEntry {
  source: string;
  translations: Record<string, string>;
  type: "entity" | "term";
}

export const DEFAULT_TRANSLATION_GLOSSARY: TranslationGlossaryEntry[] = [
  { source: "Example River Authority", translations: { en: "Example River Authority", es: "Autoridad del Río Example", fr: "Autorité fluviale Example" }, type: "entity" },
  { source: "NHS", translations: { en: "NHS", es: "NHS", fr: "NHS" }, type: "entity" },
  { source: "United Kingdom", translations: { en: "United Kingdom", es: "Reino Unido", fr: "Royaume-Uni" }, type: "term" },
];

export function pairKey(sourceLang: string, targetLang: string): string {
  return `${sourceLang.trim().toLowerCase()}->${targetLang.trim().toLowerCase()}`;
}

export function glossaryVersion(glossary: TranslationGlossaryEntry[] = DEFAULT_TRANSLATION_GLOSSARY): string {
  return `${TRANSLATION_GLOSSARY_VERSION}:${hashText64(JSON.stringify(glossary)).slice(0, 8)}`;
}

/** Units translated by default: headline + summary always, body only on demand. */
export function resolveTranslationUnits(content: { headline: string; summary?: string | null; body?: string | null }, mode: TranslationMode = "headline_summary"): { kind: TranslationUnitKind; text: string }[] {
  const units: { kind: TranslationUnitKind; text: string }[] = [];
  if (content.headline?.trim()) units.push({ kind: "headline", text: content.headline.trim() });
  if (content.summary?.trim()) units.push({ kind: "summary", text: content.summary.trim() });
  if (mode === "body_on_demand" && content.body?.trim()) units.push({ kind: "body", text: content.body.trim() });
  return units;
}

export function resolveTranslationRoutingPolicy(env: Record<string, string | undefined> = {}, providers: TranslationProviderPolicy[] = DEFAULT_TRANSLATION_PROVIDERS) {
  const paidApproved = env.AI_SPEND_APPROVED === "true" && Number(env.AI_SPEND_CAP_USD ?? "0") > 0;
  const capRaw = Number(env.TRANSLATION_MONTHLY_CAP_USD ?? (paidApproved ? Number(env.AI_SPEND_CAP_USD) : 0));
  const monthlyCapUsd = Number.isFinite(capRaw) && capRaw > 0 ? capRaw : 0;
  return {
    version: TRANSLATION_ROUTING_VERSION,
    defaultMode: "headline_summary" as TranslationMode,
    bodyPolicy: "body_on_demand" as const,
    cachePolicy: "content_hash" as const,
    glossaryVersion: glossaryVersion(),
    paidProvidersAllowed: paidApproved,
    monthlyCapUsd,
    degradeMode: TRANSLATION_DEGRADE_MODE,
    providers: providers.map((p) => ({ ...p })),
    notes: ["Headline+summary translated by default; body only on demand.", "Cache keyed by content hash + language pair + provider/prompt/glossary versions.", "Cap breach degrades to headline-only with flag rather than silent overspend."],
  };
}

export function selectTranslationRoute(input: { sourceLang: string; targetLang: string; charCount: number; providers?: TranslationProviderPolicy[] }): { selected: TranslationProviderPolicy | null; candidates: TranslationProviderPolicy[]; reason: string } {
  const pair = pairKey(input.sourceLang, input.targetLang);
  const providers = input.providers ?? DEFAULT_TRANSLATION_PROVIDERS;
  const candidates = providers
    .filter((p) => p.enabled && p.supportedPairs.includes(pair) && input.charCount <= p.maxCharsPerRequest)
    .sort((a, b) => a.costPer1kCharsUsd - b.costPer1kCharsUsd || b.qualityScore - a.qualityScore || a.providerId.localeCompare(b.providerId));
  if (!candidates.length) return { selected: null, candidates: [], reason: `No enabled provider for ${pair} (chars=${input.charCount})` };
  return { selected: candidates[0], candidates, reason: `Selected ${candidates[0].providerId} for ${pair} (quality ${candidates[0].qualityScore}, cost $${candidates[0].costPer1kCharsUsd}/1k chars)` };
}

export interface TranslationCacheRecord extends TranslationRecord {
  createdAt: string;
  hitCount: number;
  savedUsd: number;
}

export interface TranslationCache {
  version: string;
  records: Record<string, TranslationCacheRecord>;
}

export function createTranslationCache(): TranslationCache {
  return { version: TRANSLATION_VERSION, records: {} };
}

export function computeTranslationCacheKey(input: { text: string; sourceLang: string; targetLang: string; kind?: TranslationUnitKind; providerId: string; model: string; promptVersion: string; glossaryVer?: string }): string {
  const material = `${input.sourceLang.toLowerCase()}|${input.targetLang.toLowerCase()}|${input.kind ?? "headline"}|${input.providerId}|${input.model}|${input.promptVersion}|${input.glossaryVer ?? glossaryVersion()}|${input.text.trim()}`;
  return `tr_${hashText64(material).slice(0, 24)}`;
}

// ---------------- Quality checks + glossary (PRJ-5696, PRJ-5695) ----------------

const NUMBER_RE = /\b\d[\d.,]*%?\b/g;
const QUOTE_RE = /["“”„«»]([^"“”„«»]+)["“”„«»]/g;
const ENTITY_IGNORE = new Set(["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "the", "this", "that", "we", "they", "he", "she", "it", "i"]);
const NEGATION_WORDS: Record<string, string[]> = {
  en: ["not", "no", "never", "without", "isn't", "aren't", "won't", "didn't", "doesn't"],
  es: ["no", "nunca", "sin", "tampoco"],
  fr: ["ne", "pas", "jamais", "sans"],
  de: ["nicht", "kein", "keine", "nie", "ohne"],
  ar: ["لا", "لم", "لن", "غير"],
  cy: ["ddim", "nid", "heb"],
};

export type TranslationIssueCode = "missing_number" | "invented_number" | "missing_entity" | "quote_mismatch" | "negation_mismatch";

export interface TranslationQualityIssue {
  code: TranslationIssueCode;
  detail: string;
}

export interface TranslationQualityCheck {
  version: string;
  ok: boolean;
  issues: TranslationQualityIssue[];
  checks: { numbers: boolean; entities: boolean; quotes: boolean; negation: boolean; glossaryTermsUsed: number };
  confidence: number;
  provenance: { version: string; ruleVersion: string; originalHash: string; translatedHash: string };
}

function normalizeNumber(n: string): string {
  return n.replace(/[,\s]/g, "").replace(/\.$/, "");
}

/** Number/name/quote/negation consistency checks against original + glossary. */
export function checkTranslationConsistency(input: {
  original: string;
  translated: string;
  sourceLang: string;
  targetLang: string;
  glossary?: TranslationGlossaryEntry[];
}): TranslationQualityCheck {
  const glossary = input.glossary ?? DEFAULT_TRANSLATION_GLOSSARY;
  const issues: TranslationQualityIssue[] = [];
  const origNums = new Set((input.original.match(NUMBER_RE) ?? []).map(normalizeNumber));
  const transNums = new Set((input.translated.match(NUMBER_RE) ?? []).map(normalizeNumber));
  for (const n of origNums) if (!transNums.has(n)) issues.push({ code: "missing_number", detail: `Number ${n} missing from translation` });
  for (const n of transNums) if (!origNums.has(n)) issues.push({ code: "invented_number", detail: `Number ${n} invented in translation` });
  // Entities: original proper nouns must be preserved (unchanged or via glossary target).
  const origEntities = extractEntities(input.original).filter((e) => !ENTITY_IGNORE.has(e.toLowerCase()));
  const lowerTranslated = input.translated.toLowerCase();
  let glossaryUsed = 0;
  for (const entity of origEntities) {
    const entry = glossary.find((g) => g.source.toLowerCase() === entity.toLowerCase() || g.source.toLowerCase().includes(entity));
    if (entry) {
      const target = entry.translations[input.targetLang.toLowerCase()];
      if (target && lowerTranslated.includes(target.toLowerCase())) {
        glossaryUsed++;
        continue;
      }
      if (entry.translations[input.targetLang.toLowerCase()] === input.translated && entity.length === input.translated.length) glossaryUsed++;
    }
    if (!lowerTranslated.includes(entity.toLowerCase())) {
      // Allow source form inside glossary target (e.g. "Autoridad del Río Example" contains Example)
      const preservedByGlossary = Boolean(entry?.translations[input.targetLang.toLowerCase()] && lowerTranslated.includes(entry.translations[input.targetLang.toLowerCase()]!.toLowerCase()));
      if (entity.length > 2 && !preservedByGlossary) issues.push({ code: "missing_entity", detail: `Entity "${entity}" not preserved or glossary-mapped` });
    } else {
      glossaryUsed++;
    }
  }
  const origQuotes = new Set(Array.from(input.original.matchAll(QUOTE_RE)).map((m) => m[1].trim().toLowerCase()));
  const transQuotes = new Set(Array.from(input.translated.matchAll(QUOTE_RE)).map((m) => m[1].trim().toLowerCase()));
  const quoteMismatch = origQuotes.size !== transQuotes.size || [...origQuotes].some((q) => !transQuotes.has(q) && /^\d[\d.,]*%?$/.test(q) === false && !input.translated.includes(q));
  if (quoteMismatch) issues.push({ code: "quote_mismatch", detail: `Quoted content mismatch (${origQuotes.size} -> ${transQuotes.size})` });
  const negSrc = (NEGATION_WORDS[input.sourceLang.toLowerCase()] ?? NEGATION_WORDS.en).filter((w) => new RegExp(`(^|\\W)${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\W|$)`, "i").test(input.original)).length;
  const negTgt = (NEGATION_WORDS[input.targetLang.toLowerCase()] ?? NEGATION_WORDS.en).filter((w) => new RegExp(`(^|\\W)${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\W|$)`, "i").test(input.translated)).length;
  if ((negSrc > 0) !== (negTgt > 0)) issues.push({ code: "negation_mismatch", detail: `Negation presence mismatch (source=${negSrc}, target=${negTgt})` });
  const checks = {
    numbers: !issues.some((i) => i.code === "missing_number" || i.code === "invented_number"),
    entities: !issues.some((i) => i.code === "missing_entity"),
    quotes: !issues.some((i) => i.code === "quote_mismatch"),
    negation: !issues.some((i) => i.code === "negation_mismatch"),
    glossaryTermsUsed: glossaryUsed,
  };
  const confidence = Math.max(0, Math.round((1 - issues.length * 0.2 - (origEntities.length > 0 ? 0 : 0.05)) * 100) / 100);
  return {
    version: TRANSLATION_QUALITY_VERSION,
    ok: issues.length === 0,
    issues,
    checks,
    confidence,
    provenance: { version: TRANSLATION_QUALITY_VERSION, ruleVersion: "number-entity-quote-negation-consistency", originalHash: hashText64(input.original).slice(0, 16), translatedHash: hashText64(input.translated).slice(0, 16) },
  };
}

export interface LanguageQualityReport {
  version: string;
  generatedAt: string;
  languagePair: string;
  targetLang: string;
  translationsChecked: number;
  passed: number;
  passRate: number;
  issuesByCode: Record<string, number>;
  humanReview: { sampled: number; required: number; complete: boolean };
  rankingEnabled: boolean;
  blockers: string[];
  policy: { minPassRate: number; minHumanReviews: number };
  notes: string[];
}

/** Per-language quality report; a language/rank pair is only enabled after pass-rate + human sampling gates. */
export function buildLanguageQualityReport(input: {
  targetLang: string;
  sourceLang?: string;
  checks: TranslationQualityCheck[];
  humanReviewSamples?: number;
  now?: Date;
  minPassRate?: number;
  minHumanReviews?: number;
}): LanguageQualityReport {
  const now = input.now ?? new Date();
  const minPassRate = input.minPassRate ?? 0.95;
  const minHumanReviews = input.minHumanReviews ?? 5;
  const checks = input.checks ?? [];
  const passed = checks.filter((c) => c.ok).length;
  const passRate = checks.length ? Math.round((passed / checks.length) * 10000) / 10000 : 0;
  const issuesByCode: Record<string, number> = {};
  for (const c of checks) for (const i of c.issues) issuesByCode[i.code] = (issuesByCode[i.code] ?? 0) + 1;
  const sampled = Math.max(0, Math.floor(input.humanReviewSamples ?? 0));
  const blockers: string[] = [];
  if (checks.length === 0) blockers.push("no_checked_translations");
  if (passRate < minPassRate) blockers.push(`pass_rate_below_${minPassRate}`);
  if (sampled < minHumanReviews) blockers.push("human_review_samples_incomplete");
  const pair = pairKey(input.sourceLang ?? "und", input.targetLang);
  return {
    version: TRANSLATION_QUALITY_VERSION,
    generatedAt: now.toISOString(),
    languagePair: pair,
    targetLang: input.targetLang.toLowerCase(),
    translationsChecked: checks.length,
    passed,
    passRate,
    issuesByCode,
    humanReview: { sampled, required: minHumanReviews, complete: sampled >= minHumanReviews },
    rankingEnabled: blockers.length === 0,
    blockers,
    policy: { minPassRate, minHumanReviews },
    notes: ["Ranking for a language stays disabled until pass rate and human review sampling gates pass.", "Unsupported languages are marked unavailable rather than fabricated."],
  };
}

// ---------------- Routing/cache/cost ledger (PRJ-5698) ----------------

export interface TranslationSpendLedger {
  version: string;
  month: string; // YYYY-MM
  byPair: Record<string, { calls: number; cacheHits: number; chars: number; usd: number; savedUsd: number }>;
  byProvider: Record<string, { calls: number; chars: number; usd: number }>;
}

export function createTranslationSpendLedger(now: Date = new Date()): TranslationSpendLedger {
  return { version: TRANSLATION_SPEND_VERSION, month: now.toISOString().slice(0, 7), byPair: {}, byProvider: {} };
}

export interface TranslationRecord {
  version: string;
  unitId: string;
  kind: TranslationUnitKind;
  sourceLang: string;
  targetLang: string;
  originalText: string;
  translatedText: string;
  providerId: string;
  provider: string;
  model: string;
  promptVersion: string;
  glossaryVersion: string;
  quality: TranslationQualityCheck;
  cacheKey: string;
  provenance: { version: string; inputHash: string; timestamp: string; confidence: number };
}

export type TranslationOutcomeStatus = "translated" | "cache_hit" | "degraded" | "skipped" | "failed";

export interface TranslationOutcome {
  status: TranslationOutcomeStatus;
  record: TranslationRecord | null;
  cacheHit: boolean;
  degraded: boolean;
  degradedFlags: string[];
  mode: TranslationMode;
  reason: string | null;
  estimatedCostUsd: number;
  savedUsd: number;
  spend: TranslationSpendLedger;
  notes: string[];
}

function estimateTranslationCost(provider: TranslationProviderPolicy, chars: number): number {
  return Math.round(((chars / 1000) * provider.costPer1kCharsUsd) * 1_000_000) / 1_000_000;
}

function ensurePair(ledger: TranslationSpendLedger, pair: string) {
  if (!ledger.byPair[pair]) ledger.byPair[pair] = { calls: 0, cacheHits: 0, chars: 0, usd: 0, savedUsd: 0 };
  return ledger.byPair[pair];
}

/** Translate one unit through routing/cache/cap pipeline; repeat calls hit cache, cap breach degrades to headline-only. */
export async function runTranslationTask(input: {
  unitId: string;
  kind?: TranslationUnitKind;
  sourceLang: string;
  targetLang: string;
  text: string;
  mode?: TranslationMode;
  providers?: TranslationProviderPolicy[];
  cache?: TranslationCache;
  ledger?: TranslationSpendLedger;
  env?: Record<string, string | undefined>;
  glossary?: TranslationGlossaryEntry[];
  now?: Date;
  execute: (provider: TranslationProviderPolicy, text: string) => { translatedText: string; confidence?: number } | Promise<{ translatedText: string; confidence?: number }>;
}): Promise<TranslationOutcome> {
  const now = input.now ?? new Date();
  const kind = input.kind ?? "headline";
  const mode = input.mode ?? "headline_summary";
  const providers = input.providers ?? DEFAULT_TRANSLATION_PROVIDERS;
  const cache = input.cache ?? createTranslationCache();
  const ledger: TranslationSpendLedger = input.ledger ?? createTranslationSpendLedger(now);
  const policy = resolveTranslationRoutingPolicy(input.env ?? {}, providers);
  const glossary = input.glossary ?? DEFAULT_TRANSLATION_GLOSSARY;
  const pair = pairKey(input.sourceLang, input.targetLang);
  const base = { mode, cacheHit: false, degraded: false, degradedFlags: [] as string[], estimatedCostUsd: 0, savedUsd: 0, spend: ledger };
  if (kind === "body" && mode !== "body_on_demand") {
    return { ...base, status: "skipped", record: null, reason: "body_on_demand_required", notes: ["Body translation requires mode=body_on_demand."] };
  }
  if (!input.text?.trim()) return { ...base, status: "failed", record: null, reason: "empty_text", notes: ["Empty text cannot be translated."] };
  const route = selectTranslationRoute({ sourceLang: input.sourceLang, targetLang: input.targetLang, charCount: input.text.length, providers });
  if (!route.selected) return { ...base, status: "failed", record: null, reason: route.reason, notes: ["No enabled provider supports this language pair/input size."] };
  const key = computeTranslationCacheKey({ text: input.text, sourceLang: input.sourceLang, targetLang: input.targetLang, kind, providerId: route.selected.providerId, model: route.selected.model, promptVersion: route.selected.promptVersion, glossaryVer: glossaryVersion(glossary) });
  const cached = cache.records[key];
  if (cached) {
    cached.hitCount += 1;
    const pairRec = ensurePair(ledger, pair);
    pairRec.cacheHits += 1;
    pairRec.savedUsd = Math.round((pairRec.savedUsd + cached.savedUsd) * 1_000_000) / 1_000_000;
    return { ...base, status: "cache_hit", record: { ...cached, quality: { ...cached.quality } }, cacheHit: true, savedUsd: cached.savedUsd, reason: "content_hash_cache_hit", notes: ["Repeat translation served from cache; no provider call."] };
  }
  // Cap check per pair: estimate cost using selected provider.
  const pairRec = ensurePair(ledger, pair);
  const estCost = estimateTranslationCost(route.selected, input.text.length);
  const capRaw = input.env?.[`TRANSLATION_MONTHLY_CAP_USD_${pair.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`];
  const pairCap = capRaw !== undefined && Number.isFinite(Number(capRaw)) ? Math.max(0, Number(capRaw)) : policy.monthlyCapUsd;
  if (route.selected.costPer1kCharsUsd > 0 && pairRec.usd + estCost > pairCap + 1e-9) {
    const flags = [`translation_cap_breached:${pair}`, `degrade:${TRANSLATION_DEGRADE_MODE}`];
    return { ...base, status: "degraded", record: null, degraded: true, degradedFlags: flags, estimatedCostUsd: 0, reason: "monthly_cap_breached", notes: ["Monthly translation cap breached; degraded to headline-only without provider call."] };
  }
  let lastError: string | null = null;
  for (const provider of route.candidates) {
    try {
      const out = await input.execute(provider, input.text);
      const translatedText = String(out?.translatedText ?? "");
      if (!translatedText.trim()) throw new Error("empty translation output");
      const quality = checkTranslationConsistency({ original: input.text, translated: translatedText, sourceLang: input.sourceLang, targetLang: input.targetLang, glossary });
      const cost = estimateTranslationCost(provider, input.text.length);
      const providerRec = ledger.byProvider[provider.providerId] ?? { calls: 0, chars: 0, usd: 0 };
      providerRec.calls += 1;
      providerRec.chars += input.text.length;
      providerRec.usd = Math.round((providerRec.usd + cost) * 1_000_000) / 1_000_000;
      ledger.byProvider[provider.providerId] = providerRec;
      pairRec.calls += 1;
      pairRec.chars += input.text.length;
      pairRec.usd = Math.round((pairRec.usd + cost) * 1_000_000) / 1_000_000;
      const record: TranslationRecord = {
        version: TRANSLATION_VERSION,
        unitId: input.unitId,
        kind,
        sourceLang: input.sourceLang.toLowerCase(),
        targetLang: input.targetLang.toLowerCase(),
        originalText: input.text,
        translatedText,
        providerId: provider.providerId,
        provider: provider.provider,
        model: provider.model,
        promptVersion: provider.promptVersion,
        glossaryVersion: glossaryVersion(glossary),
        quality,
        cacheKey: key,
        provenance: { version: TRANSLATION_VERSION, inputHash: hashText64(input.text).slice(0, 16), timestamp: now.toISOString(), confidence: typeof out.confidence === "number" ? Math.max(0, Math.min(1, out.confidence)) : provider.qualityScore },
      };
      cache.records[key] = { ...record, cacheKey: key, createdAt: now.toISOString(), hitCount: 0, savedUsd: cost };
      return { ...base, status: "translated", record, estimatedCostUsd: cost, reason: null, notes: [route.reason] };
    } catch (err) {
      lastError = (err as Error)?.message ?? "provider error";
    }
  }
  return { ...base, status: "failed", record: null, reason: lastError ?? "all_providers_failed", notes: ["All translation providers failed; ingestion continues with original headline."] };
}

export interface TranslationSpendDashboard {
  version: string;
  month: string;
  generatedAt: string;
  policy: { monthlyCapUsd: number; paidProvidersAllowed: boolean; degradeMode: typeof TRANSLATION_DEGRADE_MODE };
  totals: { calls: number; cacheHits: number; chars: number; usd: number; savedUsd: number; cacheHitRate: number };
  byLanguage: { pair: string; calls: number; cacheHits: number; chars: number; usd: number; savedUsd: number; capUsd: number; capBreached: boolean }[];
  byProvider: { providerId: string; calls: number; chars: number; usd: number }[];
  alerts: { code: "translation_cap_breach" | "translation_cache_savings"; severity: "warning" | "info"; message: string; pair?: string }[];
  notes: string[];
}

export function buildTranslationSpendDashboard(input: { ledger: TranslationSpendLedger; env?: Record<string, string | undefined>; now?: Date }): TranslationSpendDashboard {
  const now = input.now ?? new Date();
  const policy = resolveTranslationRoutingPolicy(input.env ?? {});
  const pairs = Object.keys(input.ledger.byPair).sort();
  const byLanguage = pairs.map((pair) => {
    const r = input.ledger.byPair[pair];
    const capRaw = input.env?.[`TRANSLATION_MONTHLY_CAP_USD_${pair.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`];
    const capUsd = capRaw !== undefined && Number.isFinite(Number(capRaw)) ? Math.max(0, Number(capRaw)) : policy.monthlyCapUsd;
    return { pair, calls: r.calls, cacheHits: r.cacheHits, chars: r.chars, usd: Math.round(r.usd * 1_000_000) / 1_000_000, savedUsd: Math.round(r.savedUsd * 1_000_000) / 1_000_000, capUsd, capBreached: r.usd >= capUsd && capUsd >= 0 && r.usd > 0 };
  });
  const byProvider = Object.keys(input.ledger.byProvider).sort().map((providerId) => ({ providerId, ...input.ledger.byProvider[providerId] }));
  const calls = byLanguage.reduce((s, p) => s + p.calls, 0);
  const cacheHits = byLanguage.reduce((s, p) => s + p.cacheHits, 0);
  const chars = byLanguage.reduce((s, p) => s + p.chars, 0);
  const usd = Math.round(byLanguage.reduce((s, p) => s + p.usd, 0) * 1_000_000) / 1_000_000;
  const savedUsd = Math.round(byLanguage.reduce((s, p) => s + p.savedUsd, 0) * 1_000_000) / 1_000_000;
  const alerts: TranslationSpendDashboard["alerts"] = [];
  for (const p of byLanguage) if (p.capBreached) alerts.push({ code: "translation_cap_breach", severity: "warning", pair: p.pair, message: `Translation spend $${p.usd} for ${p.pair} reached cap $${p.capUsd}; degrade to headline-only.` });
  if (savedUsd > 0) alerts.push({ code: "translation_cache_savings", severity: "info", message: `Translation cache hits saved $${savedUsd}.` });
  return {
    version: TRANSLATION_SPEND_VERSION,
    month: input.ledger.month,
    generatedAt: now.toISOString(),
    policy: { monthlyCapUsd: policy.monthlyCapUsd, paidProvidersAllowed: policy.paidProvidersAllowed, degradeMode: TRANSLATION_DEGRADE_MODE },
    totals: { calls, cacheHits, chars, usd, savedUsd, cacheHitRate: calls + cacheHits > 0 ? Math.round((cacheHits / (calls + cacheHits)) * 10000) / 10000 : 0 },
    byLanguage,
    byProvider,
    alerts,
    notes: ["Cost dashboard reports spend per language pair and cache savings.", "Cap breach degrades to headline-only with flags rather than overspending."],
  };
}
