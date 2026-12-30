# Salvage inventory — legacy BiasLens v0

- **Tickets:** PRJ-5397, PRJ-6131, PRJ-6130 (desk audit)
- **Audited commit:** `8a23835` (2026-12-28 docs pass; last real code 2025-04-11)
- **Archive refs:** tag `legacy-2025-archive`, branch `archive/legacy-python-firebase`
- **Verdict:** new build (ADR 0001). Salvage name/concepts/source list/outlet-bias seeds; no legacy code executes in v1.

## Top-level inventory (100% of legacy dirs/files)

| Legacy path | What it was | Evidence | Verdict | New home / note |
| --- | --- | --- | --- | --- |
| `README.md` | Product overview + setup | Stale Vercel/Firebase instructions | **Rewrite** | New root README |
| `LICENSE` | MIT | Valid | **Keep** | Kept (MIT) |
| `docs/` | Architecture, deployment, development | Describes dead pipeline, wrong domains, broken containers | **Rewrite** | New `docs/` (PRD, ADRs, legal) |
| `client/` | Next.js 15 reader + Firebase browser SDK + `/api/articles` route | Live `/api/articles` newest item ~2025-01-29; hard-coded Firebase config; direct Firestore reads; no auth | **Drop** (archive only) | Replaced by `apps/web` Vite React SPA served from Worker; no Firebase |
| `client/src/app/lib/firebase.js` | Firebase web config | Config committed to public repo | **Drop + rotate** | Treat as exposed; no values copied |
| `client/public/BiasLens.jpg` | Logo/name asset | Brand asset | **Keep name/concept**; asset optional | New text wordmark; refreshed mark fast-follow |
| `server/main.py` | Batch entry: fetch all sources → JSON → analyse → Firestore | Hard-coded query `technology`; no error isolation beyond try/except; stale | **Drop** | New `packages/ingestion` + `packages/core`; scheduled Worker pipeline |
| `server/article_analyser.py` | NLTK VADER sentiment + keyword Left/Right lists + outlet bias map | Keyword-only; outlet label 60% weight, content 40%; no evidence/confidence; imports download models at import time | **Salvage seeds only** | Outlet list + keyword cues used as low-confidence seed in `data/outlet-bias-seeds.json`; new explainable scoring in `packages/core` |
| `server/preprocessing.py` | Standalone cleaner not called by pipeline | Dead code | **Drop** | New normaliser in `packages/core` |
| `server/manage.py`, `server/server/` | Django 4.2 scaffold | Unused; Dockerfile ran it instead of `main.py` | **Drop** | Not Django |
| `server/firebase/` | Firebase admin init + upload | Service-account dependency, no schema/migrations | **Drop** | D1 + SQL migrations |
| `server/api_scripts/newsapi.py` | NewsAPI.org `/v2/everything` | Key via env; free dev tier is non-production/24h delay; no rights model | **Rewrite/Defer** | Source seed disabled until terms/key re-verified (PRJ-5523/5524) |
| `server/api_scripts/ny_times.py` | NYT Article Search API | Wrong response path (`articles` vs `response.docs`); plus key hard-coded fallback; terms restrict caching/redistribution | **Rewrite/Defer** | Seed disabled/metadata-only pending API terms review (PRJ-5521/5522) |
| `server/api_scripts/theguardian.py` | Guardian Content API `search` | Requires key; old code fine conceptually, lacks normalisation/errors | **Port concept → rewrite** | `packages/ingestion` Guardian adapter (Content API with `GUARDIAN_API_KEY`, keyless Guardian RSS fallback); metadata-only |
| `server/api_scripts/mediastack.py` | Mediastack API (HTTP URL! not HTTPS) | API key in query; HTTP transport; licensing unclear | **Drop/Defer** | Disabled seed; re-check licence/HTTPS before enabling (PRJ-5526) |
| `server/api_scripts/currents.py` | Currents API | **Hard-coded API key committed**; endpoint may require key | **Drop + rotate** | Treat key as exposed; disabled seed (PRJ-5525) |
| `server/api_scripts/gdelt_project.py` | GDELT DOC API `mode=artlist` | No API key; old code returns raw text and wrong module (defined `fetch_gdelt_news`, imported `fetch_gdelt_news`? old import mismatch) | **Port concept → rewrite** | New GDELT DOC 2.0 adapter (JSON, artlist), fair-use throttling, tone/themes as enrichment |
| `server/api_scripts/google_news.py` | Google News RSS | No key; aggregation terms; redirect URLs | **Rewrite/Defer** | Disabled seed pending terms review; redirect resolution needed |
| `server/api_scripts/res_scraper.py` | CNN RSS via feedparser | Hard-coded `rss.cnn.com/rss/edition.rss`; feed stale Jan 2025 check in plan; no robots/UA | **Rewrite** | Generic RSS/Atom adapter with new source seeds (BBC, Guardian, Al Jazeera etc.); CNN seed disabled until verified |
| `server/Dockerfile` | Python container | Copies missing `requirements.txt`; runs Django `manage.py` | **Drop** | No container; Workers deploy |
| `client/Dockerfile`, `docker-compose.yml` | Container files | Node 16 vs Next 15; compose had no services | **Drop** | Not used |
| `get-pip.py` | 2.3 MB bootstrap | Vendored cruft | **Delete** | Removed from master; in archive tag only |
| `__pycache__/*.pyc` | Compiled Python committed | Cruft | **Delete** | Removed from master |
| `.github/ISSUE_TEMPLATE`, PR template, CODEOWNERS | GitHub community files | Valid but stale branding | **Rewrite/Keep** | Updated PR template; keep CoC/SUPPORT |
| `SECURITY.md`, `CONTRIBUTING.md`, `SUPPORT.md`, `CODE_OF_CONDUCT.md` | Community docs | Valid baseline | **Rewrite** | Updated for new build |

