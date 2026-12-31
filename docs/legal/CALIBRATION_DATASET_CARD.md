# Calibration dataset card (PRJ-5819)

- **Version:** 1.2 (2026-12-30)
- **Maintainer:** BiasLens (Humza) — biaslens@humza.website
- **Purpose:** document the provenance, contents, labelling method, measured agreement/acceptance thresholds and limitations of the offline calibration/eval datasets used by the `scores-v1`, `lean-v1`, `emotions-v1`, `labels-v1`, `uk-relevance-v1`, `keyphrases-v1` and MemeBrief 1.0 contracts.
- **Licence/use:** internal evaluation fixtures only; synthetic or headline-length metadata (no full article text, no paywalled content, no publisher images). Not a representative sample of live news traffic.

## Datasets and provenance

| File | Records | What it contains | Provenance / labelling |
| --- | --- | --- | --- |
| `fixtures/evals/bias-eval.json` | 6 labelled headlines + pairwise inter-rater key (`raterA`, `raterB`) | Left/centre/right anchored examples for the framing cue model plus double-labelled agreement sample | Synthetic headlines written to exercise cue anchors; two independent rater passes recorded in the fixture; disagreements adjudicated by rule review (see `docs/legal/EVALS_AND_FAIRNESS.md`). |
| `fixtures/evals/calibration-gold.json` | 144 headlines (108 real, 36 invented) | Lean, meme potential, sensationalism and risk, with anchored definitions for each level | Labelled twice by two AI models, blind to each other and to the live scores. No person has labelled it yet. Headlines and source names only. Results and how to label: `docs/ops/CALIBRATION_REPORT.md` (PRJ-5812 to PRJ-5815). |
| `fixtures/evals/calibration-temporal.json` | 128 real headlines from three parts of one week | The same four scales, grouped by period to show drift | Picked at random (at most 14 per outlet and period), then labelled twice by two AI models, blind to each other and to the scores. No person has labelled it. Headlines, dates and source names only (PRJ-5816). |
| `fixtures/evals/emotion-calibration.json` | 20 headlines (18 across 6 emotions + 2 neutral) | Dominant-emotion calibration set for outrage, fear, joy, disgust, awe, schadenfreude and neutral | Hand-labelled fictional headlines; no real persons; anchor terms documented in `packages/core/src/emotions.ts`. |
| `fixtures/evals/meme-safety.json` | Edge-case caption set | Caption guardrail edge cases (hard blocks, injection, neutral-voice, source URL) | Authored adversarial/edge-case cases with expected codes; reviewed against `packages/shared/src/captions.ts` rules. |
| `fixtures/evals/injection.json` | Prompt-injection and markup cases | Feed items containing injection phrases/markup to verify sanitisation and guardrails | Adversarial fixtures written from the threat model in `docs/legal/MISINFORMATION_POLICY.md`. |
| `fixtures/evals/golden-clusters.json` | Labelled cluster corpus | Pairwise clustering ground truth used for precision/recall/F1 | Hand-labelled cluster membership over fixture articles. |
| `fixtures/evals/golden-parse.json` | 8 recorded fixtures / 30 parsed items | Parser contract goldens (RSS/Atom/RDF/JSON Feed/news sitemap/GDELT/Guardian API) | Recorded offline fixtures in `fixtures/`; golden outputs regenerated deliberately via `npm run fixtures:update-golden`. |
| `fixtures/evals/summary-snapshots.json` | 8 ranked snapshot items | Agent regression snapshots for summaries/briefs/captions | Generated deterministically from offline fixtures at a fixed clock (`2026-12-28T12:30:00Z`). |
| `fixtures/evals/ner-eval.json` | 6 labelled headline/excerpt samples | Gold named-entity mentions with type and exact substring spans (people, orgs, places) | Hand-labelled UK news-style examples; spans verified against source text; mention-level F1 gate ≥ 0.80 (PRJ-5688). |
| `fixtures/evals/topic-eval.json` | 12 multi-label headlines | Expected top-level topic label sets (including multi-label pairs) | Hand-labelled fixture; per-label F1 floor ≥ 0.75 (PRJ-5687). |
| `fixtures/evals/sentiment-divergence.json` | 8 headline/excerpt cases | Expected `flagged` and `direction` (angry headline/neutral body, neutral/positive, aligned, no-excerpt) | Hand-labelled metadata-only excerpt cases (body = feed excerpt); (PRJ-5680). |
| `fixtures/evals/emotion-framing.json` | 8 event-vs-framing cases | Expected framing (charge ≥ 30) and event severity (charge ≥ 20) flags | Hand-labelled anchored examples; framing/event precision & recall floors ≥ 0.85 (PRJ-5752). |
| `fixtures/evals/lean-calibration.json` | 24 lean-axis cases (incl. 3 neutral, 9 quoted or own-words, 3 satire) | Anchored targets for topic lean, framing lean and institutional trust (-90/0/90) | Hand-labelled synthetic headlines against leanRubrics anchors; MAE thresholds and midpoint calibration (PRJ-5737/5740/5743). |
| `fixtures/evals/satire-eval.json` | 17 satire cases | Expected satire/borderline/kind labels for known satire sources, general-outlet cues and straight-news negatives | Hand-labelled fixture covering registry and article classifier behaviours (PRJ-5674). |
| `fixtures/evals/syndication-eval.json` | 7 labelled pairs (4 syndicated, 3 independent) | Expected syndicated vs independent copies (agency credits/boilerplate/exact title+date) | Hand-labelled synthetic pairs; grouping precision gate >= 0.90 (PRJ-5619). |
| `fixtures/evals/personas-eval.json` | 8 persona/absurdity cases | Expected topPersona (or null) and absurdityHigh flag | Hand-labelled synthetic headlines against persona/absurdity anchors; accuracy + span verification gates (PRJ-5758). |
| `fixtures/evals/numeric-claims-eval.json` | 22 numeric claim fixtures | Expected kind/value/canonical/unit/currency/range or vague quantifier | Hand-labelled UK money/percentage/date/quantity/range/vague examples; ≥95% normalisation gate (PRJ-5653). |
| `fixtures/evals/check-worthiness-eval.json` | 12 claims (4 important, 8 noise) | Human-labelled important flag | Synthetic claims for top-decile check-worthiness evaluation; ≥75% important share in top 3 (PRJ-5655). |
| `fixtures/evals/verdict-taxonomy-eval.json` | 10 status→category mappings | Expected taxonomy category per internal status/override | Labelled mapping fixture; each claim maps to exactly one verdict with evidence links (PRJ-5667). |
| `fixtures/evals/reliability-eval.json` | 3 label types (17 reviewed items) | Dual/multi reviewer label ratings | Seeded dual-review dataset; Cohen/Fleiss kappa report + below-threshold guideline revision trigger (PRJ-5722). |
| `fixtures/evals/fandom-eval.json` | 10 fandom cases | Expected top community, depth band (deep_cut/surface) and spoiler flag | Hand-labelled headlines against 8-community registry; exact classification + deep>surface score gates (PRJ-5802). |
| `fixtures/evals/angle-novelty-eval.json` | 6 angle cases | Expected new_angle/rehashed/duplicate/insufficient_context against recent coverage | Hand-labelled synthetic coverage pairs; ≥90% exact classification gate (PRJ-5779). |
| `fixtures/evals/controversy-eval.json` | 8 controversy ladder cases | Expected direction, action, hardBlock, reviewRequired | Hand-labelled cases against target/cue anchors and brand-safety ladder (PRJ-5771). |
| `fixtures/evals/ownership-eval.json` | 14 dated ownership cases | Expected owner group id/name at a date (incl. 2018-02-26 boundary) | Hand-labelled source→owner cases for the dated ownership graph; exact match gate (PRJ-5707). |
| `fixtures/evals/uk-relevance-eval.json` | 12 UK relevance cases | Expected coverage axes, slang flag/category | Hand-labelled devolved nations, UK-wide, London/England-only, slang/humour/shared-reference and non-UK examples; coverage + slang detection + London-bias audit gate (PRJ-5793, PRJ-5797). |

