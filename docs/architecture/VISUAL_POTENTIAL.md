# Visual potential & format-fit rubric (PRJ-5762, PRJ-5763, PRJ-5765, PRJ-5766, PRJ-5767, PRJ-5769)

- **Version:** `visual-potential-v1` (`packages/shared/src/visualPotential.ts`, `computeVisualPotential`, `assessFormatAssetPolicy`; persisted on every story via migration `0024_story_visual.sql`, `articles.visual_json`).
- **Purpose:** give every headline an explainable visual-potential score and structure-to-format fit across the meme format catalogue, favouring original-asset formats and penalising copyrighted/ripped asset requirements.

## Rubric dimensions (0-100 each)

| Dimension | Signal | Evidence |
| --- | --- | --- |
| `sceneClarity` | place/event/literal-scene terms (protest, court, village, budget, launch, ceremony, crash, storm...) | spans on headline/excerpt |
| `characterClarity` | role/character/animal terms (cat, dog, mayor, chancellor, worker, fan, penguin...) | spans + `characters[]` |
| `propClarity` | concrete object terms (ball, trophy, box, cheese, fossil, rocket...) | spans + `props[]` |
| `imageability` | imageable metaphors and literal visual gags (u-turn, meltdown, own goal, political football, red tape, house of cards...) | `metaphors[]` with kind `metaphor` / `visual_gag` / `literal_scene` and spans |
| `originalAssetReadiness` | 100 minus penalties for non-viable mapped/top formats (copyrighted stills -45, ripped assets -60, unknown -30) | `assessFormatAssetPolicy` |

`score = round(0.25*sceneClarity + 0.20*characterClarity + 0.20*propClarity + 0.25*imageability + 0.10*originalAssetReadiness)`; bands `high >= 60`, `medium >= 30`, `low` otherwise. Every score includes evidence spans and provenance (`visual-potential-v1` rule, computedAt).

## Headline structures -> formats (PRJ-5767, PRJ-5766)

Detected structures (`structures[]` with matched terms) map to catalogue formats:

| Structure | Cues | Mapped format |
| --- | --- | --- |
| `list` | top/best/worst/ranking/list/every/N things/round-up | `tier-list` |
| `quote` | quotes/quotation marks/says/said/colon | `reaction-caption` |
| `versus` | vs/versus/against/faces/clash/showdown/head-to-head/row over/battle | `two-panel-pov` |
| `timeline` | before/after/then/now/timeline/since/finally/reverses/u-turn/delayed/launch | `before-after` |
| `explainer` | explained/how/why/what/guide/budget/policy/bill/reform/inflation/rates/economy/election | `long-description` |

`mappedFormats[]` records `{ structure, formatId, assetPolicy, viableOriginalAsset }`. `topFormat` / `topFormatScore` come from `scoreFormatFit` restricted to formats whose asset policy is viable for original assets.

## Asset-policy penalty (PRJ-5769)

`assessFormatAssetPolicy(policy)` returns `{ policy, viableOriginalAsset, penalty, reason }`:

- viable (penalty 0): `original_layout_only`, `cc0_assets_only`, `user_owned_assets_only`;
- penalties / non-viable: `copyrighted_stills`/`publisher_image_required` (-45), `ripped_assets` (-60), `unknown` (-30).

Non-viable formats are excluded from `viableOriginalAssetFormats` and `topFormat` selection, and reduce `originalAssetReadiness` when mapped/top.

## Exposure

- Every story (pipeline output, D1 `visual_json`, full dossier `GET /api/v1/stories/:id?mode=full`) carries the full `visual` object.
- Compact story dossier/pick views carry a small `visual { version, score, band, topFormat, topFormatScore }` summary (full dossier/search mode returns the complete object); feed items carry `visual { version, score, band, topFormat, topFormatScore }`. The lean 10-story search list omits visual/format-fit fields to stay under the 2,000-token ergonomics budget (`mode=full` returns them).
- Full MemeBriefs/handoff payloads include `visual` plus `formatFit`; compact pick briefs omit bulky visual/format fields to stay under the 2,200-token budget.
- `GET /api/v1/formats` exposes the catalogue and asset policies used by the rubric.

**Tests:** `apps/api/test/visual-potential-format-fit.test.ts` covers dimension signals and spans, all five structure mappings, metaphor/gag detection, copyrighted_stills/ripped_assets penalties and exclusion, every pipeline story having a valid score + viable original-asset format, API exposure on search/dossier/feed/pick/full brief/handoff, schema validation and docs.
