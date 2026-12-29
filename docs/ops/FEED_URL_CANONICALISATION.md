# Feed URL canonicalisation and redirect tracking (PRJ-5505)

- **Helpers:** `packages/ingestion/src/feedUrl.ts` — `canonicaliseFeedUrl`, `redactUrlSecrets`, `summariseFeedUrlRedirect`, `auditRegistryFeedUrls`.
- **Runtime tracking:** `SafeFetcher.fetchText` returns `requestedUrl`, `finalUrl`, `redirectChain[]`; `fetchFeed` maps them to `FeedFetchResult` (`requestedUrl`, `finalUrl`, `canonicalFinalUrl`, `redirectChain`, `redirectCount`, `urlChanged`, `urlUpdateRecommended`, `urlCanonicalChanged`); feed state persists `finalUrl`/`redirectCount` (migration `0028_feed_url_redirect_tracking`); `/api/v1/sources/health` exposes `finalUrl`, `redirectCount`, `urlChanged`.

## Canonicalisation rules

`canonicaliseFeedUrl(raw)` normalises only safe, semantically equivalent differences:
- lowercases scheme/host and strips default port (WHATWG `URL` semantics);
- removes `#fragment`;
- removes tracking params (`utm_*`, `fbclid`, `gclid`, `dclid`, `msclkid`, `mc_cid`, `mc_eid`, `igshid`, `yclid`);
- sorts remaining query parameters by key then value;
- **does not** alter path or trailing slash (servers may treat `/feed` and `/feed/` differently);
- credentials are preserved so `checkSafeUrl` still blocks them (reason `credentials_present`);
- invalid URL returns trimmed raw with reason `invalid_url` (validation blocks before fetch).

`redactUrlSecrets(url)` replaces values of secret-looking query params (`api-key`, `api_key`, `key`, `token`, `access_token`, `refresh_token`, `secret`, `client_secret`, `password`, `passwd`, `auth`) with `REDACTED` before URLs are stored or returned (e.g. Guardian API key).

## Redirect tracking and registry updates

- `SafeFetcher` follows redirects manually (already re-validating SSRF/DNS each hop) and records `{ from, to, status }` hops plus final URL. `redirectChain` is returned for both `ok` and `not_modified` responses.
- `fetchFeed` derives `canonicalFinalUrl` and a redirect summary. For raw feed kinds (`rss`/`atom`/`json`/`sitemap`) a differing requested/final URL is tracked; for derived API URLs (`guardian`, `gdelt`) only real redirect hops are tracked and the helper never recommends replacing the registry URL with an API URL containing query params/keys.
- `urlUpdateRecommended` is true only when the feed redirected and every hop is permanent (`301`/`308`) and the canonical URL changed. Temporary redirects are recorded but do not recommend a registry rewrite.
- Persistence: `feeds.final_url`, `feeds.redirect_count` (migration `0028_feed_url_redirect_tracking.sql`) written on successful polls by `D1Store`/`MemoryStore`; source health shows the current final URL, count and `urlChanged`.
- Audit: `npm run feeds:audit` (`scripts/feeds-audit.ts`) checks the registry offline and writes `docs/ops/FEED_URL_AUDIT_REPORT.md` (currently 1 non-canonical disabled feed: `google-news-rss` query order; 0 enabled non-canonical). Review redirected feeds in source health and update the registry only after a recorded-fixture/contract test + ToS/robots check.

## Known gaps

- No automatic registry rewrite: redirect recommendations are advisory pending source/legal review.
- Redirect chain history beyond latest final URL/count is not stored in D1 (available per poll in `FeedFetchResult` and dead-letter/attempt diagnostics); add a dedicated history table only if ops needs it.
- Query canonicalisation re-serialises parameters (`:` becomes `%3A`), equivalent at HTTP level; fixture/contract tests should use canonical form when comparing strings.
- **Tests:** `packages/ingestion/test/fetcher-security-url.test.ts` covers canonicalisation, secret redaction, redirect summary, audit, SafeFetcher redirect chain and `fetchFeed` result metadata; `apps/api/test/fetcher-security-feed-url.test.ts` covers source-health exposure, report script/docs and changelog/migration references.
