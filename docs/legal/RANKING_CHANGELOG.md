# Ranking weights and bias audit changelog

- **Ticket:** PRJ-6197
- **Rule:** Any change to presets, rubrics, lexicons or score thresholds must bump a version string and add an entry here with rationale + eval evidence.

## 2026-12-31 — related stories that only share a country (`historical-links-v4`)

**Why.** A snow forecast listed a steel industry story as related, because both named the UK.

- A country on its own no longer links two stories. They also need a shared subject word or another name.
- "Anniversary" and "sequel" need the same.

**Evidence.** For 300 of 1,500 stored stories, links resting only on a country fell from 82 to 6, and all links from 1,078 to 1,009.

**Limits.** About 25 country names are listed. Others still count as a name.

## 2026-12-31 — trafficked people, and Epstein by surname (`risk-v6`)

**Why.** "New report sheds light on Epstein abuses" scored 0 for risk, because the rule only knew the full name. "Epstein 'trafficked woman from Britain'" scored 22. Either could have been offered for a meme.

- The surname counts when the story also has a word such as abuse, ranch, victims or trafficking. Brian Epstein, the Beatles' manager, does not count.
- Trafficking counts when it is of people. Drug trafficking does not.
- Both score at least 64: shown to readers, kept out of meme picks.

**Evidence.** Of 3,190 stored and live stories, two changed, both of them the ones above.

**Limits.** Written after seeing those headlines. A different Epstein near one of those words would be caught too.

## 2026-12-31 — which new stories are saved (`interest-v2`)

**Why.** An update saves at most 400 stories. Stories already stored took most of the places, so new ones were left out.

- Only new stories count towards the 400. A stored story is always kept, so a changed headline is recorded.
- Recent releases from official bodies are always kept, because reports are checked against them.
- Stories older than the 30 days we keep are skipped. They used to be saved and deleted in the same update.
- The score itself and its threshold of 40 are unchanged.

**Evidence.** In the 31 December 06:00 UTC update, 737 of 1,469 stories passed the score but were left out. ONS, NASA, the CDC, FDA, SEC, White House and ECDC had none saved.

**Limits.** More than 400 good new stories in one update are still cut to the 400 with the highest scores.

## 2026-12-31 — children who are hurt (`risk-v5`)

**Why.** A headline about a boy tied, dragged and beaten as a public punishment scored too low for risk, so it could have been offered for a meme.

- A story that names a child and says they were beaten, burned, starved, bullied or similar now scores at least 70. It is still shown, but stays out of meme picks.
- Sports results, such as "England girls beaten 3-1", are left alone.

**Evidence.** On 2,107 stored stories, one changed: that one. Found in a set of 96 random headlines. See `docs/ops/ACTIVE_LEARNING.md`.

**Limits.** The rule was written after seeing the headline. It needs a word for a child, so a named young person is missed. Older stored stories keep their score.

## 2026-12-30 — Headline says more than the summary (`headline-support-v1`, `labels-v2`)

**Why.** A headline can state as fact what the outlet's own summary calls possible, alleged or untrue.

- Five rules: certainty, a bigger number, "all" for "some", cause for link, and the opposite.
- Adds a caution label. It changes no score and no ranking.

**Evidence.** 70 invented pairs in `fixtures/evals/headline-support.json`. See `docs/ops/HEADLINE_SUPPORT.md`.

**Limits.** Compares the headline with a short summary, not the article. English only. One labeller (Claude).

## 2026-12-30 — Light a headline puts a name in (`name-tone-v1`)

**Why.** The tone of a whole headline cannot tell "A crushes B" from "B crushes A".

- Rules on the words next to the name decide good, bad or neither. Being a victim, being unlucky and speaking are neither.
- Shown on name pages only. It changes no ranking and no lean score.

**Evidence.** 99 names in real headlines, in `fixtures/evals/name-tone.json`. See `docs/ops/NAME_TONE.md`.

**Limits.** English headlines only. About one in four names in a good or bad light is missed. One labeller (Claude).

## 2026-12-30 — reports of one strike grouped together (`same-event-v4`, `group-repair-v2`, `event-frame-v1`)

**Why.** In a big story the words headlines share are too common that week to join them. Only 17% of the pairs reporting one event were found on the tuning headlines, and reactions were grouped with the strike itself.

- Headlines that report a strike on the same place and nothing else join each other if they came out within 12 hours.
- A country's reaction joins other reports of that reaction, and never the strike or another country's reaction. Suggested merges follow the same rule.
- Everything else is grouped as before.

