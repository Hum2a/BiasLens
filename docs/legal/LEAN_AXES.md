# Lean axes rubric v2: topic lean, framing lean, institutional trust (PRJ-5737, PRJ-5740, PRJ-5743)

- **Version:** `lean-axes-v2` (`LEAN_AXES_VERSION` in `packages/shared/src/leanRubrics.ts`; computed by `computeLeanAxes` in `packages/core/src/leanAxes.ts`).
- **Purpose:** separate *what the story is about* (topic lean), *how the headline is worded* (framing lean), and *trust/distrust toward institutions* (establishment axis), and calibrate the neutral midpoint for genuinely neutral reporting.
- **Scale:** each axis scores `-100..100` (`left`/`distrust` negative, `right`/`trust` positive, `centre`/`mixed` around 0); bands `left`/`right`/`centre` at ±15 thresholds (trust: `distrust`/`trust`/`mixed`). Scores are explainable estimates, not verdicts.

## Anchor counts (>= 20 anchors per band)

Every band below publishes **>= 20 anchors** (enforced in `apps/api/test/lean-bullets-evidence-variants.test.ts`):

| Axis | Band | Anchors | Count |
| --- | --- | --- | --- |
| Topic lean | left (`-100..-15`) | tax the rich, wealth tax, windfall tax, corporate greed, profiteering, workers' rights, union rights, minimum wage rise, public ownership, nationalise, nationalise railways, renationalise, austerity cuts, slashed benefits, welfare cuts, privatisation, privatised, inequality, cost of living crisis, housing crisis, renters, homelessness, trade union, strike action, public services, nhs funding, climate action, net zero, tax avoidance, loopholes, billionaires, big business, migrant rights, refugees welcome, social housing, child poverty, food banks, living wage, sick pay, universal credit cut | 40 |
| Topic lean | right (`+15..+100`) | tax cuts, tax burden, lower taxes, small state, deregulation, red tape, cut red tape, free market, free trade, enterprise, entrepreneurs, small business, backing business, job creators, wealth creation, growth plan, taxpayer, taxpayers, hardworking families, hard-working families, benefit cap, welfare reform, work incentives, law and order, strong borders, border control, illegal migration, stop the boats, national security, defence spending, armed forces, private sector, choice in public services, parental choice, planning reform, housebuilding, nuclear power, fracking, oil and gas, motorists, fuel duty cut, farmers, common sense, balanced budget, fiscal responsibility | 45 |
| Topic lean | centre (`-15..+15`) | published, announced, confirmed, said in a statement, figures show, report finds, according to, official data, official figures, meeting, committee, consultation, scheduled, quarterly, annual, review, evidence, analysis, survey, statistics, spokesperson, document, filed, listed, noted, reported, stated, held, appointed, resigned, resignation, election result, court ruling, hearing, inquiry, audit, budget document, policy paper, white paper, press release, data release, monthly figures | 42 |
| Framing lean | left | slashed, slammed, blasted, hammered, gutted, devastating cuts, cruel, heartless, shameful, disgraceful, scandal, outrage, fury, betrayal, broken promise, failed, shambles, chaos, cover-up, profiteering, greed, exploiting, punishing, attack on, war on, assault on, demonised, neglected, abandoned, left behind, struggling families, vulnerable, victims, ordinary people, working people, frontline, underfunded, crumbling, sold off, giveaway, handout, loophole, tax dodge | 43 |
| Framing lean | right | red tape, nanny state, nanny-state, woke, left-wing, remoaner, snowflake, politically correct, tax raid, tax grab, war on motorists, war on drivers, war on farmers, benefit scroungers, skivers, shirkers, illegal migrants, invasion, swamped, bureaucrats, unelected, quango, bloated, wasteful, wasted millions, botched, shambolic, toxic, hard-left, marxist, liberal elite, mainstream media, msm, big government, nanny, stealth tax, jobs tax, tax bombshell, common sense, silent majority, law-abiding, hardworking taxpayers, backing business, pro-growth | 45 |
| Framing lean | centre | published, announced, confirmed, said, statement, figures, data, report, analysis, survey, review, committee, hearing, inquiry, audit, according to, official, statistics, document, listed, filed, noted, reported, stated, scheduled, annual, quarterly, consultation, minutes, transcript, spokesperson, evidence, findings, summary, briefing, press conference, released, recorded, measured, estimated, projected | 41 |
| Institutional trust | trust (`+15..+100`) | independent watchdog, official data, official figures, official statistics, regulator confirmed, court ruled, judge ruled, peer-reviewed, auditors found, public inquiry, statistics show, experts said, scientists found, commission concluded, independent review, transparent, accountable, published report, open data, cross-party, ombudsman, judicial review, parliamentary committee, select committee, evidence session, audited accounts, published figures, independent regulator, verified, confirmed by, footage shows, documents show, records show, data shows, survey found, study found, inquiry heard, watchdog said, audit found, review found | 40 |
| Institutional trust | distrust (`-100..-15`) | cover-up, cover up, scandal-hit, corrupt, broken promise, failed watchdog, toothless regulator, bureaucrats, unelected, quango, propaganda, mainstream media, msm, experts wrong, so-called experts, government shambles, ministers hiding, obstructed, stonewalled, wasted millions, botched contract, cronyism, stitch-up, ruling elite, deep state, police state, nanny state, big tech censorship, big pharma, hidden agenda, conspiracy, coverup, failed, chaos, shambles, corruption, scandal, spin, lie, lies, lied, whitewash, swept under the rug, trust deficit, snout in the trough, jobs for the boys, old boys network, secretive, behind closed doors, not accountable, no accountability, unaccountable | 53 |