## Source adapter verdicts (all 8 legacy sources)

| Legacy source | Legacy credential | Live check in plan | Verdict in v1 | New adapter / ticket |
| --- | --- | --- | --- | --- |
| NewsAPI.org | `NEWSAPI_KEY` | Dev tier non-production, 100 req/day, 24h delay | **Disabled by default** (seed) | Re-check plan/terms; PRJ-5523–5524 |
| New York Times | `NYT_KEY` | API terms restrict storage/caching; image rights restricted | **Disabled / metadata-only pending review** | PRJ-5521–5522 |
| The Guardian | `GUARDIAN_KEY` | Open Platform free key for non-commercial; attribution required | **Enabled with key; keyless RSS fallback** | `guardian` + `guardian-rss`; PRJ-5519 |
| MediaStack | `MEDIASTACK_KEY` | HTTP endpoint, licence unclear | **Disabled seed** | PRJ-5526 |
| Currents | hard-coded key | Key exposed; Freemium limits | **Disabled; key must be revoked** | PRJ-5525 |
| GDELT | none | Public DOC 2.0 API, 15-min cadence, fair use | Off (ADR 0019) | `gdelt`; PRJ-5516 |
| Google News RSS | none | Aggregator; links redirect; terms | **Disabled seed** | Terms review before enabling |
| CNN RSS | none | Legacy feed stale since Jan 2025 | **Disabled seed** | Verify current feed before enabling |
| (new) BBC News RSS | none | Public feeds, robots/ToS check | **Enabled** | PRJ-5527 |
| (new) Guardian RSS | none | Public RSS, attribution | **Enabled fallback** | PRJ-5519 |
| (new) AP/Reuters/AFP/PA | paid wire | No licence | **Disabled metadata-only** | PRJ-5529–5531 |
| (new) FT/Economist/Telegraph/Times/Bloomberg/WSJ | paywalled | Paywall | **Metadata-only max** | PRJ-5543–5545 |

## Tests and licences for kept and ported parts (checked 2026-12-29)