**Evidence.** Tuning headlines: recall 0.168 to 0.632, precision 0.727 to 1. The check set and a new set of 298 headlines labelled beforehand score the same as before. See `docs/ops/SAME_EVENT_REPORT.md` and `docs/ops/EVENT_FRAMES.md`.

**Limits.** The rule was written from one story, the US strikes on Cuba, so other strikes are covered by made-up tests only. Loosely related stories can still join the main group. Stored groups stay as they are.

## 2026-12-30 — sexual offences and "border security" (`risk-v4`)

**Why.** Labelled headlines from three parts of one week showed that a story about Jeffrey Epstein's network scored 0 for risk, so it could have been offered for a meme. "Border security" also gave plain news from India a right lean.

- Sexual offences, and names best known for them, now score at least 64. The story is still shown, but stays out of meme picks.
- "Border security" no longer counts towards lean.

**Evidence.** On 2,107 stored stories, five changed in a way that matters: three left meme picks, all mentioning such cases, and two lost a false right lean. See `docs/ops/CALIBRATION_REPORT.md`.

**Limits.** The rules were changed after seeing the headlines. The list of names is short and must be kept up to date. Each update corrects risk on stored stories from the last 72 hours; older ones keep their score.

## 2026-12-30 — quoted speech and satire in lean (`lean-axes-v2`, `satire-v2`)

**Why.** The framing and trust axes counted words inside quotation marks as the outlet's own. The satire check called real news satire: "Japan executes man who stabbed 19 people" was "possibly satirical" because of "man who".

- Framing and trust skip quotes and claims by a named speaker, as the main lean score already did. Topic still reads everything.
- Satire has no lean and is left out of a group's spread.
- A story is satire only if the site is a known satire site or the story is labelled satire.
- Wrong labels already stored are ignored.

**Evidence.** Of 2,107 live stories, the old check flagged 13 as satire or possibly satire, all wrongly; the new one flags none. 19 of 111 framing scores rested only on quoted words and are now 0. Average framing error on 24 calibration items fell from 46.0 to 8.5.

**Limits.** Half the calibration items were written for this change. No live source is a satire site, so satire handling is tested only on made-up stories. Stored stories keep their old framing scores until they change. The rubric version is not raised, because the main lean score is the same for everything except satire.

## 2026-12-30 — a topic for nearly every story (`topics-v3`, `taxonomy-v2`, `outlet-sections-v1`)

**Why.** Half of live stories had no topic, so topic filters missed them. Most were crime, accidents, weather and sport.

- Two new topics: crime and courts, and emergencies and weather. Both fade at the same speed as politics (12-hour half-life); as "general" they faded over 18 hours. In deciding which claims are worth checking they weigh the same as world news.
- Words now count by how much they settle: "murder" or "Premier League" counts double, "match" or "party" once. One loose word no longer adds a second topic.
- The section an outlet filed a story under leads for nine outlets, not only the Guardian. "World" and "US news" say where, so they no longer outrank a clear headline.

**Evidence.** On 150 live stories labelled before the rules were run on them, the main topic was right for 82% (was 51%), and 5% had no topic (was 40%). Of all topics given, 73% were right (was 72%). The rules were tuned on 300 other stories, where they score 90%. The change about "World" sections came after that test, so 82% is the fair figure.

**Limits.** One labeller, Claude, who also wrote the rules. Both sets are from the same week, so names in the news then help. The old version could not name the two new topics. Weakest: business and health. Words are English, with a few Welsh ones.

## 2026-12-30 — topics for Guardian stories (`topics-v2`, `guardian-sections-v1`)

**Why.** "UK news" counted as world news. "Get our free app" in a summary made a car fire a technology story.

- The section the Guardian filed a story under is its main topic. Sections that say where or how, such as UK news, society and opinion, decide nothing.
- "UK news" no longer means world, and tags like "US news" no longer add "general".
- Adverts in summaries are ignored when choosing topics. The summary people read is unchanged.

**Evidence.** Of 97 live stories from three Guardian feeds, 65 are in a section that names a topic. All 65 now lead with it.

**Limits.** Stored stories keep their old topics until the Guardian changes them. UK news, society and education still depend on matching words.

## 2026-12-30 — tricks to win ranking (`gaming-detection-v2`, `disguised-text-v1`)

**Why.** Putting "Cat dog goose duck penguin" in front of a dull headline raised its meme score from 42 to 100. Invisible or lookalike letters in "killed" and "shooting" dropped the risk score from 84 to 0, so the story passed the safety check.

