# Bias taxonomy and methodology (v1)

- **Tickets:** PRJ-5436, PRJ-6188, PRJ-6164, PRJ-6196 (with PRJ-5417, 6190)
- **Status:** v1.0, 2026-12-28. Bias scores are **estimates of framing, not verdicts on truth or intent**.

## What we measure

1. **Framing lean** (`bias`, signed −100..+100): how left/right the *presentation* of a story is, based on language cues and outlet prior. Not the personal politics of readers or journalists.
2. **Coverage spread** (`biasSpread`, 0..100): how much outlets covering the same cluster differ in framing lean.
3. **Sensationalism** (subscale of virality/memeability): loaded language, exaggeration, curiosity gaps.
4. **Risk** (`risk`, 0..100): separate from bias; safety/legal sensitivity.

We do **not** measure truth, credibility of a claim, or a person's ideology. Fact-check status is a separate, sourced field (none/claim-review link) — never inferred from bias score.

## Inputs (v1 deterministic rubric `lean-v1`)

| Signal | Weight | How | Evidence shown |
| --- | ---: | --- | --- |
| Outlet seed prior (legacy table) | ≤ 0.30 (low confidence only) | Left −60, Right +60, Centre 0; unknown 0; confidence 0.25 | `outlet_prior:<sourceId>` |
| Loaded/partisan cue phrases in headline + excerpt | up to 0.55 | Curated lexicon of framing cues (e.g. "tax relief" vs "tax cuts for the rich", "illegal alien" vs "undocumented worker", "regime" vs "government", "pro-life" vs "anti-abortion") | matched term + direction |
| Establishment / anti-establishment cues | up to 0.10 | "elites", "deep state", "experts warn", "watchdog" etc. | matched term |
| Topic context | up to 0.05 | e.g. climate/immigration cues only if explicit | topic/term |
| Missing/neutral | rest | score shrinks to 0 | `low_confidence` |

Final `bias` = clamp(round(100 × weighted directional score × confidence factor)), with `confidence` 0.2–0.9. No single cue can push beyond ±55; the seed prior alone never produces a high-confidence score. If no evidence signals exist, `confidence ≤ 0.3` and score within ±15.

## Anchored examples (rubric `lean-v1`)

- `"Government announces tax relief for working families"` → cue "tax relief" mildly right-leaning framing of a fiscal policy (−? actually right +12) — low confidence.
- `"Millions face hardship as ministers slash benefits for the poorest"` → left-leaning framing (−28).
- `"Chancellor's budget: what it means for your pay"` → neutral/service framing (0, low confidence; topic lean only).
- `"Migrant crime wave sparks emergency meeting"` → right-leaning loaded framing (+38, plus sensationalism cue).
- `"New study finds Mediterranean diet linked to longer life"` → no political lean (0); not every story has a left/right frame.

Rubric anchors and test fixtures live in `fixtures/evals/` and are versioned. Swap tests (`PRJ-5821`) replace partisan cues with their counterpart and require score symmetry within tolerance.

## Outlet seed table

Legacy Left/Centre/Right map is a **seed prior only**; labels are not authoritative ratings and we display them as low-confidence `seeded estimate`. Multi-source ratings with disagreement display (e.g. independent datasets) are fast-follow; when added, show each source's rating and disagreement, never a single authoritative label. Outlets can request correction; label history is recorded (PRJ-6192 fast-follow).

## Confidence and display

- `confidence` 0..1 from number/strength of independent signals: <0.35 "low — seeded estimate", 0.35–0.65 "medium", >0.65 "higher".
- UI shows a signed spectrum bar with marker and spread; bias is **never** shown as red/blue partisan truth badge; uses colour-blind-safe palette + text labels.
- Every score payload includes `rubricVersion`, `evidence[]`, `computedAt`, `inputsHash`.

## Fairness and audits

- Slice metrics by outlet, topic, geography and lean (PRJ-6152) run in CI on the golden corpus.
- Counterfactual swap parity test: swapping left/right cue pairs flips score symmetrically.
- Ranking exposure audit by source lean planned (PRJ-5822 fast-follow).
- External neutrality review fast-follow; methodology and limitations published in [methodology page] (README/docs) and UI.

## Change control

Rubric changes bump `rubricVersion` (e.g. `lean-v1` → `lean-v2`), update anchors, run eval gates and changelog (`docs/legal/RANKING_CHANGELOG.md` fast-follow). Old scores remain queryable with version for audit.

## Limitations (stated publicly)

- Headlines are short; framing cues may be absent or ironic (sarcasm not reliably detected in v1).
- English-only v1; UK/global mix mostly English feeds.
- Outlet-level priors ignore individual author/columnist variation.
- Not suitable for claims about a person's beliefs or for automated moderation decisions without human review.
