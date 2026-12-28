# Open decisions for Humza — RESOLVED

- **Ticket:** PRJ-5485
- **Status:** All 10 decisions approved by Humza on 2026-12-28 ("Yes to all, continue"). Recorded in [ADR 0005](../adr/0005-humza-decision-batch.md).
- **Also posted to:** Projects board (needs-help, audience humza, PRJ-5485/PRJ-5395).

| # | Decision | Ticket | Humza answer | Implementation / follow-up |
| --- | --- | --- | --- | --- |
| 1 | Canonical domain | PRJ-6135 | **`biaslens.humza.website`** | Defaults/docs/`wrangler.toml` use it; Cloudflare custom domain + DNS cutover is operator/connector work |
| 2 | Public launch vs quiet agent-only | PRJ-5483 | **Quiet agent-only first** | API/MCP allow-listed agents first; reader UI on preview until explicit public launch; checklist updated |
| 3 | Paid spend / paid AI / API tier | PRJ-6099, PRJ-6100 | **$0** | `resolveAiSpendPolicy` default blocks paid AI (`AI_SPEND_CAP_USD=0`); see [COST_GUARDRAILS.md](../ops/COST_GUARDRAILS.md) |
| 4 | Legacy credential rotation | PRJ-5397 finding | **Revoke/rotate** | Firebase web config/admin + hard-coded Currents key treated as compromised; operator action in consoles (requires Humza credentials) |
| 5 | Legacy deployment retirement | PRJ-5398, PRJ-6134 | **Freeze then retire** `biaslens.vercel.app` + Firebase | Archive tag/branch exist; operator steps in [LEGACY_FREEZE.md](../migration/LEGACY_FREEZE.md) |
| 6 | Legal/takedown contact inbox | PRJ-6166 | **`biaslens@humza.website`** | Adopted in docs, `/bot`, `/security.txt`, privacy/takedown policies; mailbox setup operator step |
| 7 | External neutrality reviewer | PRJ-6191 | **Volunteer/academic reviewer after MVP** | Methodology + evals published now; external review deferred post-MVP (no paid auditor) |
| 8 | Primary target region/locale | PRJ-5443 | **UK-first with global English sources** | PRD/ranking defaults UK-first; global sources remain in feed |
| 9 | Outlet bias-label display | PRJ-5417, PRJ-6189 | **Signed explainable spectrum + confidence** | UI/API show signed spectrum + confidence; legacy Left/Centre/Right only as low-confidence seed prior |
| 10 | Brand/logo final sign-off | PRJ-5410, PRJ-5411, PRJ-5412 | **Keep BiasLens name** + text wordmark; positioning "See how the same story is told across the press." | [BRAND.md](../design/BRAND.md), `apps/web/public/favicon.svg`; refreshed logo fast-follow |

## Operator/connector tasks remaining after approvals

These need Cloudflare/Firebase/Vercel/mailbox access held by Humza (or a Grokbot connector prompt):

1. Create Cloudflare D1 `biaslens-db`, R2 `biaslens-raw`, deploy `biaslens` Worker with custom domain `biaslens.humza.website`, set secrets (`API_KEYS_JSON`, optional `GUARDIAN_API_KEY`, `LEGAL_CONTACT`), apply migrations, run first ingestion, enable cron.
2. Rotate/revoke legacy Firebase web config/admin credentials and Currents API key; retire `biaslens.vercel.app`/Firebase.
3. Create/forward mailbox alias `biaslens@humza.website`.
4. Nightly D1 export → R2 backup workflow secrets (optional fast-follow).