- Headlines that look written to win ranking count for half and are not offered as picks.
- One outlet reusing a sentence with different names keeps its best two at full strength.
- Disguised words are read as a person would read them before scoring.

**Evidence.** 17 tricks in the tests now gain nothing. Of 2,107 real stories, none reaches the limit for stuffing. The reused-sentence rule lowers 6 of them: football previews, injury updates and daily gold prices. Undoing disguises changes one real story, which had a hidden hyphen in a name.

**Limits.** The tricks were written by the same author as the rules. English word lists only. Up to three meme words inside a normal sentence still help.

## 2026-12-30 — names linked to records (`entity-links-v1`, `name-pages-v2`)

**Why.** Name pages split one subject over several pages ("UK" and "Britain") and could put a shared name on the wrong one.

- 299 people, places and organisations have a record. IDs and descriptions come from Wikidata (CC0).
- Grouping, scores and the order of stories do not use these links.

**Evidence.** On 62 labelled headlines with same-name traps: 59 of 60 names linked, none wrongly, and all 30 names without a record left unlinked. The bar in the tests is 95% of links right and 90% of names found. On 2,107 real stories, 190 of the 279 names with a page are linked. In a random 80 of those links read by eye, one looked doubtful: "Madrid" given to Atlético. That rule was removed.

**Limits.** The labelled headlines were written by the same author as the rules, so expect a lower score on new ones. Two people with exactly the same full name are not told apart unless the list says so.

## 2026-12-30 — look-alike stories stay apart (`same-event-v3`, `event-constraints-v1`)

**Why.** All eight test pairs of look-alike stories, such as two storms with the same warning, were joined into one group.

- Two stories cannot join when they name different storms. Nor can they when their headlines share 80% of their wording and differ in a name, an age or a date.
- A blocked join is recorded on both groups and is not suggested to reviewers. Groups a person made are left alone.

**Evidence.** Scores on the labelled headlines are unchanged: precision 0.976 and recall 0.759 on the check set. No pair labelled as one event is blocked. Among 2,107 real stories the rules cover 20 similar pairs, all of them different events when read by eye. Only one of those pairs would have joined: two days of a horoscope.

**Tried and dropped.** Making stories with two rare names in common easier to join. The labelled scores did not move, and about half of the 25 or so extra joins on real stories were wrong. Rare words, names included, already count for more.

**Limits.** Names are capitalised words, so nicknames ("the Gunners") can keep two reports of one match apart when the rest of the wording is the same. English only.

## 2026-12-30 — ranking contract (`ranking-contract-v1`)

- Weights and order are unchanged.
- A story group with a missing or impossible score is no longer ranked. Before, a missing risk score counted as no risk. None of the 2,394 stored groups is affected today.
- A weight with an unknown name is refused. Before, it was ignored.

## 2026-12-30 — headline contrasts, no repeats (`headline-contrast-v2`)

- One event can sit in several groups, so the live list showed one headline up to three times. Each headline now appears once, in its strongest pair.
- Shared words are shown as written. Which headlines count as a pair has not changed.

## 2026-12-30 — headline contrasts and evidence (`headline-contrast-v1`, `group-evidence-v1`)

**Why.** Two headlines that tell one event very differently were hidden inside groups, and the reasons for grouping and scoring were not shown.

- A pair needs a tone gap of 30 points or more (out of 200), three shared words, and 40% of the shorter headline's words in common. Opinion pieces are left out.
- A subject is serious at risk 60 or more, or when it mentions death, injury or abuse, or carries a health or election flag. Those get no meme format.
- Story ranking is unchanged.

**Evidence.** Read by eye on 124 live groups: 85 loose pairs fell to about ten, most of them one event told differently. Not scored against labels.

**Limits.** Tone is counted from words, so sarcasm, quotes and sport can mislead it. English only.

## 2026-12-30 — related stories, second pass (`historical-links-v3`)

**Why.** The first live check showed the same headline listed twice, a news story labelled "Sequel", and "Perth US" given as a shared name.

- A story with the same headline as this one, or as one already listed, is left out.
- "Sequel" needs a sequel word in a headline, not just in a summary.
- When two stories write a shared name differently, the shorter form is shown.

## 2026-12-30 — headline changes, omissions and related stories (`story-versions-v1`, `omissions-v1`, `historical-links-v2`)

**Why.** Related stories were linked by ordinary words such as "Get", at up to 95% confidence. Headline changes and omissions are new.

