# AI transparency and labelling position (UK/EU)

- **Ticket:** PRJ-6168 (with PRJ-6045, 6100)
- **Status:** Engineering position 2026-12-28; not legal advice. Review against UK AI transparency expectations and EU AI Act transparency obligations before public/monetised launch.

## What BiasLens does in v1

- **No generative AI / no LLM calls / $0 AI spend.** Scoring, clustering, summaries and caption drafts are deterministic, rule-based code (rubrics `scores-v1`, `lean-v1`, `presets-v1`). No third-party model provider is called.
- Eventual AI-assisted features (e.g. LLM summaries) require: cost estimate + Humza approval, eval gates, model registry, cached outputs, disclosure here and in UI, and a versioned rubric/model label on each output.

## Labelling in product

- Every score carries `rubricVersion` and `computedAt`; explanations show drivers/contributions; methodology page explains deterministic scoring and limitations in plain English.
- Reader UI shows "scores are explainable estimates, not verdicts", "personalisation off", "AI spend $0 / deterministic v1" on methodology page.
- Meme briefs include caption policy, risk flags and provenance; captions are drafts (human/agent reviews before posting); AI-generated imagery is not used in v1 (if added, label `generated` in asset provenance and caption/alt text disclosure).
- No deepfakes or synthetic impersonation; no biometric or emotion recognition of individuals; no social scoring.

## EU AI Act / UK considerations

- Not a prohibited practice; not a high-risk AI system as defined in v1 (no individual profiling, no employment/education/law-enforcement/essential-services decisions). Bias/framing estimate is a transparency aid for news, not a decision about people.
- If ranking becomes personalised or LLM-generated summaries/memes are introduced, revisit high-risk/transparency classification and add risk assessment/DPIA.
- Algorithmic output notices: documents/scores show version and method; user-facing disclaimer displayed; publisher appeal route available.

## Governance

- Changes to scoring rubrics/prompts/models require changelog entry (`docs/legal/RANKING_CHANGELOG.md`), eval run, and rollback plan.
- Operator logs maintain auditability; no automated decision with legal effect about an individual.
