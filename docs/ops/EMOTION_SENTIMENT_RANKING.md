# Emotion features, valence/arousal ranking and sentiment calibration audit (PRJ-5681, PRJ-5683, PRJ-5685)

- **Versions:** `emotion-features-v1`, `valence-arousal-v1`, `sentiment-calibration-audit-v1` (`packages/core/src/emotionRanking.ts`).
- **Exposure:** `GET /api/v1/stories/:id/intelligence-features` and story bundle fields `emotionRanking` + `valenceArousal` (deterministic, metadata-only, $0).
- **Data:** `fixtures/evals/emotion-calibration.json` (hand-labelled emotion headlines), `fixtures/evals/sentiment-calibration.json` (source/topic/language slices).

## Emotion multi-label features (`computeEmotionRankingFeatures`, PRJ-5681)

Computes deterministic `computeEmotions` profile then exposes normalized scores (0..1), multi-label emotions (score ≥ threshold 20), dominant emotion, and transparent memeability feature contributions: each emotion has documented weight (`EMOTION_MEMEABILITY_WEIGHTS`: outrage .12, fear .10, joy .10, disgust .06, awe .14, schadenfreude .08), `contribution = weight × score`; output includes sorted `contributions`, `totalContribution`, top `drivers`, confidence and provenance (`modelVersion`, `ruleVersion`, input hash, timestamp). `evaluateEmotionCalibration` computes per-emotion precision/recall/F1 against labelled samples with a configurable floor (default 0.7); gate fails if any emotion is below floor so regressions block rollout. Fixture covers all six emotions + neutral.

## Valence/arousal features & weight logging (`computeValenceArousal`, PRJ-5683)

Valence = lexicon sentiment score scaled to -1..1; arousal = 0.6 × dominant emotion score + 0.4 × sentiment intensity (0..1); label reuses positive/neutral/negative; confidence/provenance reported. Ranking fields include `valenceContribution` and `arousalContribution` using config-only weights (`VALENCE_AROUSAL_RANKING_WEIGHTS`, defaults valence .05 / arousal .05) overridable via env `RANKING_VALENCE_WEIGHT` / `RANKING_AROUSAL_WEIGHT` or override (bounded 0..0.3) and reported with a weights version hash. `changeRankingWeights` appends auditable entries `{at, actor, reason, from, to, version}` so weight changes are config-only and logged.

## Sentiment calibration audit (`auditSentimentCalibration`, PRJ-5685)

Slices sentiment errors by source, topic and language on labelled cases, reporting per-slice total/errors/errorRate vs ceiling (default 0.25), small-sample provisional caveats, and overall accuracy/error rate. Any slice with enough samples breaching the ceiling is added to `knownSkews`, emits a published caveat, and sets `rolloutBlocked:true` (block rollout or publish caveat). Output is deterministic per release with provenance (`modelVersion`, rule, timestamp).

## Limitations

- Lexicon-based emotion/sentiment signals are explainable heuristics, not semantic classifiers; labelled fixtures are small/synthetic and live shadow-sample validation remains external.
- Valence/arousal correlation with human ratings needs real large-scale labelled data; fixture thresholds verify deterministic behavior only.
- Old keyword-bias and VADER fields remain available for comparison until explicitly retired.
