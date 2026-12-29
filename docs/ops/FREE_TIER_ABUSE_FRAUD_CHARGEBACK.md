# Free-tier abuse, fraud and chargeback controls (PRJ-6223)

- **Version:** `free-tier-fraud-v1` (`packages/shared/src/fraudControls.ts`; admin `GET /api/v1/admin/fraud/alerts`, `POST /api/v1/admin/fraud/chargeback-evidence`).
- **Policy:** free tier remains $0; hard caps prevent abuse/fraud from creating paid spend or degrading the service.

## Abuse caps (`FREE_TIER_CAPS` + existing guards)

| Control | Default cap | Enforcement |
| --- | --- | --- |
| Picks / agent / day | 200 | `DAILY_QUOTA_PICK`, `429 DAILY_QUOTA` |
| Claims / agent / day | 50 | `DAILY_QUOTA_CLAIM` |
| Handoffs / agent / day | 50 | `DAILY_QUOTA_HANDOFF` |
| Feedback / agent / hour | 30 | `FEEDBACK_HOURLY_LIMIT`, `429 RATE_LIMITED` |
| Active claims / agent | 10 | `MAX_ACTIVE_CLAIMS`, `429 CLAIM_QUOTA` |
| Active keys / agent | 3 (`maxActiveKeysPerAgent`) | Fraud alert `key_burst`; operator review/revoke |
| Claim hoarding | >=6 claims/24h and <25% conversion | `abuse-guardrails-v1` soft throttle (cap 2 active, TTL 300s) |
| Feedback spam burst | >=8 feedback / 10 min | soft throttle cooldown 60s, `429 ABUSE_SOFT_THROTTLE` |

Abuse tests prove high-volume agents are capped/throttled while normal agents are unaffected (`apps/api/test/observability-alerts-fraud-controls.test.ts`, existing `quotas.test.ts`/`abuse` tests).

## Live fraud alerts

`evaluateFraudAlerts` (exposed via admin `GET /api/v1/admin/fraud/alerts`) raises:
- `claim_hoarding` / `feedback_spam` from `assessAgentAbuse` (warning/high);
- `key_burst` when active keys >3 or >2 new keys/24h (warning/high) with evidence counts;
- `usage_spike` when usage >2x baseline (warning/high) — uses usage headroom/anomaly signals;
- `chargeback_risk` when a chargeback/dispute flag is present (high).
Each alert includes agent, severity, evidence, recommended action and detection time. Use the admin abuse/review/key-revoke endpoints to act; repeated high-severity alerts can lead to key revocation.

## Chargeback evidence process

`buildChargebackEvidence` builds a structured evidence pack and `POST /api/v1/admin/fraud/chargeback-evidence` populates it from store records (admin only). Required items:
1. Transaction/dispute reference, amount, date and processor response deadline (recorded in ticket/legal folder).
2. Terms of Service version + acceptance and privacy acknowledgement.
3. Usage ledger (claims/feedback/units/timestamps) demonstrating service delivery.
4. API key inventory/rotation/revocation audit trail (hashes/prefixes only, never secrets).
5. Delivery proof (posted feedback/converted claims) and support communication log.
6. Submit before processor deadline; retain a copy in the restricted legal folder and follow any legal escalation (`PRJ-5724`).

`complete` is true only when all items are supplied; `missing[]` lists gaps and `checklist[]` guides operators. Since v1 has no paid subscription/billing provider, chargebacks are not expected; the process is ready for any future paid tier and adheres to the $0 spend policy.

**Tests:** `apps/api/test/observability-alerts-fraud-controls.test.ts` verifies caps/throttling, fraud alerts incl. key burst/hoarding, admin endpoint auth, chargeback evidence completeness/missing items and docs.