## Labelling and adjudication process

1. **Authoring:** each fixture item is written/labelled against anchored rubric definitions (cue lexicons in `packages/shared/src/rubrics.ts`, emotion anchors in `packages/core/src/emotions.ts`, clustering labels in `golden-clusters.json`).
2. **Double-labelling:** `bias-eval.json` records two rater passes (`raterA`, `raterB`); agreement is measured with Cohen's kappa in `packages/core/test/evals.test.ts`.
3. **Adjudication:** disagreements are resolved by re-measuring against the anchored examples and revising anchors where agreement falls below threshold (re-measured on the same set, never silently deleting failing cases).
4. **What to label next:** `--pick` chooses close calls and unclear wording, plus a random third (`docs/ops/ACTIVE_LEARNING.md`).
5. **Drift checks:** `npm test` runs the eval suite on every push/PR; frozen goldens (`summary-snapshots.json`, `golden-parse.json`) fail on unintended changes and require an explicit fixture update reviewed in the PR. Scoring/rubric changes bump the relevant version (`scores-v1`, `presets-v1`, `emotions-v1`, etc.) and are recorded in `docs/legal/RANKING_CHANGELOG.md` / `CHANGELOG.md`.

## Measured agreement and acceptance thresholds

Thresholds are enforced in tests (`packages/core/test/evals.test.ts`, `packages/core/test/emotions.test.ts`, `packages/core/test/golden-fixtures.test.ts`):

