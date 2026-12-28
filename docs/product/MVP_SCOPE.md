# MVP scope cut line (v1)

- **Ticket:** PRJ-5402 (also supports 5403, 5418, 5420)
- **Rule:** If a feature is not needed for an agent to go from "need a meme" to a claimed story + brief using fresh permitted headlines, it is fast-follow.

## In v1 (MVP)

| Area | In | Tickets |
| --- | --- | --- |
| Sources | Registry schema + seeds; RSS 2.0/Atom; GDELT DOC; Guardian Content API (+ keyless Guardian RSS); BBC RSS. Paywalled/wire sources metadata-only or disabled. | 5486, 5488, 5492–5496, 5506, 5511–5516, 5519, 5527 |
| Ingestion safety | robots enforcement, per-host rate limits, retries/circuit breaker, timeouts/size caps, XXE/SSRF/sanitisation | 5492, 5508, 5510, 5512, 5514, 5515, 6110 |
| Dedupe/cluster | canonical URL, exact hash, SimHash near-duplicate, incremental clustering, representative headline, expiry | 5446, 5616–5621, 5630, 5634, 5635 |
| Scores/rank | deterministic v1 rubrics, versioned score object, presets (balanced, breaking, meme-hunt, lore-drop, shitpost, wholesome, safe-viral), explanations | 5435–5439, 5726–5727, 5804–5808, 6081, 6190 |
| Agent API | MCP JSON-RPC + REST parity, search/get/rank/pick/brief/claim/release/feedback, auth keys, idempotency, pagination, error taxonomy, OpenAPI | 5414, 5836–5860, 5865–5870 |
| Meme handoff | brief + handoff schema v1, rights flags, provenance, caption constraints/no-names guardrail, source credit | 5456, 5878–5884, 5889, 5891, 5892, 5896 |
| Reader UI | live river, cluster compare, spectrum, presets/filters, why-this-order, memeability card/send, stale/empty states, accessible palette | 5403, 5936–5948, 5958–5960, 5967–5968, 5972, 6028–6029, 6033 |
| Legal/evals | licensing posture, copyright, ToS, privacy data map, methodology, golden corpus, dedupe eval, ranking fairness slices, meme safety, prompt injection, attribution, neutrality | 5404–5406, 6146–6156, 6160–6165, 6170, 6180, 6188, 6190, 6194 |

## Fast-follow (explicitly out of MVP)

- Human accounts/saved queues; email alerts; public collections; social features.
- Paid AI summaries/embeddings/vector search (requires spend estimate + approval).
- More than the initial source set (international/regional/vertical/primary feeds), paid wire licences.
- Webhooks/subscriptions, CLI/SDK packaging, Projects CNT integration, performance feedback ingestion, ranking auto-tuning.
- Full admin UI / RBAC / MFA; billing/monetisation.
- Multi-language translation/clustering.
- Automated posting to Instagram (independent agents do this from MCP).

## Demo definition of done

A scripted demo (`npm run demo:pipeline`) ingests fixture feeds (and optional live smoke), clusters the same story across outlets, scores and ranks it, and prints:
1. `pick_for_meme` compact response with story + brief + claim instructions,
2. claim ID and release/expiry behaviour,
3. REST parity responses,
4. caption validator pass/fail examples.

Reader UI shows the same ranked feed and cluster compare page from the demo dataset.
