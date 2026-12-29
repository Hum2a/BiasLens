# Multilingual model routing for sentiment/emotion/topics (PRJ-5699)

- **Versions:** `multilingual-routing-v1`, `multilingual-quality-v1` (`packages/shared/src/multilingualRouting.ts`).
- **Exposure:** `GET /api/v1/multilingual/routing` returns models, tasks, capability matrix and sample decisions.

## Policy and routing

Default production models are deterministic-core ($0): `multilingual-core-sentiment`, `multilingual-core-emotion`, `multilingual-core-topics`, each validated for `en, cy, es, fr, de` with per-language built-in quality scores and `minQuality 0.8`, `minSample 5`. `routeMultilingualTask({task, language})` picks the highest validated per-language quality model (tie: lower cost then modelId) when quality is known/above floor or an explicit validated language quality report exists. Otherwise returns `status:"unavailable"`, `available:false`, `featurePolicy:"unavailable"`, `model:null`, explicit reason (`language_not_supported`, `missing_language_quality`, `quality_not_validated:<status>`) — **never fabricated scores**. Languages such as `ja`/`hi` are unsupported and explicitly unavailable.

## Per-language quality validation

`evaluateLanguageFeatureQuality({task, language, predictions})` computes sample-size, accuracy, per-label precision/recall/F1 and status (`validated` if sample ≥ minSample and accuracy ≥ threshold; `insufficient_sample`; `below_threshold`) with blockers. Only `validated` reports enable routing for that language/task. `buildLanguageCapabilityMatrix({languages, reports})` emits rows for every language × task with `status: validated|unavailable`, accuracy and reason.

`runMultilingualTask` calls the executor only when routing is available and stamps model (`modelId`/provider/model/promptVersion) + provenance (input hash, timestamp, confidence); unavailable languages return `status:"unavailable"`, `value:null`, no executor call.

## Limitations

- Built-in quality scores for the deterministic core are conservative seeds; real multilingual validation requires human-labelled data per language (live shadow evaluation remains external).
- No paid multilingual providers are enabled under the $0 policy; adding them requires registry entries + validated per-language quality reports.
- Language detection outside the route input is handled by existing `core/language.ts`; unknown languages resolve to unavailable.
