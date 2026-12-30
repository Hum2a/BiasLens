# Freshness decay curves: event vs article vs meme angle (PRJ-5785)

Freshness is split into three independent components so rankings can distinguish a stale event republished today, a freshly updated article about an older event, and a meme angle that peaks fast.

## Formula

For a component with anchor time `t0`, age `h = max(0, now - t0) / 1h`, and half-life `H` hours:

```
score = clamp(round(100 * 0.5 ^ (h / H)), 0, 100)
```

- **Event freshness** (`freshnessBreakdown.event`): anchored at `publishedAt` (falls back to `fetchedAt`; missing timestamps score 25 and confidence drops; missing `publishedAt` is additionally capped at 50). Half-life `H_event` = topic half-life.
- **Article freshness** (`freshnessBreakdown.article`): anchored at `updatedAt` when present, otherwise `publishedAt`/`fetchedAt`. Half-life `H_article = max(24h, 1.5 × H_event)` — updates stay useful longer than the event itself.
- **Meme-angle freshness** (`freshnessBreakdown.memeAngle`): anchored at `publishedAt`/`fetchedAt`; half-life `H_meme = max(2h, round(0.5 × H_event))` — meme relevance decays roughly twice as fast as the event. **Resurfacing rule:** if `updatedAt ≥ publishedAt + 6h`, the angle is treated as resurfaced (`resurfaced: true`) and its anchor resets to `updatedAt`, so a renewed story can regain meme freshness.
- The top-level `scores.freshness.score` remains the headline-only score for backward compatibility and ranking; `freshnessBreakdown` rides alongside it on every `ScoreObject`, story dossier, feed item and MemeBrief.

## Topic half-lives (`TOPIC_HALF_LIVES_HOURS`)

| Topic | H_event | H_article = max(24, 1.5×H_event) | H_meme = max(2, round(0.5×H_event)) |
| --- | --- | --- | --- |
| `breaking` | 6h | 24h | 3h |
| `politics` / `world` / `business` / `sport` / `crime` / `emergencies` | 12h | 24h | 6h |
| `tech` / `technology` / `science` / `health` / `culture` / `entertainment` / `weird` / `default` | 18h | 27h | 9h |
| `evergreen` | 48h | 72h | 24h |

Half-lives are defined in `packages/shared/src/rubrics.ts` (`TOPIC_HALF_LIVES_HOURS`) and implemented in `packages/core/src/scoring.ts` (`computeFreshnessBreakdown`, version `freshness-v1`). Tests simulate 72h timelines to confirm half-life behaviour (event halves at `H_event`, article decays slower, meme angle decays faster, resurfacing resets meme freshness).
