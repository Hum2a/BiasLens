# Ranking weights and bias audit changelog

- **Ticket:** PRJ-6197
- **Rule:** Any change to presets, rubrics, lexicons or score thresholds must bump a version string and add an entry here with rationale + eval evidence.

## 2026-12-28 — v1 initial (`scores-v1`, `lean-v1`, `presets-v1`, `scores-rubric-v1`)

- Deterministic v1 rubrics shipped: bias (signed −100..+100, outlet prior ≤0.25 weight + framing cues), sensationalism, virality, memeability, freshness (topic half-lives), risk, diversity, absurdity/fandom/positivity.
- Presets: balanced, breaking, meme-hunt, lore-drop, shitpost, wholesome, safe-viral, deep-dive. Risk thresholds: demote ≥50–60 depending on preset, block ≥85; safe presets keep risk weight floor ≥0.10.
- Bias is **not** a ranking weight in any preset (no direct exposure boost/suppression by lean). Ranking is non-personalised.
- Added prompt-injection risk rule (weight 35) after red-team eval.
- Added public "Why this order?" explanations with contributions, weights, risk adjustment, version, timestamp.
- Evals added: golden clusters (pairwise F1), bias anchors accuracy + Cohen's kappa inter-rater, meme safety set, prompt-injection red team, attribution/neutral voice checks, snapshot regression.
- Limitations published: English-only, headlines are short, sarcasm not reliably detected, outlet priors coarse; scores are estimates not verdicts.
