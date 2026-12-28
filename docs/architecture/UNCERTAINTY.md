# Confidence intervals & uncertainty propagation into ranking (PRJ-5733)

- **Version:** `uncertainty-v1` (`UNCERTAINTY_VERSION` in `packages/core/src/uncertainty.ts`).
- **Schemas:** `IntervalSchema` (`{ point, low, high, confidence, method }`) and `UncertaintySchema` on `ScoreObject.uncertainty`; `RankedItemSchema.uncertainty` (`{ version, composite: IntervalSchema, rankLow, rankHigh }`).
- **Validation contract:** every interval must satisfy `low <= point <= high` and `0 <= confidence <= 1`; `IntervalSchema` rejects malformed scores (point outside `[low, high]`, `low > high`, confidence out of range, missing method) via Zod `superRefine`. Axis bounds: bias `[-100, 100]`, all other scores `[0, 100]`.

## Score intervals

For each sub-score `point` with confidence `c` (`0..1`):

```
margin = max(floor, round((1 - c) * maxSpread + floor))
low    = clamp(point - margin, axisMin, axisMax)
high   = clamp(point + margin, axisMin, axisMax)
```

| Score | maxSpread | floor | clamped | method |
| --- | --- | --- | --- | --- |
| `bias` | 60 | 2 | [-100, 100] | `bias: ±((1-confidence)*60+2)` |
| `virality` | 35 | 3 | [0, 100] | `virality: ±((1-confidence)*35+3)` |
| `memeability` | 35 | 3 | [0, 100] | `memeability: ±((1-confidence)*35+3)` |
| `freshness` | 30 | 2 | [0, 100] | `freshness: ±((1-confidence)*30+2)` |
| `risk` | 30 | 3 | [0, 100] | `risk: ±((1-confidence)*30+3)` |

Intervals are attached by `scoreStory` (`scores.uncertainty`) and exposed in full dossiers, feed items and full briefs.

## Ranking propagation

`rankClusters` computes item confidence as the mean confidence of the representative story's bias/virality/memeability/freshness/risk scores (default `0.6` when unavailable):

```
margin = max(4, round((1 - averageConfidence) * 40 + 4))
composite.low  = max(0, composite - margin)
composite.high = composite + margin
rankLow  = 1 + count(other items with other.composite.low > my.composite.high)   // definitely ahead
rankHigh = 1 + count(other items with other.composite.high >= my.composite.low)  // could be ahead/tied
```

Rank order itself remains the deterministic point-estimate order (`composite` desc, tie-breaks unchanged), so uncertainty does not destabilise ranking; it is reported alongside every item as `uncertainty { composite, rankLow, rankHigh }` and in feed items (`uncertainty`).

## Worked examples (reproduced in tests)

1. **High-confidence, well-separated item:** representative confidence `0.95` → `margin = max(4, round(0.05*40+4)) = 6`. Item A composite `95` has interval `[89, 101]`; item B composite `10` has `[4, 16]`. Since B.low (4) is not > A.high (101) and B.high (16) < A.low (89), A gets `rankLow = 1, rankHigh = 1` and B gets `rankLow = 2, rankHigh = 2`.
2. **Low-confidence close items:** confidence `0.35` → `margin = max(4, round(0.65*40+4)) = 30`. Items at composite `72` and `68` have intervals `[42, 102]` and `[38, 98]`; each other's `low` is not greater than its `high`, so neither is definitely ahead: item 1 gets `rankLow = 1, rankHigh = 2`, item 2 gets `rankLow = 1, rankHigh = 2` (overlapping rank ranges). Point order remains `72` then `68`.
3. **Tie-break stability:** because ranking order uses point composites only, repeated runs with fixed inputs reproduce the same ranks; only the interval/rank ranges widen as confidence falls.

## API contract

- `POST /api/v1/rank` items: `{ ..., rank, composite, uncertainty: { version: "uncertainty-v1", composite: { point, low, high, confidence, method }, rankLow, rankHigh } }`.
- Feed items: `uncertainty` (from ranked item) plus `story.scores.uncertainty` in full dossier; MemeBrief full mode includes `uncertainty` (score intervals).
- Malformed intervals in stored/imported payloads fail `IntervalSchema`/`ScoreObjectSchema` validation instead of silently producing unstable ranking.
