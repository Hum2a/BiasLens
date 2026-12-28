# ADR 0005 — Humza decision batch (10 open decisions) — all approved 2026-12-28

- **Status:** Accepted by Humza ("Yes to all, continue", 2026-12-28)
- **Tickets:** PRJ-5485, PRJ-6135, PRJ-5483, PRJ-6099, PRJ-6100, PRJ-5443, PRJ-5410, PRJ-5411, PRJ-5412, PRJ-5417, PRJ-5397, PRJ-5398, PRJ-6134, PRJ-6166, PRJ-6191

## Resolved decisions

| # | Decision | Answer |
| --- | --- | --- |
| 1 | Canonical domain | **`biaslens.humza.website`** (Cloudflare Worker; DNS/cutover is an operator step with Cloudflare credentials) |
| 2 | Launch mode | **Quiet agent-only first**; reader UI stays on preview until public launch is explicitly confirmed |
| 3 | Paid spend / paid AI / API tier | **$0** for v1; no paid AI or paid API upgrades; paid AI path hard-blocked by default (`resolveAiSpendPolicy` → cap 0) |
| 4 | Legacy credential rotation | **Revoke/rotate** legacy Firebase web config/admin credentials and hard-coded Currents API key (old repo public; treated as compromised). Operator action in Firebase/Currents consoles; no new code depends on them |
| 5 | Legacy deployment retirement | **Freeze, then retire** `biaslens.vercel.app` + Firebase project after archive tag review; old app not resurrected |
| 6 | Legal + takedown contact | **`biaslens@humza.website`** adopted in docs, API `/bot`, `/security.txt`; mailbox/alias setup is an operator step |
| 7 | External neutrality reviewer | **Volunteer/academic reviewer after MVP**; methodology + evals published meanwhile; no paid auditor in v1 |
| 8 | Primary region/locale | **UK-first with global English sources**; presets default UK relevance while global feed stays available |
| 9 | Outlet bias labels | **Signed explainable spectrum + confidence** in UI/API; legacy Left/Centre/Right kept only as low-confidence seed prior (not authoritative badge) |
| 10 | Brand/logo | **Keep BiasLens name** + positioning line "See how the same story is told across the press."; text wordmark + minimal spectrum favicon now, refreshed logo fast-follow |

## Consequences

- All ten open decisions are closed; `docs/product/OPEN_DECISIONS.md` updated with resolution table.
- Placeholder legal/privacy/bot contacts replaced with `biaslens@humza.website`; actual mailbox creation remains with Humza (operator).
- Cloudflare provisioning/deploy, DNS cutover, nightly backups and legacy console rotations are operator tasks requiring credentials; code/config defaults target `biaslens.humza.website` and $0 free tier.
- `docs/ops/COST_GUARDRAILS.md` documents free-tier budgets/alerts; `packages/shared/src/spend.ts` enforces the $0 AI gate in code with tests.
- Brand kit: `docs/design/BRAND.md`, `apps/web/public/favicon.svg`.
