# Fetcher security review: SSRF, DNS rebinding and private-IP redirects (PRJ-5613)

- **Scope:** `SafeFetcher` (`packages/ingestion/src/http.ts`), feed adapters, robots fetcher and ingestion wiring (`apps/api/src/ingest.ts`, `apps/api/src/index.ts`). HTML article pages are **never** fetched; only registry feed/API/robots URLs.
- **Status:** reviewed and hardened in PR for PRJ-5613; controls are covered by `packages/ingestion/test/fetcher-security-url.test.ts` and existing SSRF tests in `packages/ingestion/test/ingestion.test.ts`.
- **Threat model:** an attacker who can influence a registry feed URL, a redirect target or DNS for a feed host tries to make the Worker/server fetch loopback, RFC1918/CGNAT/link-local, cloud metadata (`169.254.169.254`, `metadata.google.internal`), IPv4-mapped IPv6, or an internal hostname (`localhost`, `.local`, `.internal`) — directly, via redirect, or via DNS rebinding.

## Controls verified

| Risk | Control | Where / test |
| --- | --- | --- |
| Non-HTTP protocols, credentials, odd ports | `checkSafeUrl` allows only `http`/`https`, rejects embedded `user:pass@`, allows only ports 80/443, rejects malformed/empty hosts | `http.ts`; existing `blocks unsafe URLs and private IPs` test |
| Literal private/reserved IPs | `isPrivateIp` blocks loopback, RFC1918, CGNAT 100.64/10, 169.254/16, multicast/reserved, IPv6 loopback/ULA/link-local/multicast/documentation and IPv4-mapped IPv6 (`::ffff:a.b.c.d` and hex form) | `http.ts` |
| Internal hostnames / metadata hosts | explicit blocklist for `localhost`, `.localhost`, `.local`, `.internal`, `metadata.google.internal`, `metadata`, `instance-data` | `http.ts` |
| DNS resolving to private IP | optional `HostResolver` (`resolveHost`) checks every resolved A/AAAA address with `checkResolvedHostIps` before each fetch; empty/invalid/private answer or resolver failure fails closed with `FetchError("BLOCKED_URL")` and makes no network request | `SafeFetcher.assertHostAllowed`; tests |
| DNS rebinding between attempts | DNS is re-resolved on each retry attempt and before every redirect hop, and checks take place immediately before the `fetchImpl` call; first public answer followed by a private answer blocks before the second request | tests |
| Private-IP redirect | manual redirect following (`redirect: "manual"`); each `Location` is resolved against the current URL, re-checked by `checkSafeUrl`, then DNS-validated at the next loop iteration before fetching; max 3 hops; protocol-relative/absolute targets handled | `http.ts`; redirect test |
| Redirect to metadata / loopback | blocked with `BLOCKED_URL`, chain stops before second fetch | tests |
| DNS resolver timeout | `resolveTimeoutMs` (default 4000 ms) races resolver calls and fails closed as `BLOCKED_URL` | `SafeFetcher.assertHostAllowed`; test |
| Secrets leaking into logs/DB | `redactUrlSecrets` redacts `api_key`, `api-key`, `key`, `token`, `access_token`, `secret`, `client_secret`, `password` query values before storing/returning final URLs/redirect chains (e.g. Guardian `api-key`) | `feedUrl.ts`; tests |
| Timeout / size / content-type / retry | AbortController timeout (10 s default), 2 MB cap + decompressed cap, feed content-type allowlist, retry on 429/5xx honouring `Retry-After`, per-host interval and circuit breaker | `http.ts`; existing tests |
| Robots | `RobotsManager` fetches `/robots.txt` via the same `SafeFetcher`, fails closed on errors, caches 24 h | `robots.ts`; existing tests |

## Production DNS resolver

Workers do not expose `node:dns`, so the default resolver in `apps/api/src/index.ts` is `createDohHostResolver()`: DNS-over-HTTPS JSON queries to `https://cloudflare-dns.com/dns-query` for `A` and `AAAA`, short 30 s cache to limit subrequests, 4 s timeout, no paid API. It is passed to `createApp` (webhooks) and scheduled/manual ingestion. Local tests inject fake `resolveHost` / `fetchImpl` and make no network calls.

**Residual risk / notes:**
- Resolution validation is not IP pinning: `fetch` resolves the hostname again at connect time, so a TOCTOU rebind window remains inherent to platform `fetch`. We mitigate with per-attempt/per-hop rechecks, short DoH cache and fail-closed behaviour; if threat model requires strict pinning, egress through a proxy/allowlist at the hosting layer (operator decision).
- DoH adds up to two subrequests per cache miss; shared across webhooks/ingestion per isolate. Free-tier impact is small (30 s cache), monitor Workers request headroom via `/api/v1/admin/usage/headroom`.
- Literal-IP hosts bypass DNS checks (already validated by `checkSafeUrl`/`isPrivateIp`).
- Registry changes still require human/ops review; SSRF controls reduce impact but do not replace source-vetting (`docs/legal/SOURCE_AUDIT.md`).

## Verification

- `packages/ingestion/test/fetcher-security-url.test.ts`: `checkResolvedHostIps`/`isIpLiteral`, private DNS block, rebinding public→private, redirect to private DNS, resolver failure/empty/timeout fail-closed, DoH A/AAAA parsing/cache/errors, redirect chain/URL metadata.
- `packages/ingestion/test/ingestion.test.ts`: existing literal private-IP/redirect/429/5xx/content-type/size/timeout tests.
- Full repo gates: typecheck, tests, coverage, build, bundle, licences, SBOM, vulns, quarantine, changelog, demo pipeline, secret scan.
