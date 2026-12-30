# Claim check-worthiness scoring (PRJ-5655)

- **Version:** `check-worthiness-v1` (`computeCheckWorthiness` in `packages/core/src/checkWorthiness.ts`; attached to every `ScoreObject.checkWorthiness`).
- **Features & weights** (sum = 1.00):
  | Feature | Weight | Signals |
  | --- | --- | --- |
  | `checkability` | 0.30 | numeric claims (18 pts each) + verifiable claim cues (announced, report, study, data, figures, statistics, percent, record, increase, decrease, banned, approved, ruled, charged, found, survey, audit, budget, plan, policy, pledged, target, deadline, crisis, warning, shortage, rate, cost, price) |
  | `potential_harm` | 0.25 | risk flags (health/election misinfo 60, self-harm/sexual/graphic violence 55, hate targeting 50, violence 35, defamation 25, prompt injection 20, others 20) + harm vocabulary (health, vaccine, cancer, election, scam, fraud, bank, safety, recall, victims, children, hospital, nhs, rent, energy, …) |
  | `public_interest` | 0.20 | topic weights (health 85, politics 80, business/world/crime/emergencies 75, tech/science 65, general 45, sport 40, culture 35, weird 30) + institutional cues (government, nhs, council, parliament, election, budget, tax, police, court, hospital, school, energy, inflation, war, storm, strike, …) |
  | `virality` | 0.15 | story virality score |
  | `novelty` | 0.10 | freshness score (or age: ≤6h 85, ≤24h 65, ≤72h 45, older 20) |
- **Score:** `round(Σ weight × feature)` clamped 0–100; bands `high >= 65`, `medium >= 35`, `low < 35`.
- **Inspectable reasons:** `reasons[{ feature, value, weight, contribution, evidence[] }]` lists the exact matched claims/cues/flags/topics for every feature; `provenance { version, rule }`.
- **Queue use:** `GET /api/v1/admin/review` items expose `checkWorthiness` (core score when available) and `checkWorthinessReasons`, and sort by lane then escalation then check-worthiness.
- **Calibration:** `fixtures/evals/check-worthiness-eval.json` (4 important claims + 8 noise items). Test requires top-decile/top-3 to contain ≥75% of human-labelled important claims and all reasons/contributions to reproduce the score.
- **Exposure:** `scores.checkWorthiness` on every score (full dossier), feed items (`checkWorthiness`), full MemeBrief (`checkWorthiness`; compact bundles omit to preserve budget).