| Metric | Threshold | Test |
| --- | --- | --- |
| Clustering pairwise precision / recall / F1 (`golden-clusters.json`) | all ≥ 0.80; golden cluster count = 7 | `evals.test.ts` |
| Bias anchor accuracy (`bias-eval.json`, >=0.7) | ≥ 0.70 across left/centre/right | `evals.test.ts` |
| Inter-rater agreement (Cohen's kappa, `raterA` vs `raterB`) | > 0.70 | `evals.test.ts` |
| Agreement on lean, meme potential and risk (`calibration-gold.json`, weighted kappa) | ≥ 0.60 each. Sensationalism is 0.53 and not gated | `calibration.test.ts` |
| Over time (`calibration-temporal.json`) | Weighted kappa ≥ 0.60 for meme potential and risk across the set, and no period 0.15 below it; same lean label ≥ 90% in each period; no scorer check 15 points below the other periods | `calibration.test.ts` |
| Emotion classification accuracy (`emotion-calibration.json`) | ≥ 0.90 overall | `emotions.test.ts` |
| Emotion per-class precision / recall | ≥ 0.75 each | `emotions.test.ts` |
| Caption/safety/injection edge cases | 100% match `expectOk`/`expectCodes` | `evals.test.ts` |
| Attribution/neutral-voice checks | 100% pass on golden briefs/snapshots | `evals.test.ts`, `snapshots.test.ts` |
| Golden parser outputs | exact match + deterministic re-parse | `golden-fixtures.test.ts` |
| UK relevance skew audit (`uk-relevance-v1`) | London/England-only share ≤ 0.40 on balanced corpus and London/England weights ≤ devolved weights | `keyphrases-geo-freshness-uk-translation.test.ts` |
| NER mention-level F1 (`ner-eval.json`, `ner-v1`) | ≥ 0.80 with exact span verification | `ner-topics-sentiment-emotions.test.ts` |
| Multi-label topic per-label F1 (`topic-eval.json`, `topics-v3`) | ≥ 0.75 each | `ner-topics-sentiment-emotions.test.ts` |
| Main topic of written headlines (`topic-headlines.json`, `topics-v3`) | ≥ 0.90 right | `topic-headlines.test.ts` |
| Sentiment divergence (`sentiment-divergence.json`) | exact flagged/direction on all cases (threshold ≥ 0.875) | `ner-topics-sentiment-emotions.test.ts` |
| Event/framing emotion precision & recall (`emotion-framing.json`) | ≥ 0.85 both detectors | `ner-topics-sentiment-emotions.test.ts` |
| Lean axes calibration (`lean-calibration.json`) | topic/framing/trust MAE ≤ 20; neutral midpoint error ≤ 8 | `lean-bullets-evidence-variants.test.ts` |
| Satire classifier (`satire-eval.json`) | exact satire/borderline/kind labels; borderline confidence < 0.6 | `satire-sources-sla-fallback.test.ts` |
| Syndication grouping (`syndication-eval.json`) | grouping precision ≥ 0.90 | `satire-sources-sla-fallback.test.ts` |
| Persona/absurdity labels (`personas-eval.json`) | exact topPersona/absurdityHigh; spans match source text | `merges-overrides-uncertainty-hooks-personas.test.ts` |

## Limitations

- **Small and synthetic:** fixture sets are tiny (6–30 items) and skew to UK/English-language headlines; they are regression gates, not statistical validation of real-world accuracy.
- **No live shadow sample:** paid APIs are deliberately not used in v1 ($0 spend); live checks are limited to free source health/synthetic checks and recorded fixtures (`docs/ops/LAUNCH_GATES.md`).
- **English framing cue model:** non-English headlines are gated by `language_gate` and not scored for framing lean; Welsh (`cy`) and European language detection are covered by a small labelled sample (≥98% accuracy target on that sample only).
- **Emotion/UK relevance/keyphrase lexicons are deterministic:** they trade recall for explainability and will miss slang, sarcasm, multilingual terms and new references; evidence lists are shown so users can disagree.
- **Bias scores are estimates, not verdicts:** outlet-level priors + cue evidence can be wrong on individual headlines; see `docs/legal/OUTLET_BIAS_METHODOLOGY.md` and methodology hub.
- **Golden/snapshot drift:** updated fixtures must be reviewed deliberately; never auto-accept snapshot churn without checking attribution and safety properties.
- **Retention:** fixtures contain no personal data beyond fictional/staff bylines; do not add real personal data or full article text to fixtures.

## Revision history

- **1.2 (2026-12-31):** added `calibration-rounds.json`: 72 picked headlines and 96 random ones. Sensationalism still misses the agreement target after its rule was rewritten and measured again, so nothing may rely on it (PRJ-5818).
- **1.1 (2026-12-30):** added `calibration-gold.json`, the first set with real headlines labelled on every judgement scale.
- **1.0 (2026-12-28):** initial card covering offline eval fixtures, thresholds and limitations (PRJ-5819).
