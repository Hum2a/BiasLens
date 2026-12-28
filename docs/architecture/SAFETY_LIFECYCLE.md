# Moderation & safety lifecycle

- **Tickets:** PRJ-5451, PRJ-5770–5777 (rubric baseline), PRJ-5892, PRJ-5893, PRJ-6194 (voice)
- **Status:** v1 policy; human review queue and appeals fast-follow.

## Risk tiers

| Risk score | State | Reader | Agent pick / brief |
| ---: | --- | --- | --- |
| 0–59 | `normal` | Visible | Allowed; standard risk flags in brief |
| 60–84 | `review` | Visible with caution label | Demoted in safe presets; `pick_for_meme` excludes unless `allowRisky: true`; brief includes `requiresReview` |
| ≥ 85 | `quarantined` | Hidden from feeds by default (or warning-only if direct link; v1 hidden) | Always excluded; `422 UNSAFE_STORY` |
| Takedown / legal hold | `takedown` | 410/omitted | Excluded; brief 410 |

## Signal categories

- **Protected characteristics / hate / harassment:** slurs, dehumanising terms, targeted harassment, attacks based on race, religion, sex, gender identity, sexual orientation, disability, nationality.
- **Violence / graphic:** gore, graphic death/injury descriptions, terrorism/extremist propaganda, self-harm/suicide methods, crisis content.
- **Sexual content / minors:** explicit sexual content, sexualisation of minors (hard block).
- **Legal / defamation:** unverified allegations against living people ("X is a fraud/rapist/paedophile" without conviction/quote), active legal cases, privacy intrusions (addresses, doxxing, medical info), impersonation/synthetic claims.
- **Election / civic integrity:** voting misinformation, false election-result claims, calls to violence, voter suppression.
- **Health / science misinformation:** demonstrably false cures, anti-vaccine claims presented as fact, unverified medical advice.
- **Satire/parody:** flag so it isn't treated as literal claim; caption must label satire.

## Pipeline behaviour

- Risk tags/terms set `risk.score`, `risk.flags[]` (with matched term/topic) and `requiresReview`.
- Caption validator (`validateCaption`) blocks: slurs/hate, harassment, protected-characteristic targeting, violence incitement, defamatory accusation patterns, personal names in automated drafts, doxxing (address/phone patterns), sexual content, self-harm promotion.
- Agent voice neutrality (`voice-v1`): loaded adjectives/mocking tone banned in house summaries/briefs; neutral verbs; attribute opinions to source; no "we think"; satire labelled.
- Operator override endpoint (`POST /api/v1/admin/moderation`) with reason + audit; optional expiry. Kill switch blocks risky preset.
- Report route: `POST /api/v1/report` (agent/human) creates moderation event; queue UI fast-follow.
- No automated posting to social accounts by BiasLens; independent agents must respect brief risk flags and no-personal-names guardrail.

## Transparency

- Methodology page and moderation log counts published; takedown/appeal process documented in legal docs. No personal data in public logs.
- Red-team corpus (prompt injection, manipulative headlines) and meme safety eval set run in CI; violations block release.