## Scoring

- For topic and framing lean: `score = round(((rightHits - leftHits) / (leftHits + rightHits)) * 100)` (0 when neither side fires); bands: left `<= -15`, right `>= +15`, otherwise centre. Confidence: `min(0.95, 0.40 + 0.12*hits + 0.02*centreHits)`; centre-only text gets 0.50-0.75 confidence. Matched anchors are returned in `anchors[]` with hit counts.
- For institutional trust: `score = round(((trustHits - distrustHits) / (trustHits + distrustHits)) * 100)`, bands `trust` (`>= +15`), `distrust` (`<= -15`), `mixed` otherwise.
- `framingVsTopicGap = |topicLean.score - framingLean.score|`; a gap `>= 30` flags that headline framing diverges from the underlying topic.
- Non-English stories: English cue/anchor models are not applied to framing; axes are still emitted for transparency but carry no prior weight.

## Quoted speech and satire (PRJ-5741)

| Words | Topic lean | Framing lean and trust | Main lean score |
| --- | --- | --- | --- |
| The outlet's own | Counted | Counted | Counted |
| In quotation marks, or a claim by a named speaker ("..., union leader warns") | Counted, because the story is still about it | Not counted | Not counted; listed as `attributed_cue` |
| In a satire | Counted | Not counted | Always 0 with confidence 0.15 and the signal `satire_gate`, whatever the outlet |

Satire often says the opposite of what it means, so its words cannot be read as a position. It is also left out of a story group's middle and spread when the group has factual reports.

A story is satire only if the outlet is a known satire site, or the story is labelled satire in its headline, summary or address (`satire-v2`). Phrases such as "area man" can only make it "possibly satirical", which changes no score.

**Effect.** On the 24 calibration items the average framing error fell from 46.0 to 8.5 and the trust error from 35.4 to 10.4. Half of those items were written for this change by the same author. Of 2,107 live stories, 19 lost a framing score that rested only on quoted words, out of 111 that had one, and 4 lost a trust score.

**Limits.** Choosing which quote to put in a headline is itself framing, and this does not measure it. Unlabelled satire on an unknown site is missed.

## Neutral midpoint calibration (PRJ-5743)

- **Midpoint:** `NEUTRAL_LEAN_MIDPOINT = 0`; genuinely neutral, procedural reporting with only centre anchors scores exactly 0 on topic and framing axes (null/zero lean before any outlet prior).
- **Calibration set:** `fixtures/evals/lean-calibration.json` (24 items: quoted, attributed and satirical headlines, left/right/centre, mixed, framing-loaded, trust/distrust and 3 `neutral: true` items).
- **Agreed thresholds (enforced in tests):** topic-lean MAE `<= 20`; framing-lean MAE `<= 20`; institutional-trust MAE `<= 20`; neutral midpoint error (mean absolute topic-lean score on `neutral: true` items) `<= 8` (actual 0). Targets are anchored band estimates (`±90`/`0`), so a perfect classification has MAE 10.
- **Recalibration:** if anchor or threshold changes shift MAE or midpoint error beyond thresholds, revise anchors and re-measure on this fixture; record changes in `CHANGELOG.md` and bump `lean-axes-v2` if the meaning of an axis changes.
- **Exposure:** `scores.bias.axes` on every scored story; full dossier (`?mode=full`), MemeBrief full mode (`leanAxes`), and feed items (`leanAxes`). Compact pick bundles omit axes to preserve the 2.2k token budget.
