# Agent cost analytics, budgets, anomaly alerts & runaway-job kill switch (PRJ-6210)

- **Version:** `agent-cost-v1` (`packages/shared/src/agentCost.ts`, `apps/api/src/service.ts`, migration `0018_ownership_archive_cost_incidents`).
- **Context:** v1 is deterministic and free (`AI_FEATURES_ENABLED_V1=false`, `$0` paid AI policy). Cost tracking exists so any future paid-model use is attributed per agent/job, bounded, alerted and killable before it creates a surprise bill.

## Recording usage

`POST /api/v1/agents/cost/events` (any valid API key; agent defaults to the caller, admin may pass `agent`; `Idempotency-Key` supported):

```json
{ "jobId": "job-123", "runId": "run-9", "task": "meme-caption", "model": "gpt-4o", "provider": "openai", "inputTokens": 1200, "outputTokens": 300, "usd": 0.006 }
```

- `usd` is optional; when omitted it is estimated from the model price table (`MODEL_PRICING`, USD per 1M tokens: gpt-4o $2.5/$10, gpt-4.1 $2/$8, claude-opus-4 $15/$75, claude-sonnet-4 $3/$15, gemini-2.5-pro $1.25/$10, gpt-4o-mini $0.15/$0.6, claude-haiku $0.8/$4, gemini-2.5-flash $0.3/$2.5; `deterministic`/free/local models $0; unknown models priced conservatively at $1/$3 standard tier).
- Events are stored in `agent_cost_events` (event id, ts, UTC day, agent, job/run/task, provider/model, tokens, usd, meta). Replaying the same `Idempotency-Key` or `eventId` does not double count.
- Response returns `accepted`, `alerts`, `budget` (agent daily spend/budget/ratio/alertAt80, job spend/budget), `fallback` and `killSwitch`.

## Budgets & alerts (env-configurable)

| Env var | Default | Meaning |
| --- | --- | --- |
| `AGENT_DAILY_BUDGET_USD` | `1` | Per-agent daily budget. Alert at `alertRatio` (80%) → `budget_warning_80`; at/over budget → `budget_exceeded`. |
| `AGENT_JOB_BUDGET_USD` | `0.25` | Per-job budget; exceeding emits `job_budget_exceeded`. |
| `AGENT_BUDGET_ALERT_RATIO` | `0.8` | Alert threshold (80% of daily budget). |
| `AGENT_JOB_MAX_EVENTS` | `20` | Runaway cap: the event that would exceed this count trips the kill switch. |
| `AGENT_ANOMALY_MULTIPLIER` | `4` | A job costing more than N× the mean of the agent's prior jobs emits `anomalous_job`. |
| `AI_SPEND_APPROVED` / `AI_SPEND_CAP_USD` | unset | While not both approved + cap>0, `zeroSpendMode` is true: any recorded `usd > 0` emits `zero_spend_violation` and forces the deterministic fallback. |

## Dashboard & fallback rules

`GET /api/v1/admin/cost/dashboard?day=YYYY-MM-DD` (admin scope) returns:

- `totals` (events, agents, jobs, tokens, usd, budget, usageRatio)
- `byAgent[]` — events, jobs, tokens, usd, budgetUsd, usageRatio, `status` (`ok|warning|exceeded`), `alertAt80`, `fallback`
- `byJob[]` — events, models, usd, budgetUsd, `overJobBudget`, `killed`
- `byModel[]` — tier, events, tokens, usd
- `alerts[]` — `budget_warning_80`, `budget_exceeded`, `job_budget_exceeded`, `anomalous_job`, `runaway_job_killed`, `zero_spend_violation` with severity/message/value/threshold
- `fallbackRules[]` — cheaper-model fallback ladder: premium → cheap (gpt-4o → gpt-4o-mini, claude-opus-4 → claude-haiku, gemini-2.5-pro → gemini-2.5-flash), cheap → `deterministic`; at 80% budget the rule is `switch_cheaper_model`, at/over budget `pause_paid_ai`, under zero-spend policy `deterministic_only`
- `killSwitch { active, maxEventsPerJob, killedJobs[] }`

## Runaway-job kill switch

- **Automatic:** when a job already has `AGENT_JOB_MAX_EVENTS` events, the next event is refused (`accepted:false, blocked:true, reason:"runaway_job_killed"`), the job is recorded in `agent_job_kills`, an audit event `cost.runaway_job_killed` is written, and dashboard `killSwitch.active` is true. Subsequent events for that job return `reason:"job_killed"`; they are not stored.
- **Manual:** `POST /api/v1/admin/cost/kill { "jobId": "…", "kill": true|false, "reason": "…" }` (admin scope) kills/clears a job; audit events `cost.job_killed` / `cost.job_kill_cleared`.
- **Tests:** `apps/api/test/ownership-archive-cost-incidents-vulns.test.ts` covers pricing/estimation/fallback mapping, 80% alert (`alertAt80`, `budget_warning_80` threshold), exceeded → pause, job-budget alert, anomaly detection, idempotency, automatic cap + subsequent blocking, manual kill/clear, zero-spend violation, day filter and admin/auth gating.
