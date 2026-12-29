# Translation routing, caching, cost control and quality checks (PRJ-5695, PRJ-5696, PRJ-5698)

- **Versions:** `translation-v1`, `translation-routing-v1`, `translation-quality-v1`, `translation-spend-v1`, `translation-glossary-v1` (`packages/shared/src/translation.ts`).
- **API:** public `GET /api/v1/translation/policy` exposes routing policy, default units (headline+summary), body-on-demand policy, glossary + glossary version, quality gates and provider registry.
- **Policy:** deterministic/offline default provider `deterministic-glossary-v1` (provider `deterministic-core`, model `translation-rules-v1`, prompt `translate-template-v1`, $0 cost, latency 8ms, pairs `es->en`, `fr->en`, `de->en`, `ar->en`, `cy->en`). Paid providers are disabled unless explicitly approved; monthly cap defaults $0. No network or paid translation calls in v1.

## Units, records & original preservation (PRJ-5695)

`resolveTranslationUnits(content, mode)` returns headline+summary by default; body is only included with `mode:"body_on_demand"`. `runTranslationTask` rejects body units unless body-on-demand (`status:"skipped"`, `reason:"body_on_demand_required"`). Every `TranslationRecord` stores `originalText` alongside `translatedText`, provider/model/promptVersion/glossaryVersion, quality check, cache key and provenance (`inputHash`, timestamp, confidence) so the bundle/UI can always show the original next to the translation. Placeholder handling: glossary terms map names per target language; numbers/quotes/names are verified by quality checks.

## Quality checks, glossary & language reports (PRJ-5696)

`DEFAULT_TRANSLATION_GLOSSARY` maintains entity/terminology entries (source + per-language translations), versioned via `glossaryVersion` hash. `checkTranslationConsistency` extracts numbers, proper-noun entities, quoted strings and negation presence from original and translation and reports typed issues: `missing_number`, `invented_number`, `missing_entity`, `quote_mismatch`, `negation_mismatch`; each check returns `ok`, per-check booleans, glossaryTermsUsed, confidence and provenance hashes. `buildLanguageQualityReport` aggregates checks per language pair (`passRate`, `issuesByCode`, `humanReview {sampled, required}`, `blockers`) and sets `rankingEnabled:true` only when there is at least one checked translation, pass rate ≥0.95 and ≥5 human-reviewed samples; otherwise ranking stays disabled with explicit blockers. Seeded errors (dropped number, wrong name, flipped negation, altered quote) are caught in tests.

## Routing, cache, caps & spend dashboard (PRJ-5698)

`selectTranslationRoute` picks the cheapest enabled provider supporting the language pair within `maxCharsPerRequest` (tie-break quality desc, providerId). `computeTranslationCacheKey` hashes source/target language, unit kind, text content + provider/model/prompt/glossary version; `createTranslationCache` stores records with hit counts and saved USD. Repeat calls return `status:"cache_hit"` with `cacheHit:true`, no executor call and save the theoretical provider cost. `createTranslationSpendLedger`/`buildTranslationSpendDashboard` report totals and `byLanguage` per-pair calls/cacheHits/chars/usd/savedUsd/capUsd/capBreached plus `byProvider`. When adding a paid call would exceed the monthly cap (global `TRANSLATION_MONTHLY_CAP_USD` or per-pair `TRANSLATION_MONTHLY_CAP_USD_<PAIR>`), `runTranslationTask` returns `status:"degraded"`, `degraded:true`, flags `translation_cap_breached:<pair>` + `degrade:headline_only`, `degradeMode:"headline_only"` and makes no provider call.

## Limitations

- Deterministic v1 provider is offline rule/glossary-based; real machine translation provider integrations and live shadow samples are external follow-up pending provider choice/approval.
- Per-pair quality reports are produced from checked fixture translations; real human review sampling workflow needs reviewers/UI.
- Cache/ledger are in-process/request-scoped in v1 (no shared D1/KV table yet); persistence wiring is follow-up.
