# ADR 0001 — New build, not a revive; salvage concepts only

- **Status:** Accepted (Humza verdict recorded 2026-12-28)
- **Tickets:** PRJ-5396, PRJ-5397, PRJ-5398
- **Date:** 2026-12-28
- **Decision owner:** Humza (authorised run brief); recorded by `opencode`

## Context

BiasLens v0 is a Next.js reader + Python batch (NLTK VADER, keyword Left/Center/Right, spaCy) writing to Firebase Firestore. The live deployment returns HTTP 200 but the newest article is ~2025-01-29 (stale ~11 months). Last substantive code is 2025-04-11; late-2026 commits are docs/licence only.

Observed audit facts (2026-12-28):

- No tests; no `server/requirements.txt` although the Dockerfile expects it; unused Django scaffold; 2.3 MB `get-pip.py` and `__pycache__` committed.
- Hard-coded topic query (`technology`); browser reads Firestore directly; Firebase web config was committed in `client/src/app/lib/firebase.js`, and an API key was hard-coded in `server/api_scripts/currents.py` (treated as compromised; values not reproduced here).
- The pipeline is one batch script with eight source adapters writing JSON then Firestore; no provenance, dedupe, clustering, rights model or agent interface.
- The v0 source list (NewsAPI, NYT, Guardian, MediaStack, Currents, GDELT, Google News RSS, CNN RSS) and the v0 outlet label table are reusable as seeds, not as verified working integrations.

## Options scored

Scores 1 (worst) to 5 (best), weights in brackets. Higher is better.

| Criterion (weight) | Revive v0 | Patch + migrate to Firebase/Next | New build, salvage concepts |
| --- | ---: | ---: | ---: |
| Time to fresh headlines | 1 | 2 | **5** |
| Maintenance burden (inverse) | 1 | 2 | **4** |
| Legal/licensing posture | 1 | 2 | **4** |
| Deploy cost on free tier | 2 | 2 | **4** |
| MCP/agent and meme-handoff fit | 1 | 2 | **5** |
| Reuse of existing working code | 3 | 3 | 2 |
| Testability and provenance | 1 | 2 | **5** |
| Weighted total | 1.35 | 2.10 | **4.30** |

## Decision

**New build** under the existing `BiasLens` name and `Hum2a/BiasLens` repository. Salvage:

1. Name and reader concept ("same story, different framing").
2. Source list as candidate inputs (every endpoint/key re-verified; stale Jan-2025 assumptions treated as expired).
3. Outlet bias seed table as a clearly-labelled low-confidence prior, not ground truth.
4. Logo/name only (no Firebase config or hard-coded keys).

Do **not** port the Python batch, Django scaffold, Firebase client/admin code, `get-pip.py`, or the keyword-only scorer. Archive them:

- Git tag `legacy-2025-archive` points at the last legacy commit (`8a23835`).
- Git branch `archive/legacy-python-firebase` holds the same tree.
- Master is rebuilt from a clean foundation; legacy code remains recoverable from the archive refs.

## Consequences

- Old deployment `biaslens.vercel.app` is to be frozen and retired; see [legacy freeze](../migration/LEGACY_FREEZE.md).
- Hard-coded credentials in the legacy repo must be considered exposed. Rotate/revoke the Firebase web config, Firebase admin service account (if any) and the Currents API key before reusing any of them. No new code depends on them.
- New architecture, data model and agent contracts are recorded in ADR 0002/0003 and the PRD.
- Evidence that would overturn this decision: live, tested v0 adapters with licences still valid, or a working tested v0 pipeline with fresh data. As of 2026-12-28 neither exists.

## Follow-ups

- PRJ-5399 / 6036-6045 — stack decisions (ADR 0002).
- PRJ-5400 — repository boundary (ADR 0003).
- PRJ-5397 — salvage inventory.
- PRJ-5398 / 6138 — legacy freeze and archive tag.