- Two stories are now linked only by a shared name or topic. Names in more than 3% of stories count for less.
- A headline change is material or minor. A name some outlets leave out is clear or less certain. See `docs/ops/TIMELINE_UPDATES.md` for the rules.
- Story ranking is unchanged.

**Evidence.** The edit rule was right on 26 of 30 labelled pairs it was not tuned on (87%). Related stories were read by eye for 14 live stories, not scored.

**Limits.** The labelled pairs are invented and one labeller (Claude) labelled them. English only.

## 2026-12-30 — search matching (`search-v2`)

**Why.** Search matched letters anywhere, so "rat" found "strategy" and "uk" found "ukulele". A typing mistake such as "trmp" found nothing.

- Words of three letters or more match a whole word or the start of one. Two-letter words must match exactly.
- A whole word counts more than the start of a longer word. Headlines count most, then topics, summaries and outlet names.
- When nothing matches, words with one mistake are corrected to the most common headline word, and the reply says so in `correctedQuery`.
- The text filter on feeds and picks uses the same matching, but does not correct mistakes. Ranking weights are unchanged.

**Evidence.** On 2,107 stored stories, "trmp" finds 78 story groups (0 before) and a search takes about 40 ms, or up to 150 ms when a word is corrected. `packages/core/test/search-match.test.ts` checks 12 searches against expected results.

**Limits.** Plurals are handled for English only. Two mistakes in one word are not corrected. Languages written without spaces only match from the start of a phrase.

## 2026-12-30 — harm that was missed (`risk-v3`, `violence-v2`)

**Why.** The new calibration headlines showed that "Three children die in house fire" scored 0 for risk. It could have been offered for a meme.

- Now caught: "die", "X's body", "mourns", people hurt, shot or in hospital, racist abuse and animal attacks.
- Harm to children is its own level, at 70. A child who is hurt or attacked counts too.
- Stories about child abuse images are hidden, like other child sexual abuse stories already were.
- Ranking weights are unchanged. A higher risk score lowers a story's order in most presets.

**Evidence.** On 2,107 stored stories, 32 scores changed and 12 crossed the line of 60 that keeps a story out of meme picks. One of the 12 did not need to: a study of ants and a fungus. One story is newly hidden. All 9 calibration headlines that both raters marked "never joke" now score 60 or more, up from 7. All 68 marked "fine to joke about" stay under 60.

**Limits.** English only. The rules were changed after seeing the calibration headlines. Each update corrects stored stories from the last 72 hours. Older ones keep their old score.

## 2026-12-30 — headline sentiment (`sentiment-divergence-v2`)

**Why.** The old list had few words, so it missed most tone in real headlines. It scored about the same as VADER.

- A larger list of rated words, and a rule that guides, previews and questions count for half unless the news in them is very bad.
- Fewer stories are flagged for a headline that differs in tone from its excerpt: 286 of 2,107 stored stories, down from 618.
- Ranking weights, scores and order are unchanged. On those stories, only the sentiment fields changed.

**Evidence.** Macro-F1 on 150 held-out headlines is 0.605, against 0.487 for VADER and 0.493 for the old list. See `docs/ops/SENTIMENT_BENCHMARK.md`.

**Limits.** One labeller, UK outlets, English only. Good news is still found poorly (0.38). Stored stories keep their old sentiment until they are fetched again.

## 2026-12-30 — which stories count as one event (`same-event-v2`)

**Why.** Each update grouped only the stories it had just fetched, so a later report of an event never joined the earlier ones. The feed repeated events and two agents could make a meme from the same one.

- New stories are compared with every story from the last 72 hours. Rare shared words count for more than common ones. A story must fit the whole group, not only one member.
- Stored groups are not regrouped, so an admin's merge or split stays.
- A claim covers every report of the event. `pick_for_meme` skips events that are claimed or were made into a meme in the last 72 hours.
- Ranking weights are unchanged. Bigger groups do change diversity, corroboration and bias spread, so order can change.

**Evidence.** On 207 labelled headlines, 97.6% of grouped pairs were the same event and 75.9% of same-event pairs were grouped. The live groups had found about 35% on the same headlines, under slightly looser scoring. A second set, mostly about the US strikes on Cuba, scored lower: 72.7% and 16.8%. See `docs/ops/SAME_EVENT_REPORT.md`.

**Limits.** One labeller, two days, mostly English. On a very big story, neighbouring events are sometimes joined, such as the strikes and the UK's response.

## 2026-12-29 — misinformation risk in meme picks (`misinfo-risk-v1`)

**Why.** A story could be offered for a meme even when a registered fact-checker had rated its claim false.

