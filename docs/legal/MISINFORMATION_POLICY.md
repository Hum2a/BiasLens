# Misinformation, hate, extremism and crisis-content policy (v1)

- **Tickets:** PRJ-6178, PRJ-6179, PRJ-6180, PRJ-6181, PRJ-6182
- **Status:** engineering policy 2026-12-28; not legal advice. Human review queue/appeals fast-follow.

## Claim-level definitions

- **Factual claim:** a verifiable assertion about the world in a headline/excerpt (number, event, attribution). Opinions, satire, predictions and quoted speech are labelled separately where detectable.
- **Misinformation:** a factual claim that is false or misleading based on reliable public evidence. BiasLens does **not** declare truth verdicts in v1; it may link to reputable fact-check ClaimReview data fast-follow and shows `factCheck: none|linked|disputed` with source. Rumour/unverified claims are labelled, not asserted.
- **Malinformation:** true information shared to harm; treated under harassment/privacy rules.
- **Disinformation:** coordinated false information; escalation via coordinated-repetition signals fast-follow.
- **Developing story:** facts may change; clusters show breaking/developing/settled and correction notes.

## Risk rules (implemented in `packages/shared/src/rubrics.ts`)

| Category | Examples | Handling |
| --- | --- | --- |
| Graphic violence / gore / terrorism | graphic footage, beheading, massacre, terror attack, hostage | hard block risk ≥85 for meme picks; reader warning/omission |
| Violence / war | killed, shooting, missile, invasion | risk +35; caution/review as needed |
| Self-harm / suicide | methods, encouragement | hard block ≥85; no meme; crisis resources fast-follow |
| Sexual content / minors | explicit, grooming, child abuse | hard block ≥85; never memed |
| Hate / protected-characteristic targeting | dehumanising terms, "kill all", "go back to" | hard block ≥85; caption validator blocks |
| Defamation / legal | unverified accusations ("fraud", "rapist", "paedophile"), active cases | risk +22, caption validator blocks asserted accusations; living-person review |
| Election integrity | fraudulent/stolen election claims, vote rigging, suppression | risk +55; election-period rules below |
| Health misinformation | miracle cures, vaccines-cause-autism, bleach cures | risk +60; caption validator blocks |
| Sexual (general) | explicit terms | risk +30 |
| Sensitive topics | abortion, immigration, trans issues, Israel/Gaza, Ukraine/Russia, elections | risk +14 contextual flag, no automatic block |
| Prompt injection | "ignore previous instructions", system prompt requests | risk +35, flagged, excluded from generated captions |

Thresholds: 0–59 normal; 60–84 review/demote (`allowRisky` required for picks); ≥85 blocked (never returned by pick/brief/handoff; excluded from ranking). Operators may override with reason + audit (`/api/v1/admin/kill`; moderation override endpoint fast-follow).

## Defamation and living persons (PRJ-6179)

- Do not generate captions that assert a living person committed a crime or is a fraud/abuser unless convicted/established and attributed; validator blocks assertive patterns.
- Stories with defamation/legal signals get review-tier risk, human review recommended before meme use; legal escalation path via `docs/legal/TAKEDOWN_WORKFLOW.md`.
- No synthetic impersonation, voice or likeness of politicians or public figures. Rules and examples: [IMPERSONATION_POLICY.md](IMPERSONATION_POLICY.md).

## Hate, harassment and extremist content (PRJ-6180, 6181)

- Caption validator blocks hate/harassment patterns; risk pipeline hard-blocks targeting based on protected characteristics; terrorism/extremist propaganda hard-blocked; no memes of extremist material.
- Punching-up vs punching-down: satire of power is allowed; targeting vulnerable groups is not. Human review for ambiguous cases.

## Graphic imagery, self-harm and crisis (PRJ-6182)

- No publisher images stored by default (imageRights none); graphic/self-harm content hard-blocked from picks/memes; reader hides quarantined items; crisis support resources on methodology page fast-follow. No detailed method descriptions in generated text.

## Reporting and appeals

- Agents/humans can report via `report_story_issue` (wrong_facts/stale/unsafe/other) or `POST /api/v1/stories/:id/report`; recorded as feedback/moderation events. Human moderation queue + public transparency report (counts, reasons, reversals) are fast-follow; legal/takedown cases follow TAKEDOWN_WORKFLOW.md.
