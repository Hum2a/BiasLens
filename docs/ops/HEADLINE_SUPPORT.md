# Headlines that say more than their summary

PRJ-5675. Code: `packages/core/src/headlineSupport.ts` (`headline-support-v1`). Test set: `fixtures/evals/headline-support.json`.

BiasLens holds a headline and a short summary, never the article. So this compares those two, and says "the full article may back it".

| Kind | Headline | Summary |
|---|---|---|
| Certainty | Council scraps free parking | The council could scrap free parking |
| Figure | Storm kills 40 | At least 14 people were killed |
| Scope | All schools to close | Some schools will close |
| Cause | Coffee prevents dementia | The study did not show that coffee was the cause |
| Denial | Minister resigns | The minister has refused to resign |

## Results

| Set | Pairs | Flags that were right | Mismatches found | Marked word right |
|---|---|---|---|---|
| Tuning | 35 | 100% | 90% | 100% |
| Unseen, scored once | 35 | 100% | 90% | 100% |

Both sets were written and labelled before any rule.

**On real stories:** the first version flagged 15 of 1,927 stories with a summary, and nearly all were wrong. The rules were tightened, and they now flag none. In 103 of those stories read by hand, no clear mismatch was found. So real cases are rare in our sources, and **the share found on real headlines is not known**.

**The bar in CI:** at least 90% of flags right, and at least 80% of mismatches found.

## Limits

- The pairs are invented and tidy. One person (Claude) wrote and labelled them.
- It says nothing when the summary uses a different verb ("considering a move" against "signs").
- A headline that already carries doubt, a quote or a question is not checked for certainty.
- "Nothing found" does not mean the headline is right.
- Worked out when asked for, about 0.2 ms a story. Nothing is stored.
