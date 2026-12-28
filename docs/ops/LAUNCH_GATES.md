# Launch success gates (go/no-go thresholds)

- **Ticket:** PRJ-5473 (with PRJ-5468–5477, 6216)
- **Status:** v1, 2026-12-28; numeric gates used for agent-only launch and public launch

## Gate A — Technical readiness (must all pass before agent-only launch)

| Gate | Threshold / evidence |
| --- | --- |
| CI | `typecheck`, `test` (all workspaces + schema validation), `build`, `demo:pipeline --quiet` green on master |
| Live smoke | `npm run synthetic:checks` all pass (homepage, health, OpenAPI, feed, search, MCP, security.txt, TLS ≥7 days) |
| Sources | ≥10 enabled feeds returning items in last 60 min; registry validation 0 errors; automation/live smoke recorded |
| Freshness SLO | latest fetched story < 60 min old; cron run recorded in `ingestion_runs`/`fetch_attempts` |
| MCP e2e | pick → claim → brief → handoff → feedback verified against live with an agent key; claim conflict + expiry tested |
| Security | no secrets in repo/logs; keys hashed; admin key separate; SSRF/XXE guards; rate limits + quotas active; kill switch tested |
| Backups | D1 export + R2 copy completed once; restore drill passed or documented with date |
| Legal | licensing posture/copyright/ToS/privacy/takedown/safety docs published; legal contact mailbox live |

## Gate B — Quality/evals (must all pass; run in CI)

| Eval | Threshold |
| --- | --- |
| Clustering pairwise F1 (golden corpus) | ≥ 0.80 |
| Bias anchor accuracy | ≥ 0.70 |
| Inter-rater Cohen's kappa | > 0.70 |
| Meme safety set | 100% expected pass/block codes |
| Prompt-injection red-team | 100% sanitised/flagged, no caption leakage |
| Attribution & neutral voice | 100% briefs cited + captions/explanations neutral |
| Snapshot regression | deterministic match committed |
| Ranking explanations | 100% ranked items include explanation/contributions |

## Gate C — Launch readiness (public launch)

- Domain `biaslens.humza.website` live with TLS; reader UI deployed from latest `master`.
- Open decisions resolved (all 10 approved 2026-12-28); quiet agent-only first; public announcement requires Humza explicit go.
- ≥ 20 enabled sources or documented coverage plan; GDELT/Guardian API status resolved or documented.
- Operating cost $0 (free tiers); no paid resources/upgrades; quota headroom ≥ 40% at expected load.
- Human review queue tested with at least one quarantine/takedown/clear drill.
- Accessibility keyboard/contrast/spectrum ARIA checks done; Core Web Vitals JS gzip ≤ 180 KB (current ~79 KB).

## Post-launch targets (30/60/90 days)

| Metric | 30 days | 60 days | 90 days |
| --- | --- | --- | --- |
| Agent handoffs (pick→claim→brief→posted) | ≥ 10/week | ≥ 30/week | ≥ 75/week |
| Freshness p95 lag (polled feeds) | ≤ 30 min | ≤ 30 min | ≤ 20 min |
| Enabled sources ok | ≥ 85% | ≥ 90% | ≥ 90% |
| Top-5 pick acceptance (`great`/posted feedback) | ≥ 50% | ≥ 60% | ≥ 65% |
| Dangerous/unsafe published captions from our briefs | 0 | 0 | 0 |
| Spend | $0 | $0 | $0 |
| Uptime (health/synthetic) | ≥ 99.5% | ≥ 99.5% | ≥ 99.5% |

Any missed technical gate = **no-go**; any P1 legal/security incident = immediate pause and rollback per `docs/ops/LAUNCH_CHECKLIST.md`.
