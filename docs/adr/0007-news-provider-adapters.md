# ADR 0007: Third-party news API adapters and provider abstraction (PRJ-6073)

- **Status:** Accepted (recommended default; commercial option stays disabled until Humza approves budget/licence).
- **Date:** 2026-12-29
- **Version:** `news-provider-adapter-v1` (`packages/ingestion/src/newsProviders.ts`; `NEWS_PROVIDER_ADR`, `DEFAULT_NEWS_PROVIDER_POLICIES`, `validateProviderPolicy`, `enforceProviderRedistribution`, `createProviderAdapter`).

## Context

No news API provider, licence or budget is chosen, yet aggregators can fill coverage gaps. They impose cost, attribution, caching and redistribution constraints. Our constraints are $0 paid AI/API spend unless explicitly approved, metadata-only ingestion (headline, link, short excerpt), no full-text redistribution, no publisher images in memes without licensed/owned/CC0 rights, and source-registry rights enforcement.

## Options compared

| Option | Examples | Licence / attribution | Cost | Pros | Cons | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| A. Direct sources | Publisher RSS/Atom/JSON feeds, Google News sitemaps, Guardian Open Platform, official APIs | Per-source registry licence/ToS/robots record; attribution required | $0 first; free tiers where API terms permit | Strongest attribution/provenance; no aggregator redistribution limits; registry already enforces rights | More adapters to maintain; gaps for outlets without feeds | **Selected** |
| B. Open datasets | GDELT DOC/GKG | Open dataset terms with attribution ("GDELT Project") | $0 | Broad discovery/coverage gap fill; batch-friendly | Noisy dedupe/entity resolution; metadata/attribution must be preserved | **Off since 2026-12-30** ([ADR 0019](0019-gdelt.md)) |
| C. Commercial news APIs | NewsAPI.org, Currents, Mediastack (evaluation only) | Contract-dependent; full-text/image redistribution usually restricted | Paid tiers/quota caps; requires approval under $0 spend policy | Coverage breadth; uniform schema | Cost/quota, attribution/caching/redistribution restrictions; cannot assume paid approval | **Rejected for v1; disabled by default** |

## Decision

Use **A + B first**. Any commercial provider (**C**) must remain disabled until there is a written licence, validated provider policy (attribution, cache, redistribution) and explicit paid approval. The provider abstraction records licence/cache/attribution constraints per provider and enforces them by configuration before data enters the pipeline.

### Provider policy fields

Each `NewsProviderPolicy` records: `option` (A/B/C), `enabled`, `licenceStatus`, `tosUrl`, `requiresPaidApproval`, `paidApprovalGranted`, `costPer1kRequestsUsd`, `monthlyBudgetUsd`, `cache { allowed, maxTtlMinutes, storeRaw }`, `attribution { required, text }`, `imageRights`, and `redistribution { allowHeadline, allowLink, allowExcerpt, maxExcerptChars, allowImages, allowFullText }`.

Defaults: `direct_feeds` (A, enabled, open_feed, 280-char excerpt cap, no images/full text), `gdelt_open` (B, enabled, metadata-only 160-char excerpt cap, no images/full text), `commercial_news_api` (C, disabled, unknown licence, requires paid approval, zero redistribution allowed).

### Validation blocks (config cannot exceed terms)

`validateProviderPolicy` rejects: full-text redistribution; excerpt cap out of 0..280; excerpt enabled with zero cap; headline without link; missing attribution when required; commercial provider enabled with unknown licence or without paid approval/budget; images unless rights are `licensed`/`owned`/`cc0`; cache TTL/raw storage when cache is disabled; unknown licence when enabled; metadata-only/licensed-wire excerpts over 160 chars.

`enforceProviderRedistribution` (and `createProviderAdapter().fetch`) applies the config to each item: drops items when links cannot be redistributed, truncates/drops excerpts per cap, strips images, blanks headlines if not allowed, and reports counts/drop reasons plus attribution text. Disabled providers return zero items. Invalid policy throws `ProviderPolicyError`.

## Consequences

- No paid provider is called in v1; the adapter contract is fixture-testable offline with $0 spend.
- Adding option C later is a policy/config change gated by Humza's budget approval and a written licence, not a code rewrite.
- Review trigger: revisit option C only when coverage gaps persist and a paid provider budget/licence is approved.

## Tests

`packages/ingestion/test/ingestion-adapters.test.ts` covers the ADR option comparison, default policies, validation errors, disabled-provider behaviour, excerpt truncation at 280/160, image stripping, link-redistribution drop, and fixture-provider execution through `createProviderAdapter`.
