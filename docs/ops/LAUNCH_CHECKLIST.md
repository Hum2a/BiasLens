# Launch go/no-go checklist and rollback plan

- **Ticket:** PRJ-6216 (also PRJ-5473, 6217)
- **Status:** v1 checklist; complete before public or agent-only launch.

## Go criteria (all must be true)

- [ ] CI green on master: typecheck, all unit/contract/API/UI/eval tests, build, demo pipeline.
- [ ] Live smoke (`npm run smoke:live`) recorded: ≥ 2 independent enabled feeds fresh; GDELT/Guardian API status noted; no robots errors.
- [ ] Registry validation clean: enabled feeds have licence/ToS/robots/rights; paywalled/wire disabled.
- [ ] Secrets: no secrets in repo/logs; `API_KEYS_JSON` hashed; legacy keys revoked (Humza #4); key issuance tested.
- [ ] D1 migrations applied; backup/export + restore drill passed and recorded (BACKUP_DR.md).
- [ ] Auth tested: anonymous read works, writes require scope, kill switch works, rate limits on.
- [ ] MCP flow tested end-to-end with an agent: pick → claim → brief → handoff → feedback; claim conflict + expiry verified.
- [ ] Reader UI QA: desktop + mobile, dark/light, keyboard, screen reader spectrum labels, empty/error/stale states, Core Web Vitals budget (JS gzip ≤180 KB; built ~75 KB).
- [ ] Legal docs reviewed: licensing posture, copyright, ToS, privacy notice/data map, takedown workflow, misinformation/safety, AI transparency, election rules; legal contact `biaslens@humza.website` (Humza #6).
- [ ] Open decisions resolved by Humza 2026-12-28: domain `biaslens.humza.website` (#1), quiet agent-only launch (#2), $0 spend (#3), signed spectrum labels (#9).
- [ ] Safety/evals: golden cluster F1 ≥0.80, bias anchor accuracy ≥0.70, meme safety set pass, prompt-injection pass, caption/voice guards pass, ranking explanations 100%.
- [ ] Costs: $0 spend; free-tier headroom dashboard/health checks; alerts at 50/80/95% (fast-follow acceptable if manual check).
- [ ] Kill switches/rollback tested: `/api/v1/admin/kill` disables writes; `wrangler rollback` documented.

## No-go triggers

- Any open P1 security/legal finding; secrets exposed; source polled without licence/ToS; risk ≥85 reachable via pick; paywall bypass/full text stored; broken auth; no rollback; paid spend without approval.

## Rollback plan

1. Immediate: `POST /api/v1/admin/kill {"mcpWrites":false}` or `ingestion:false`; if deployment regression, `wrangler rollback` to previous version.
2. If data/schema issue: stop cron; restore DB export/Time Travel; re-apply previous Worker; verify health.
3. If safety/legal issue: disable affected source/feed + purge; legal workflow; notify Humza.
4. Communication: update Projects ticket/epic and agent board; status note template.
5. Post-incident: write postmortem (template fast-follow), add regression test, close loop.

## Agent-only launch variant (recommended default)

- Reader UI can stay on preview until domain decided; MCP/API live for allow-listed agents with read+claim+handoff keys; no public announcement; monitor for 2 weeks against success gates (freshness SLO, ≥1 handoff, zero P1s, $0).