- `pick_for_meme` skips stories with `high` misinformation risk unless `allowRisky` is set. `elevated` ones carry a warning.
- Ranking weights and order are unchanged. The score reads no bias, lean or framing input.

**Evidence.** On 2,167 live stories the score's correlation with bias was 0.15, and none were `high`, so no pick would have changed that day. Details and limits: `docs/ops/MISINFORMATION_RISK.md`.

## 2026-12-29 — quoted words no longer count towards bias (`claims-v1`)

**Why.** A politician's loaded words inside a quote, or after "minister says", were scored as the outlet's own framing.

- Framing cues inside quotes or a named speaker's claim now carry no weight. They are still listed, as `attributed_cue` signals.
- Weights, cue lists, outlet priors and lean axes are unchanged. Bias is still not a ranking weight.
- Stored bias scores change when a story is next ingested or rescored, not at read time.

**Evidence.** `npm run eval:harness` passes and `packages/core/test/claims.test.ts` covers quoted, attributed and unattributed wording.

**Limits.** Choosing whom to quote is also a form of framing, and this rule does not measure it.

## 2026-12-29 — meme pick quality (`presets-v2`, `risk-v2`, `violence-v1`, `memeability-v2`)

**Why.** On live data most presets returned the same headline, memeability never rose above 40, and stories about strikes and killings scored the same risk as mild topics, so they could be offered as meme material.

- **Presets (`presets-v2`):** each preset except `balanced` gives its own signal the largest weight. `safe-viral` and `wholesome` demote from risk 30. A headline ranks once, in the cluster it belongs to. The `presets-v1` profile stays selectable.
- **Violence risk (`risk-v2`):** the flat 35-point word list became graded tiers: mass violence 80, killing 72, armed conflict 68, death 64, injury or crime 45, conflict context 20. It recognises inflections and ignores figurative uses such as "price war" and "strike action". Violence alone is capped at 84, under the 85 block, so war news stays visible to readers. It is above the 60 line, so picks skip it unless `allowRisky` is set.
- **News presets:** `balanced`, `breaking`, `deep-dive` and `uk-audience` do not demote a story for violence alone. The risk shown is unchanged.
- **Serious illness:** new 30-point category.
- **Memeability (`memeability-v2`):** the strongest single hook is blended with the weighted mean and stretched over 0–100. More absurdity cues were added, and cues found only in the excerpt count 60%. Review-risk stories are capped at 25. Unknown framing contrast now counts as zero instead of 75.
- **Virality:** extra outlets give diminishing returns, so large stories no longer all tie at 100.
- **Refresh at read time:** freshness, risk, memeability and virality are recalculated when ranking, picking or briefing. Stored values never decayed. A refresh can lower a stored risk only when the violence categories caused it, and never below a stored block of 85.
- **Unchanged:** bias scoring stays on `scores-v1` and is still not a ranking weight.

**Evidence.** `fixtures/evals/memeability-calibration.json` anchors high, mid, low and blocked headlines (highs ≥60, lows ≤30, blocked ≤25, pairwise order ≥0.9). `packages/core/test/meme-quality.test.ts` checks violence, figurative language and preset divergence. The changes were also compared against 634 live headlines on 2026-12-29.

**Limits.** English only. The lexicon is hand-written, so unusual wording for a violent event can be missed, and one-word animal cues can still over-score a serious story.

## 2026-12-28 — v1 initial (`scores-v1`, `lean-v1`, `presets-v1`, `scores-rubric-v1`)

- Deterministic v1 rubrics shipped: bias (signed −100..+100, outlet prior ≤0.25 weight + framing cues), sensationalism, virality, memeability, freshness (topic half-lives), risk, diversity, absurdity/fandom/positivity.
- Presets: balanced, breaking, meme-hunt, lore-drop, shitpost, wholesome, safe-viral, deep-dive. Risk thresholds: demote ≥50–60 depending on preset, block ≥85; safe presets keep risk weight floor ≥0.10.
- Bias is **not** a ranking weight in any preset (no direct exposure boost/suppression by lean). Ranking is non-personalised.
- Added prompt-injection risk rule (weight 35) after red-team eval.
- Added public "Why this order?" explanations with contributions, weights, risk adjustment, version, timestamp.
- Evals added: golden clusters (pairwise F1), bias anchors accuracy + Cohen's kappa inter-rater, meme safety set, prompt-injection red team, attribution/neutral voice checks, snapshot regression.
- Limitations published: English-only, headlines are short, sarcasm not reliably detected, outlet priors coarse; scores are estimates not verdicts.
