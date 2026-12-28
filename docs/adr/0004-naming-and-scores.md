# ADR 0004 — Naming, score vocabulary and MCP verbs

- **Status:** Accepted (aligned with Humza run brief 2026-12-28)
- **Tickets:** PRJ-5410, PRJ-5414, PRJ-5415, PRJ-5417
- **Date:** 2026-12-28

## Naming

- Product and repository name remain **BiasLens** (`Hum2a/BiasLens`). The brief says to salvage the name; no rebrand is needed.
- Code identifiers: `biaslens`; package prefix `@biaslens/*`; D1 database `biaslens-db`; R2 bucket `biaslens-raw`; Worker `biaslens`.
- Canonical domain is **not** decided here (Humza decision; default recommendation `biaslens.humza.website`).
- Product line: **"See how the same story is told across the press."** Bias framing stays in the product promise, always paired with "estimates, not verdicts" and a methodology link.

## Score vocabulary

All four scores are 0–100 for ranking, with directional bias additionally signed.

| Score | Range | Plain-English label | Meaning |
| --- | --- | --- | --- |
| `bias` | -100 (left) … 0 (centre) … +100 (right) | **Lean estimate** | Estimated political lean of the framing, not a truth rating. Always shown with confidence and evidence. |
| `biasSpread` | 0–100 (cluster level) | **Framing spread** | How widely outlets in a cluster differ in lean/framing. High spread means the same facts are being told differently. |
| `virality` | 0–100 | **Buzz** | Estimated pickup/velocity from source count, recency and headline cues. |
| `memeability` | 0–100 | **Meme potential** | Estimated fit for a meme: absurdity, contrast, relatability, captionability, format fit; capped by risk. |
| `freshness` | 0–100 | **Freshness** | Exponential decay from first-seen/published time; half-life varies by topic. |
| `risk` | 0–100 | **Risk flags** | Defamation/privacy/hate/harassment/sexual/violence/election sensitivity; higher = more caution. |

Presets are named `balanced`, `breaking`, `meme-hunt`, `lore-drop`, `shitpost`, `wholesome`, `safe-viral`, `deep-dive`. Composite ranking is always explained (weights + contributions).

## MCP tool names (canonical)

`search_stories`, `get_story`, `rank_stories`, `pick_for_meme`, `meme_brief`, `claim_story`, `release_story`, `submit_feedback`, `list_my_claims`, `health_check`.

`reserve_story` is accepted as an alias of `claim_story` (same semantics: time-boxed claim). REST parity uses plural resources: `GET /api/v1/stories`, `GET /api/v1/stories/:id`, `POST /api/v1/rank`, `POST /api/v1/pick`, `GET /api/v1/stories/:id/brief`, `POST /api/v1/stories/:id/claim`, `POST /api/v1/claims/:id/release`, `POST /api/v1/feedback`, `GET /api/v1/claims/mine`.
