# Language detection and translation boundaries (PRJ-6078)

- **Version:** `language-boundaries-v1` (`packages/core/src/languageBoundaries.ts`; `buildLanguageBoundaryRecord`, `resolveLanguageBoundaryPolicy`, `languageBoundaryCosts`).
- **Related:** deterministic detector in `packages/core/src/language.ts`; translation routing/cache/quality/cost in `packages/shared/src/translation.ts` and `docs/ops/TRANSLATION_ROUTING_QUALITY.md`; multilingual display routing in `docs/ops/MULTILINGUAL_ROUTING.md`.

## Boundaries

| Rule | Behaviour |
| --- | --- |
| Detect locally where possible | `detectLanguage` runs deterministically (declared hint, stopword/character heuristics, mixed/unknown `und` low-confidence flag) with no network/paid calls. |
| Store original always | `record.original = { language, headline, summary }` is retained unchanged; translated fields never replace it. |
| Translate limit | Automatic translations cover `headline` and `summary` only (`translatedFields`), and only for defined surfaces (`LANGUAGE_BOUNDARY_SURFACES`, default `feed,cluster,meme_brief`). |
| Body on demand | `bodyPolicy: "on_demand"` / `bodyTranslation: "on_demand_only"`; article bodies are never auto-translated. |
| Label machine translation | Every translated field has `label: "machine_translated"` and its `originalText` alongside `translatedText`. |
| Version translator/model | Each translated field records `translator: { providerId, model, promptVersion, glossaryVersion }` and `translatorVersion = providerId:model:promptVersion:glossaryVersion`, plus status/quality/cache key/provenance from the translation ledger. |
| $0 spend | `paidTranslationAllowed: false` in v1; the default translator is the deterministic free `deterministic-glossary-v1` provider. |

Unsupported pairs or unknown source languages (`und`) are not force-translated: no translated field is emitted when the translator returns no record.

## Cost per language

`languageBoundaryCosts({ ledger, env, now })` returns the shared `translation-spend-v1` dashboard (`buildTranslationSpendDashboard`) from the translation spend ledger, with per-language-pair calls, characters, cost in USD and caps, plus totals. In v1 all pairs report `$0` because only the deterministic provider is enabled, making per-language cost measurable without paid spend.

## Tests

`packages/core/test/language-boundaries.test.ts` covers multilingual fixtures (es/fr/de/cy), original preservation, surface filtering, machine-translation labelling and version stamps, summary vs headline translation, same-language skip, unknown/unsupported skip, and per-language cost reporting.
