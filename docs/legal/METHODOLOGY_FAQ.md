# Methodology: FAQ and glossary

- **Ticket:** PRJ-6224 (also PRJ-6188, 6035)
- **Canonical methodology:** [OUTLET_BIAS_METHODOLOGY.md](OUTLET_BIAS_METHODOLOGY.md), [RANKING.md](../architecture/RANKING.md), [EVALS_AND_FAIRNESS.md](EVALS_AND_FAIRNESS.md)

## FAQ

**Is BiasLens saying which outlet is right?** No. BiasLens estimates *framing* (how a headline leans and how sensational it is), not truth. Truth claims require evidence and are outside the score; fact-check links are fast-follow.

**How is lean estimated?** A deterministic rubric combines a low-confidence outlet seed prior with matched framing cues in the headline/excerpt. Every score shows confidence and the evidence terms. A seeded outlet alone can only move the estimate ±15–20 with low confidence (≤0.35).

**Why is a score low confidence?** Headlines are short; without clear cues or with only the outlet prior, confidence is low and "seeded estimate" is shown. Sarcasm isn't reliably detected in v1.

**Does bias affect ranking?** No. Bias is not a ranking weight in any preset. Ranking uses freshness, buzz, meme potential, source diversity, risk, absurdity/fandom/positivity and authority per preset. "Why this order?" shows every contribution.

**Why do some stories need review?** Risk 60–84 needs `allowRisky`/human review and is demoted in safe presets; risk ≥85 (graphic violence, self-harm, hate targeting, child sexual content, etc.) is blocked.

**Are you storing full articles or images?** No. Headline, link, ≤280-char excerpt (≤160 paywalled/metadata-only; none for metadata-only), timestamps and rights flags. No article-page scraping, no cookie/paywall bypass, no publisher images in memes.

**Is AI used?** Not in v1 — zero paid AI, deterministic scoring/drafts. Any future LLM use requires spend approval, evals and disclosure.

**How do I report a wrong label or takedown?** Email the legal contact `biaslens@humza.website`; procedure in [TAKEDOWN_WORKFLOW.md](TAKEDOWN_WORKFLOW.md). Agents can `report_story_issue` / `submit_feedback`.

## Glossary

| Term | Meaning |
| --- | --- |
| Cluster | Group of headlines from different outlets covering the same story/event |
| Representative headline | Verbatim headline from the best-ranked member (trust, completeness, earliest) |
| Bias / lean estimate | Signed −100 (left) … 0 (centre) … +100 (right) estimate of framing direction |
| Framing spread | 0–100 spread of member lean estimates; high = outlets frame very differently |
| Freshness | 0–100 exponential decay from published time with topic half-life |
| Buzz | 0–100 pickup/velocity estimate from outlet count, recency, headline excitement |
| Meme potential | 0–100 absurdity/contrast/relatability/captionability fit, capped by risk |
| Risk | 0–100 safety/legal sensitivity (higher = more caution) |
| Claim | Time-boxed reservation of a story by an agent (TTL 30 min default) |
| MemeBrief | Versioned JSON contract for meme handoff (angles, facts, captions, rights) |
| Metadata-only | Source stores headline/link/timestamp only (no excerpt/body/images) |
| Prompt injection | Untrusted feed text trying to instruct agents; sanitised, flagged, never executed |
