# ADR 0010: Using an embedding model to group stories (PRJ-5628)

- **Status:** Approved by Humza on 2026-12-31, with the daily limit. Not built or switched on yet: see "Outlets" below
- **Date:** 2026-12-30
- **Evidence:** `docs/ops/EMBEDDING_BENCHMARK.md`

## Context

Word matching misses reports of one event that use different words. On the harder labelled set it finds 17% of the pairs it should. Agents can then make memes from the same event twice.

## Proposal

Use Qwen3 Embedding 0.6B on Workers AI together with word matching. Until this is approved, word matching stays as it is.

| Question | Answer |
| --- | --- |
| Cost | $0 expected: about 50 of the 10,000 free neurons a day |
| What stops it costing money? | A daily limit of 1,000 neurons in our own code. Other projects on the account share the free allowance, so theirs plus ours must stay under 10,000 |
| What if it is offline? | That update groups by words, as today, and the missing vectors are made in the next one |
| What leaves our systems? | Each headline and its excerpt (280 characters at most) goes to Cloudflare, which already hosts the site and database |

## Outlets

Only text from outlets whose terms clearly allow this kind of processing may be sent to the model. All others are grouped by words only.

- **Allowed:** GOV.UK, the ONS, the European Commission, ECDC, the White House, BLS, NASA, CDC, FDA, the Federal Reserve, the SEC, Global Voices and EFF. Their text is openly licensed, in the public domain or free to copy.
- **Not until confirmed:** every other outlet.
- On 31 December 2026 none of the 2,438 stored stories came from an allowed outlet, so the model would change nothing today. It becomes worth building once at least two news outlets that often cover the same events are allowed.
- This rule also covers tests: headlines from other outlets are not sent to any AI model.