| Part | Licence | Tests |
| --- | --- | --- |
| Outlet bias seeds (`data/outlet-bias-seeds.json`, 33 outlets) | MIT, same repository | `packages/shared/test/outlet-bias-seeds.test.ts` |
| Guardian adapter (rewritten) | No legacy code reused; Guardian Open Platform terms apply to the data | `packages/ingestion/test/ingestion.test.ts` |
| GDELT adapter (rewritten) | No legacy code reused; GDELT fair use applies to the data | `packages/ingestion/test/ingestion.test.ts` |
| Name, tagline concept, `LICENSE` | MIT | None needed |

Dropped parts stay in the `legacy-2025-archive` tag for reference. A listing of that tag on 2026-12-29 found no file outside the tables above. Humza approved the salvage plan on 2026-12-28 (ADR 0005, which covers PRJ-5397).

## Asset register (PRJ-6130, read-only, checked 2026-12-29)

No setting was changed and no secret value was read or recorded. Humza owns every asset below.

| Asset | What is known | Status | Unknown |
| --- | --- | --- | --- |
| Git history | Archive tag and branch pushed | Frozen | None |
| Vercel project (`biaslens.vercel.app`) | Answers 503 `DEPLOYMENT_PAUSED`; still runs a check on each pull request, which fails | Paused, still connected to this repository | Who paused it, when, and which environment variables it holds |
| Firestore (`biaslens-2782f`) | One collection, `Articles`. Newest article was about 2025-01-29 when the old site was last reachable | Not used by v1 | Document count, size, access rules, whether public reads are still open |
| Firebase Auth, Storage, Analytics | The web config names a storage bucket and a measurement ID, but no legacy code uses these services | Unused by the code | Whether the console holds any users or files |
| Batch jobs | No schedule in the repository; `server/main.py` was run by hand or from somewhere unrecorded | Not running from this repository | Any schedule set up elsewhere |
| Environment variable names | `NEWSAPI_KEY`, `NYT_KEY`, `GUARDIAN_KEY`, `MEDIASTACK_KEY`, `CURRENTS_KEY` | Not used by v1 | Whether the keys still work |
| Keys committed to the repository | Currents API key, Firebase web config, Django `SECRET_KEY` | Rotation approved on 2026-12-28 | Whether rotation has been done |
| Traffic and users | No analytics in the code | Site offline | Past visitor numbers |

The unknowns need access to the Vercel, Firebase and Currents consoles.

## Outlet bias seed table

The legacy `news_source_bias` map (CNN, MSNBC, NBC News, NYT, WaPo, HuffPost, Guardian, Vox, BuzzFeed, Slate → Left; Fox, Breitbart, Daily Wire, Blaze, National Review, Washington Times, NewsMax, Spectator, NY Post, Washington Examiner → Right; Reuters, AP, BBC, The Hill, USA Today, Bloomberg, WSJ, Economist, CNBC, Axios, FT, NPR → Center) is copied to `data/outlet-bias-seeds.json` with:

- `scale`: −100 left … 0 centre … +100 right
- mapping: Left ≈ −60, Right ≈ +60, Center = 0
- `confidence: 0.25`, `source: "legacy-biaslens-table-2025"`, `note`: seeding prior only; never shown as a verified rating; superseded when multi-source ratings exist.

## Security findings from audit

1. Hard-coded API key in `server/api_scripts/currents.py` — revoke/rotate (Humza decision #4).
2. Firebase web config in `client/src/app/lib/firebase.js` — rotate web API key/restrict origins or retire project; treat as public.
3. `server/server/settings.py` committed Django `SECRET_KEY` — unused scaffold; no action beyond archive/retire.
4. No secrets are copied into the new build; `.dev.vars`/`.env` are gitignored.

## Delete list (removed from master; preserved in archive tag)

`client/`, `server/`, `docker-compose.yml`, `get-pip.py`, `.hintrc`, all `__pycache__`/`.pyc`, old `docs/`, old `CHANGELOG.md`.
