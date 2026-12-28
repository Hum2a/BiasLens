# Fandom relevance weighting (PRJ-5802)

- **Version:** `fandom-v1` (`computeFandomRelevance` / `auditFandomFavouritism` in `packages/core/src/fandomRelevance.ts`).
- **Community registry** (size = approximate engaged audience; cadence = posts per hour, used for freshness fit):

| Community | Size | Cadence/h | Surface terms | Deep-cut terms |
| --- | --- | --- | --- | --- |
| `anime` | 4.2M | 240 | anime, manga, shonen, otaku, crunchyroll | filler arc, canon, manga chapter, sub vs dub, power scaling, light novel, studio |
| `gaming` | 3.5M | 300 | gaming, game, xbox, playstation, nintendo, steam, esports | speedrun, meta build, patch notes, dlc, lore, hitbox, nerf |
| `superhero` | 2.8M | 180 | marvel, dc, mcu, batman, superman, avengers, spider-man | multiverse, cameo, post-credits, retcon, canon, variant cover |
| `star-wars` | 1.6M | 120 | star wars, jedi, sith, mandalorian, skywalker | order 66, canon, timeline, lore, high republic |
| `football` | 2.4M | 220 | football, premier league, transfer, derby, fifa, champions league | xg, tactical, formation, academy, ffp, gegenpressing |
| `pop-music` | 1.9M | 90 | album, tour, single, billboard, grammy, concert | b-side, demo, deep cut, mastering, vinyl |
| `fantasy` | 1.2M | 70 | fantasy, sci-fi, dragon, wizard, book series, adaptation | lore, canon, worldbuilding, fan theory, magic system |
| `reality-tv` | 0.9M | 40 | reality tv, love island, big brother, strictly, reality show | contestant, recoupling, coupling, vote off |

## Scoring

- **Depth:** `depthScore = min(100, surfaceHits×20 + deepHits×40)`; band `deep_cut` when any deep term matches, else `surface` when any surface term matches, else `none`. Evidence spans (`term, kind, field, start, end`) are returned for every match.
- **Community size:** `sizeScore = min(100, round(log10(communitySize+1)/7 × 100))`.
- **Posting-cadence fit:** using each community's `postingCadencePerHour`, `speedFactor = min(1, log10(postingCadencePerHour+1)/2.3)`; `cadenceFitScore = round(freshness × (0.55 + 0.45×speedFactor))` — fast-moving fandoms reward fresh stories more than slow ones.
- **Community relevance score:** `score = round(0.5×depthScore + 0.3×sizeScore + 0.2×cadenceFitScore)`; top community = highest score (ties by depth then id).
- **Spoilers & canon sensitivity:** spoiler terms (`spoiler(s)`, `leak(ed)`, `finale`, `ending`, `dies`, `death`, `twist`, `revealed`, `cameo`) flag `spoilers.flagged`; canon cues (`canon`, `lore`, `timeline`, `retcon`, `continuity`) or ≥2 deep hits set `canonSensitivity: high`, 1 deep hit `medium`, else `low`.
- **Deep-cut vs surface:** a deep-cut headline scores strictly higher depth/score than an equivalent surface mention (calibration fixture `fixtures/evals/fandom-eval.json`, 10 cases: exact `topFandom`, depth band and spoiler flag checked in tests).
- **Franchise favouritism audit:** `auditFandomFavouritism(items, { tolerance })` returns per-fandom counts/shares, `topShare` and `withinTolerance` (top fandom share ≤ tolerance, default 0.5); used to check coverage is not dominated by one franchise.
- **Exposure:** stories carry `fandom` in feed, full dossier and full MemeBrief (`fandom`); compact pick bundles omit it to preserve token budgets.
