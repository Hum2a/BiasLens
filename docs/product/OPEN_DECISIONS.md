# Open decisions for Humza (batched)

- **Ticket:** PRJ-5485
- **Rule:** Only Humza decides these. Each has a recommended default; work continues on the default where safe. Answer in one batch with the numbers.
- **Status 2026-12-28:** 8 open, 2 resolved by the run brief.

| # | Decision | Ticket | Options | Recommended default | If no answer |
| --- | --- | --- | --- | --- | --- |
| 1 | Canonical domain | PRJ-6135 | `biaslens.humza.website` · `biaslens.vercel.app` · other | **`biaslens.humza.website`** on Cloudflare | Build is hostname-agnostic; deploy config uses `biaslens.humza.website` as placeholder; do not cut over DNS |
| 2 | Public launch vs quiet agent-only | PRJ-5483 | public launch · quiet agent-only | **Quiet agent-only first**, public reader URL second | Keep reader UI on preview/local; no public announcement |
| 3 | Paid spend / paid AI / paid API tier | PRJ-6099, 6100 | $0 forever · small monthly cap (state amount) per service | **$0**; no paid AI or API upgrades in v1 | Stay on free tiers, degrade gracefully, no spend |
| 4 | Legacy credential rotation | PRJ-5397 (finding) | rotate/revoke now · leave | **Revoke/rotate** legacy Firebase web config, any Firebase admin service account and the hard-coded Currents key (old repo is public in git history) | No new code uses legacy creds; treat as compromised |
| 5 | Legacy deployment retirement | PRJ-5398, 6134 | retire now · freeze read-only · keep | **Freeze, then retire** `biaslens.vercel.app` and Firebase project after archive tag review | Archive tag/branch exists; old app untouched until Humza acts |
| 6 | Legal contact + notice/takedown inbox | PRJ-6166 | address `legal@…` / existing Humza contact | **A monitored alias** (e.g. `biaslens@humza.website`) nominated by Humza | Docs use placeholder `[LEGAL CONTACT]`; page not published |
| 7 | External neutrality reviewer | PRJ-6191 | paid/academic/volunteer | **Volunteer/academic reviewer** after MVP; scope pre-launch only if free | Methodology + open evals published; external audit scheduled fast-follow |
| 8 | Primary target region/locale for ranking | PRJ-5443 | UK-first · global-first | **UK-first with global sources** (English) | Presets default UK relevance; global remains in feed |
| 9 | Display of outlet bias labels | PRJ-5417, 6189 | keep legacy Left/Centre/Right labels · signed explainable spectrum | **Signed explainable spectrum + confidence**, Legacy Left/Centre/Right retained only as low-confidence seeds | Reader shows signed score and "low confidence — seeded estimate" note |
| 10 | Brand/logo final sign-off | PRJ-5410, 5411 | keep legacy name/logo · refresh | **Keep BiasLens name** (already confirmed in brief); minimal refreshed mark fast-follow | Text wordmark used; no new logo asset required |

## Resolved by the 2026-12-28 run brief

- **New build vs revive** (PRJ-5396): new build; archive legacy; salvage name/concepts/source list/outlet-bias seeds. Recorded in ADR 0001.
- **Product name** (PRJ-5410): **BiasLens** retained. Recorded in ADR 0004.
- **Repository boundary** (PRJ-5400): standalone `Hum2a/BiasLens` consumed via REST/MCP. Recorded in ADR 0003 (Humza may still veto).
- **Architecture** (PRJ-6036 etc.): Cloudflare-native recommended default. Recorded in ADR 0002 (Humza may still veto).

## How to answer

Reply with e.g. `1: biaslens.humza.website, 2: quiet, 3: $0, 4: revoke, 5: retire, 6: biaslens@…, 7: volunteer, 8: UK-first, 9: signed spectrum, 10: keep`. Answers will be recorded in the linked decision tickets and ADRs.
