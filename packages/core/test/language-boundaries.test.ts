import { describe, expect, it } from "vitest";
import { createTranslationCache, createTranslationSpendLedger } from "@biaslens/shared";
import { LANGUAGE_BOUNDARIES_VERSION, buildLanguageBoundaryRecord, languageBoundaryCosts, resolveLanguageBoundaryPolicy } from "../src/index";

const NOW = new Date("2026-12-29T12:00:00Z");

const FIXTURES = [
  { lang: "es", headline: "el gobierno y la nueva politica para las familias en el pais", translated: "the government and the new policy for families in the country" },
  { lang: "fr", headline: "le gouvernement et la nouvelle politique pour les ecoles et les familles", translated: "the government and the new policy for schools and families" },
  { lang: "de", headline: "die regierung und die neue politik ist nicht mit der stadt und den familien", translated: "the government and the new policy is not with the city and the families" },
  { lang: "cy", headline: "mae'r llywodraeth wedi dweud y bydd y cyngor yn cyhoeddi rheolau newydd", translated: "the government has said that the council will publish new rules" },
];

describe("Language detection and translation boundaries (PRJ-6078)", () => {
  it("detects multilingual fixtures, preserves originals and labels/versions machine translations for headline and summary only", async () => {
    expect(LANGUAGE_BOUNDARIES_VERSION).toBe("language-boundaries-v1");
    const policy = resolveLanguageBoundaryPolicy({});
    expect(policy).toMatchObject({ originalAlwaysStored: true, translatedFields: ["headline", "summary"], bodyPolicy: "on_demand", markMachineTranslated: true, label: "machine_translated", paidTranslationAllowed: false });
    expect(resolveLanguageBoundaryPolicy({ LANGUAGE_BOUNDARY_SURFACES: "feed" }).defaultSurfaces).toEqual(["feed"]);

    const ledger = createTranslationSpendLedger(NOW);
    const cache = createTranslationCache();
    for (const fixture of FIXTURES) {
      const summary = `${fixture.headline} update`;
      const record = await buildLanguageBoundaryRecord({
        articleId: `a-${fixture.lang}`,
        headline: fixture.headline,
        summary,
        declaredLanguage: fixture.lang,
        targetLanguages: ["en", fixture.lang],
        surfaces: ["feed", "unknown_surface", "meme_brief"],
        cache,
        ledger,
        now: NOW,
        execute: (_provider, text) => ({ translatedText: text === fixture.headline ? fixture.translated : `${fixture.translated} update`, confidence: 0.9 }),
      });
      expect(record.version).toBe(LANGUAGE_BOUNDARIES_VERSION);
      expect(record.detected).toMatchObject({ language: fixture.lang, lowConfidence: false });
      expect(record.original).toEqual({ language: fixture.lang, headline: fixture.headline, summary });
      expect(record.surfacesAllowed).toEqual(["feed", "meme_brief"]);
      expect(record.bodyTranslation).toBe("on_demand_only");
      // Same-language target is skipped; headline + summary translated and labelled.
      const headline = record.translated.find((t) => t.field === "headline");
      const summaryField = record.translated.find((t) => t.field === "summary");
      expect(record.translated.every((t) => t.targetLanguage === "en")).toBe(true);
      expect(headline).toMatchObject({
        field: "headline",
        targetLanguage: "en",
        originalText: fixture.headline,
        translatedText: fixture.translated,
        label: "machine_translated",
        translator: { providerId: "deterministic-glossary-v1", model: "translation-rules-v1", promptVersion: "translate-template-v1" },
      });
      expect(headline?.translatorVersion).toContain("deterministic-glossary-v1:translation-rules-v1:translate-template-v1:translation-glossary-v1");
      expect(headline?.qualityOk).toBe(true);
      expect(summaryField).toMatchObject({ field: "summary", originalText: summary });
      expect(record.notes.join(" ")).toContain("Original headline/summary are always stored");
      expect(record.notes.join(" ")).toContain("$0 spend policy");
    }

    const costs = languageBoundaryCosts({ ledger, env: {}, now: NOW });
    expect(costs.byLanguage.map((l) => l.pair).sort()).toEqual(["cy->en", "de->en", "es->en", "fr->en"]);
    for (const pair of costs.byLanguage) {
      expect(pair.calls).toBe(2);
      expect(pair.chars).toBeGreaterThan(0);
      expect(pair.usd).toBe(0);
    }
    expect(costs.totals.calls).toBe(8);
  });

  it("does not invent a translation when the source language is unknown or the pair is unsupported", async () => {
    const unknown = await buildLanguageBoundaryRecord({ articleId: "a-und", headline: "zxqv blorp", targetLanguages: ["en"], now: NOW });
    expect(unknown.detected).toMatchObject({ language: "und", lowConfidence: true });
    expect(unknown.translated).toEqual([]);
    expect(unknown.original.headline).toBe("zxqv blorp");
    const unsupported = await buildLanguageBoundaryRecord({ articleId: "a-ja", headline: "政府は新しい計画を発表しました", declaredLanguage: "ja", targetLanguages: ["en"], now: NOW });
    expect(unsupported.translated).toEqual([]);
  });
});
