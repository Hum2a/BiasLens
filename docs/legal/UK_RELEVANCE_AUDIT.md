# UK relevance slang detection & London-bias audit (PRJ-5793, PRJ-5797, PRJ-5795)

- **Version:** `uk-relevance-v1` (`packages/core/src/ukRelevance.ts`; evidence on every story's `ukRelevance`; exposed in feed/full dossier/full brief).
- **Anchors and weights:** devolved nations (`scotland`, `wales`, `northern_ireland`) weight 8; `uk_wide` weight 8; London weight 6; England-only weight 5; institutions 6; `slang_culture` and `uk_slang_humour` weight 4; calendar hooks 4. London/England weights never exceed devolved weights, so a London/England-only headline cannot outrank an equivalent devolved-nation or UK-wide story.

## UK slang, humour & shared reference points (`detectUkSlang`, PRJ-5793)

`UK_SLANG_LEXICON` groups phrases into three categories with exact term-boundary spans (`field: headline|excerpt`, `start`, `end`) and categories:

| Category | Examples | Detection |
| --- | --- | --- |
| `slang` | cheeky, knackered, brolly, telly, quid, bloke, graft, nicked, mardy, scran, brew, footy, fiver, tenner, banter, taking the mick, mickey taking, faff, kerfuffle, dodgy, sorted, sarnie, brekkie, on the lash, having a laugh, cheeky monkey | exact term boundary match in headline/excerpt, spans returned by `detectUkSlang(title, excerpt)` |
| `humour` | you what, oi mate, having a giraffe, pulling my leg, stonking, dry british humour, british sarcasm, carry on, deadpan british | same |
| `shared_reference` | partygate, barnard castle, eat out to help out, bake off, great british bake off, eurovision, glastonbury, coronation street, doctor who, mr bean, blackadder, fawlty towers, only fools and horses, i'm a celebrity | same |

Matched terms also add `uk_slang_humour` evidence (group `uk_slang_humour`, axis `culture`, weight 4) to `computeUkRelevance`, alongside existing `slang_culture` and `calendar_hooks` groups. Overlapping longer phrases suppress shorter nested spans.

## London / England bias audit (`auditUkRelevanceSkew`, PRJ-5797)

`auditUkRelevanceSkew(items, { tolerance = 0.4 })` computes over all items:

- `evidenced`, `londonEnglandOnly`, `devolvedPresent`, `ukWidePresent`, `londonOnlyShare`
- `avgLondonOnly` vs `avgDevolvedOnly` (London/England-only stories must not on average score higher than devolved-only stories)
- `symmetryOk`: London weight 6 ≤ devolved weight 8 and England weight 5 ≤ devolved weight 8
- **`londonBias { tolerance, londonOnlyShare, avgLondonOnly, avgDevolvedOnly, symmetryOk, withinTolerance }`** — `withinTolerance` requires `londonOnlyShare ≤ tolerance`, `symmetryOk`, and `avgLondonOnly ≤ avgDevolvedOnly` (agreed tolerance 0.40 London/England-only share on a balanced corpus)
- **`byNation { scotland, wales, northernIreland, london, englandOnly, ukWide }`**
- **`slang { itemsWithSlang, matches, share }`**

## Calibration fixture & verification

`fixtures/evals/uk-relevance-eval.json` (12 hand-labelled cases: Scotland, Wales, Northern Ireland, UK-wide, London-only, England-only, slang, humour/shared references, and two non-UK global headlines) is exercised by `apps/api/test/breach-load-usage-uk-audit.test.ts`:

- Every UK case carries evidence whose coverage includes the expected axis; non-UK cases return no UK evidence (`band: none`).
- Slang/humour/reference cases are flagged by `detectUkSlang` with the expected category and span-verified terms; non-slang cases are not.
- A balanced corpus (devolved + UK-wide + some London-only) passes `auditUkRelevanceSkew` (`withinTolerance: true`, `londonBias` fields, per-nation counts, slang share); a London-skewed corpus fails (`londonOnlyShare > 0.40`, `withinTolerance: false`) and the audit reports the skew explicitly.
