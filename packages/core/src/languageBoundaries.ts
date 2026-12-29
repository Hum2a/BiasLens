import {
  buildTranslationSpendDashboard,
  createTranslationCache,
  createTranslationSpendLedger,
  runTranslationTask,
  type TranslationCache,
  type TranslationSpendDashboard,
  type TranslationSpendLedger,
} from "@biaslens/shared";
import { detectLanguage, type LanguageDetection } from "./language";

/**
 * Language detection and translation boundaries (PRJ-6078).
 * - detect locally/deterministically; store the original headline/summary always;
 * - translate headline/summary only for defined surfaces; body only on demand;
 * - label every machine translation and retain translator/model/prompt/glossary versions;
 * - cost per language is measurable from the translation spend ledger.
 */
export const LANGUAGE_BOUNDARIES_VERSION = "language-boundaries-v1";

export interface LanguageBoundaryPolicy {
  version: string;
  originalAlwaysStored: true;
  translatedFields: ("headline" | "summary")[];
  bodyPolicy: "on_demand";
  defaultSurfaces: string[];
  markMachineTranslated: true;
  label: "machine_translated";
  paidTranslationAllowed: false;
}

export function resolveLanguageBoundaryPolicy(env: Record<string, string | undefined> = {}): LanguageBoundaryPolicy {
  const surfaces = (env.LANGUAGE_BOUNDARY_SURFACES ?? "feed,cluster,meme_brief")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    version: LANGUAGE_BOUNDARIES_VERSION,
    originalAlwaysStored: true,
    translatedFields: ["headline", "summary"],
    bodyPolicy: "on_demand",
    defaultSurfaces: surfaces.length ? surfaces : ["feed", "cluster", "meme_brief"],
    markMachineTranslated: true,
    label: "machine_translated",
    paidTranslationAllowed: false,
  };
}

export interface BoundaryTranslationField {
  field: "headline" | "summary";
  kind: "headline" | "summary";
  targetLanguage: string;
  originalText: string;
  translatedText: string;
  label: "machine_translated";
  translator: { providerId: string; model: string; promptVersion: string; glossaryVersion: string };
  translatorVersion: string;
  status: string;
  qualityOk: boolean;
  cacheKey: string | null;
  provenance: { inputHash: string; timestamp: string; confidence: number } | null;
}

export interface LanguageBoundaryRecord {
  version: string;
  articleId: string;
  detected: LanguageDetection;
  original: { language: string; headline: string; summary: string | null };
  translated: BoundaryTranslationField[];
  surfacesAllowed: string[];
  bodyTranslation: "on_demand_only";
  notes: string[];
}

export interface BuildLanguageBoundaryInput {
  articleId: string;
  headline: string;
  summary?: string | null;
  declaredLanguage?: string | null;
  targetLanguages: string[];
  surfaces?: string[];
  env?: Record<string, string | undefined>;
  cache?: TranslationCache;
  ledger?: TranslationSpendLedger;
  now?: Date;
  /** Injected deterministic/free translator (no paid network calls in v1). */
  execute?: (provider: { providerId: string; model: string; promptVersion: string }, text: string) => { translatedText: string; confidence?: number } | Promise<{ translatedText: string; confidence?: number }>;
}

/** Build a language boundary record: original preserved, machine translations labelled + versioned. */
export async function buildLanguageBoundaryRecord(input: BuildLanguageBoundaryInput): Promise<LanguageBoundaryRecord> {
  const policy = resolveLanguageBoundaryPolicy(input.env ?? {});
  const summary = input.summary ?? null;
  const detected = detectLanguage(`${input.headline} ${summary ?? ""}`.trim(), input.declaredLanguage ?? undefined);
  const original = { language: detected.language, headline: input.headline, summary };
  const translated: BoundaryTranslationField[] = [];
  const cache = input.cache ?? createTranslationCache();
  const ledger = input.ledger ?? createTranslationSpendLedger(input.now ?? new Date());
  const now = input.now ?? new Date();
  const execute = input.execute ?? ((_provider, text) => ({ translatedText: text, confidence: 0.4 }));

  for (const targetLanguage of input.targetLanguages) {
    if (!targetLanguage || targetLanguage.toLowerCase() === detected.language.toLowerCase() || detected.language === "und") continue;
    for (const field of policy.translatedFields) {
      const text = field === "headline" ? input.headline : summary;
      if (!text?.trim()) continue;
      const outcome = await runTranslationTask({
        unitId: `${input.articleId}:${field}:${targetLanguage}`,
        kind: field,
        sourceLang: detected.language,
        targetLang: targetLanguage,
        text,
        mode: "headline_summary",
        cache,
        ledger,
        env: input.env,
        now,
        execute: (provider, value) => execute(provider, value),
      });
      if (!outcome.record) continue;
      const rec = outcome.record;
      translated.push({
        field,
        kind: field,
        targetLanguage: targetLanguage.toLowerCase(),
        originalText: rec.originalText,
        translatedText: rec.translatedText,
        label: policy.label,
        translator: {
          providerId: rec.providerId,
          model: rec.model,
          promptVersion: rec.promptVersion,
          glossaryVersion: rec.glossaryVersion,
        },
        translatorVersion: `${rec.providerId}:${rec.model}:${rec.promptVersion}:${rec.glossaryVersion}`,
        status: outcome.status,
        qualityOk: rec.quality.ok,
        cacheKey: rec.cacheKey,
        provenance: rec.provenance,
      });
    }
  }

  return {
    version: LANGUAGE_BOUNDARIES_VERSION,
    articleId: input.articleId,
    detected,
    original,
    translated,
    surfacesAllowed: input.surfaces ? input.surfaces.filter((s) => policy.defaultSurfaces.includes(s)) : policy.defaultSurfaces,
    bodyTranslation: "on_demand_only",
    notes: [
      "Original headline/summary are always stored and displayed alongside translations.",
      "Translated fields are labelled machine_translated and carry translator/model/prompt/glossary versions.",
      "Body translation is never automatic; request body_on_demand explicitly.",
      policy.paidTranslationAllowed ? "Paid translation allowed by policy." : "Paid translation providers remain disabled under the $0 spend policy.",
    ],
  };
}

/** Cost per language from the shared translation spend dashboard. */
export function languageBoundaryCosts(input: { ledger: TranslationSpendLedger; env?: Record<string, string | undefined>; now?: Date }): TranslationSpendDashboard {
  return buildTranslationSpendDashboard(input);
}
