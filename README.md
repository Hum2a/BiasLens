# BiasLens

**See how the same story is told across the press — and hand agents a fresh, explainable story to meme.**

BiasLens is a headline engine: it ingests headlines and short excerpts from permitted RSS/Atom feeds and official APIs, deduplicates and clusters the same story across outlets, scores each item for bias/framing, virality, memeability and freshness, and exposes everything through one REST API and one MCP server so agents can pick a story, claim it, get a meme brief and hand off to [meme.humza.website](https://meme.humza.website) for `@unsolicited.lore.drops`.

> Epic: [PRJ-5395](https://projects.humza.website/issues/PRJ-5395) · Repo: `Hum2a/BiasLens` · Status: new-build v1

## What changed from the old BiasLens

The legacy BiasLens (Next.js + Python + Firebase) is archived at tag `legacy-2025-archive` / branch `archive/legacy-python-firebase`. It is not the basis of the new build. The new build salvages the **name, concepts, source list and outlet-bias seed table** only. See:

- [ADR 0001: new build vs revive](docs/adr/0001-new-build-vs-revive.md)
- [Salvage inventory](docs/migration/SALVAGE_INVENTORY.md)
- [Legacy freeze and archive](docs/migration/LEGACY_FREEZE.md)

## Architecture (v1)

- **Runtime:** Cloudflare Worker (TypeScript + Hono) serving REST API, MCP JSON-RPC, and static assets for the reader UI.
- **Data:** D1 (SQLite) for stories, clusters, sources, scores, claims, feedback and audit events; R2 for compressed raw fetch payloads; Cron Triggers + Queues for scheduled ingestion.
- **Reader UI:** React + Vite SPA (`apps/web`) served from the same Worker origin.
- **Core packages:** pure TypeScript, no paid AI dependency. Scoring is deterministic and explainable in v1.
- **Agent surface:** JSON-RPC 2.0 MCP at `/api/v1/mcp` plus REST parity at `/api/v1/*`.
- **Free-tier first:** Workers, D1, R2, Queues and Cron fit the Cloudflare free allowances at the v1 scale; no paid AI calls without a written estimate and Humza's approval.

See [stack ADR](docs/adr/0002-stack-cloudflare-native.md) and [PRD](docs/product/PRD.md).

## Quickstart (dev)

Requires Node.js >= 20.

```bash
npm install
npm run typecheck
npm test
npm run build
```

Local pipeline demo (offline fixtures, no network/keys required):

```bash
npm run demo:pipeline
```

Reader UI dev server:

```bash
npm run dev:web
```

API/MCP local dev (workerd via Wrangler, or Node adapter for tests):

```bash
npm run dev:api
```

## Repository layout

```
apps/
  api/        Cloudflare Worker: REST + MCP + static assets
  web/        Reader UI (React + Vite)
packages/
  shared/     Zod schemas, contracts, score definitions, outlet-bias seeds
  core/       Normalisation, dedupe, clustering, scoring, ranking, claims
  ingestion/  Registry, robots/SSRF guardrails, RSS/Atom, GDELT, Guardian adapters
data/         Seed registry, outlet-bias seeds, rubrics
fixtures/     Recorded feed/API fixtures and golden corpus (no secrets)
schemas/      JSON Schema files for story, cluster and meme handoff
docs/         PRD, ADRs, legal policies, architecture, runbooks
scripts/      Local pipeline runner and validation scripts
```

## Agent quickstart snippet

Paste this into a new meme agent (replace the endpoint/key via secure env, never chat):

> You are a BiasLens meme-sourcing agent. MCP endpoint: `https://biaslens.humza.website/api/v1/mcp` (bearer key from your secure env).
> 1. Call `pick_for_meme` with `{ "preset": "meme-hunt" }` — you get a story + MemeBrief (angles, facts, caption drafts, rights, deep link) and a `claimHint`.
> 2. Call `claim_story` with `{ "id": "<story.id>", "intent": "meme" }`. On `CLAIM_CONFLICT`, exclude that story and pick again.
> 3. Build the meme on meme.humza.website using only the brief's allowed asset sources. Never put personal names in automated captions.
> 4. Call `submit_feedback` with `{ "storyId", "claimId", "reasonCode": "great", "outcome": "posted", "postedUrl": "https://…", "angleId": "<used angle id>", "angleOutcome": "used" }`.
> 5. Call `list_my_claims` periodically; if a claim shows `nudge`, call `heartbeat_claim` to keep it.
> If `pick_for_meme` returns `NO_STORIES` or `UNSAFE_STORY`, fall back to `search_stories` with a topic filter.

Target: first pick + claim + brief in ≤ 3 tool calls. Full guide: [`docs/api/AGENT_GUIDE.md`](docs/api/AGENT_GUIDE.md); journey, ergonomics and access specs: [`docs/product/USERS_AND_ERGONOMICS.md`](docs/product/USERS_AND_ERGONOMICS.md).

## Non-negotiable rules

1. **Metadata only by default:** headline, link, short excerpt (<= 280 chars) and basic metadata. No full article text, no paywall bypass, no scraping around login/consent/paywalls.
2. **Respect robots, ToS and licences:** disabled/paywalled/wire sources stay metadata-only or disabled until a licence is recorded. No images in memes unless licensed or generated from owned/CC0 assets.
3. **Bias labels are explainable estimates, not verdicts:** every score carries rubric version, confidence, evidence and explanation. We do not label individual people's opinions as fact.
4. **Free tier first, no spend without Humza:** no paid AI calls, paid APIs or upgrades without a cost estimate and explicit approval.
5. **No secrets in git, logs, URLs or tickets:** keys live in Cloudflare secrets / local `.dev.vars` (gitignored).
6. **Human/agent parity:** every MCP tool has a REST equivalent and the reader UI exposes the same provenance and explanations.
7. **`@unsolicited.lore.drops` safety:** no personal names in captions; sensitive stories gated; caption validator blocks loaded language and unverified claims.
8. **Do not touch `Hum2a/26` or `Buzzer`.**

## Documentation

- [PRD v1](docs/product/PRD.md)
- [MVP scope](docs/product/MVP_SCOPE.md)
- [Open decisions for Humza — resolved](docs/product/OPEN_DECISIONS.md) · [Decision batch ADR 0005](docs/adr/0005-humza-decision-batch.md)
- [Region scope (UK-first)](docs/product/REGION_SCOPE.md) · [Brand kit](docs/design/BRAND.md) · [Cost guardrails](docs/ops/COST_GUARDRAILS.md)
- [Agent guide](docs/api/AGENT_GUIDE.md) · [CLI](docs/api/CLI.md) · [TypeScript SDK](docs/api/SDK.md) · [Versioning & compatibility](docs/api/VERSIONING.md) · [Evals & fairness](docs/legal/EVALS_AND_FAIRNESS.md) · [Web polish](docs/ops/WEB_POLISH.md) · [Launch checklist](docs/ops/LAUNCH_CHECKLIST.md)
- [Decision log & ADRs](docs/adr/0000-decision-log.md)
- [Data model](docs/architecture/DATA_MODEL.md)
- [Ranking spec](docs/architecture/RANKING.md)
- [MCP tools](docs/architecture/MCP_TOOLS.md)
- [Meme handoff contract](docs/architecture/HANDOFF_CONTRACT.md)
- [Licensing posture](docs/legal/LICENSING_POSTURE.md)
- [Retention policy](docs/legal/RETENTION_POLICY.md)
- [Copyright policy](docs/legal/COPYRIGHT_POLICY.md)
- [Bias methodology](docs/legal/OUTLET_BIAS_METHODOLOGY.md)

## Licence

MIT — see [LICENSE](LICENSE).
