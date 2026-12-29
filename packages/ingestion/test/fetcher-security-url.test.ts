import { describe, expect, it } from "vitest";
import {
  SafeFetcher,
  checkResolvedHostIps,
  isIpLiteral,
  createDohHostResolver,
  canonicaliseFeedUrl,
  redactUrlSecrets,
  summariseFeedUrlRedirect,
  auditRegistryFeedUrls,
  fetchFeed,
  FEED_URL_AUDIT_VERSION,
} from "../src/index";
import { SOURCE_REGISTRY_SEED } from "@biaslens/shared";

const mockResponse = (status: number, body: string | null, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers });

const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title><item><title>Test headline</title><link>https://example.com/a</link><guid>a1</guid></item></channel></rss>`;

describe("Fetcher SSRF/DNS-rebinding hardening (PRJ-5613)", () => {
  it("validates resolved A/AAAA answers and IP literals", () => {
    expect(isIpLiteral("93.184.216.34")).toBe(true);
    expect(isIpLiteral("::1")).toBe(true);
    expect(isIpLiteral("[2606:2800:220:1:248:1893:25c8:1946]")).toBe(true);
    expect(isIpLiteral("999.1.1.1")).toBe(false);
    expect(isIpLiteral("example.com")).toBe(false);
    expect(checkResolvedHostIps("public.example", ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"])).toBeNull();
    expect(checkResolvedHostIps("x.example", [])).toBe("dns_no_answer");
    expect(checkResolvedHostIps("x.example", ["not-an-ip"])).toBe("dns_invalid_ip:x.example");
    expect(checkResolvedHostIps("x.example", ["93.184.216.34", "10.0.0.5"])).toBe("dns_private_ip:10.0.0.5");
    expect(checkResolvedHostIps("x.example", ["127.0.0.1"])).toBe("dns_private_ip:127.0.0.1");
    expect(checkResolvedHostIps("x.example", ["::1"])).toBe("dns_private_ip:::1");
    expect(checkResolvedHostIps("x.example", ["fe80::1"])).toBe("dns_private_ip:fe80::1");
  });

  it("blocks hostnames resolving to private ranges, resolver failures, empty answers and timeouts before fetching", async () => {
    let fetches = 0;
    const okFetch = async () => {
      fetches++;
      return mockResponse(200, rss, { "content-type": "application/rss+xml" });
    };
    const privateFetcher = new SafeFetcher({ perHostMinIntervalMs: 0, retries: 0, fetchImpl: okFetch, resolveHost: async () => ["127.0.0.1"] });
    await expect(privateFetcher.fetchText("https://public.example/feed")).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(fetches).toBe(0);

    const failedResolver = new SafeFetcher({ perHostMinIntervalMs: 0, retries: 0, fetchImpl: okFetch, resolveHost: async () => { throw new Error("NXDOMAIN"); } });
    await expect(failedResolver.fetchText("https://public.example/feed")).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(fetches).toBe(0);

    const emptyResolver = new SafeFetcher({ perHostMinIntervalMs: 0, retries: 0, fetchImpl: okFetch, resolveHost: async () => [] });
    await expect(emptyResolver.fetchText("https://public.example/feed")).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(fetches).toBe(0);

    const slowResolver = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      resolveTimeoutMs: 25,
      fetchImpl: okFetch,
      resolveHost: () => new Promise<string[]>(() => {}),
    });
    await expect(slowResolver.fetchText("https://public.example/feed")).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(fetches).toBe(0);

    const publicFetcher = new SafeFetcher({ perHostMinIntervalMs: 0, retries: 0, fetchImpl: okFetch, resolveHost: async () => ["93.184.216.34"] });
    const res = await publicFetcher.fetchText("https://public.example/feed");
    expect(res.status).toBe(200);
    expect(fetches).toBe(1);
    // Literal public IP is allowed without calling the resolver; literal private IP is blocked earlier by checkSafeUrl.
    const literal = new SafeFetcher({ perHostMinIntervalMs: 0, retries: 0, fetchImpl: okFetch, resolveHost: async () => { throw new Error("should not be called"); } });
    expect((await literal.fetchText("https://93.184.216.34/feed")).status).toBe(200);
    await expect(literal.fetchText("https://127.0.0.1/feed")).rejects.toMatchObject({ code: "BLOCKED_URL" });
  });

  it("blocks DNS rebinding between retry attempts and redirect hops", async () => {
    // Rebinding on retry: first answer public, second answer loopback after a 500 retry.
    let answers = 0;
    let fetches = 0;
    const retryFetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 1,
      sleep: async () => {},
      resolveHost: async () => (++answers === 1 ? ["93.184.216.34"] : ["127.0.0.1"]),
      fetchImpl: async () => {
        fetches++;
        return mockResponse(500, "boom", { "content-type": "text/plain" });
      },
    });
    await expect(retryFetcher.fetchText("https://rebind.example/feed")).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(answers).toBe(2);
    expect(fetches).toBe(1);

    // Rebinding on redirect to a different host resolving private.
    const resolverCalls: string[] = [];
    const redirectFetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      resolveHost: async (host) => {
        resolverCalls.push(host);
        return host === "public.example" ? ["93.184.216.34"] : ["169.254.169.254"];
      },
      fetchImpl: async (url) => {
        fetches++;
        if (url === "https://public.example/feed") return mockResponse(302, null, { location: "https://internal.example/latest/meta-data" });
        return mockResponse(200, rss, { "content-type": "application/rss+xml" });
      },
    });
    const before = fetches;
    await expect(redirectFetcher.fetchText("https://public.example/feed")).rejects.toMatchObject({ code: "BLOCKED_URL" });
    expect(fetches).toBe(before + 1);
    expect(resolverCalls).toEqual(["public.example", "internal.example"]);
  });

  it("parses and caches DNS-over-HTTPS A/AAAA answers and fails on errors/empty answers", async () => {
    let now = 1_000;
    const calls: string[] = [];
    const dohFetch = async (url: string) => {
      calls.push(url);
      const u = new URL(url);
      expect(u.origin + u.pathname).toBe("https://cloudflare-dns.com/dns-query");
      expect(u.searchParams.get("name")).toBe("public.example");
      expect(["A", "AAAA"]).toContain(u.searchParams.get("type"));
      return mockResponse(
        200,
        JSON.stringify({
          Answer:
            u.searchParams.get("type") === "A"
              ? [{ type: 1, data: "93.184.216.34" }]
              : [{ type: 28, data: "2606:2800:220:1:248:1893:25c8:1946" }],
        }),
        { "content-type": "application/dns-json" },
      );
    };
    const resolver = createDohHostResolver({ fetchImpl: dohFetch as any, now: () => now, cacheTtlMs: 1000 });
    expect(await resolver("public.example")).toEqual(["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"]);
    expect(calls.length).toBe(2);
    expect(await resolver("PUBLIC.EXAMPLE")).toEqual(["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"]);
    expect(calls.length).toBe(2); // cache hit
    now += 1001;
    await resolver("public.example");
    expect(calls.length).toBe(4); // expired -> refetch

    const failing = createDohHostResolver({ fetchImpl: async () => mockResponse(500, "err") as any });
    await expect(failing("public.example")).rejects.toThrow(/DoH HTTP 500/);
    const empty = createDohHostResolver({ fetchImpl: async () => mockResponse(200, JSON.stringify({ Answer: [] })) as any });
    await expect(empty("public.example")).rejects.toThrow(/No DNS answers/);
  });
});

describe("Feed URL canonicalisation and redirect tracking (PRJ-5505)", () => {
  it("canonicalises safe URL differences, preserves path semantics and redacts secrets", () => {
    const c = canonicaliseFeedUrl("HTTPS://Example.COM:443/feed/?b=2&utm_source=x&a=1#frag");
    expect(c.canonicalUrl).toBe("https://example.com/feed/?a=1&b=2");
    expect(c.changed).toBe(true);
    expect(c.reasons).toEqual(expect.arrayContaining(["fragment_removed", "tracking_param_removed:utm_source"]));
    // Trailing slash and path case are preserved.
    expect(canonicaliseFeedUrl("https://example.com/feed/").canonicalUrl).toBe("https://example.com/feed/");
    expect(canonicaliseFeedUrl("https://example.com/Feed").canonicalUrl).toBe("https://example.com/Feed");
    expect(canonicaliseFeedUrl("https://example.com/feed?a=1&a=2&fbclid=z").canonicalUrl).toBe("https://example.com/feed?a=1&a=2");
    // Credentials are preserved as a reason so checkSafeUrl blocks them.
    const creds = canonicaliseFeedUrl("https://user:pass@example.com/feed");
    expect(creds.reasons).toContain("credentials_present");
    expect(creds.canonicalUrl).toContain("user:pass@");
    expect(canonicaliseFeedUrl("not a url")).toMatchObject({ canonicalUrl: "not a url", reasons: ["invalid_url"] });
    expect(canonicaliseFeedUrl("https://example.com/feed").changed).toBe(false);

    const redacted = redactUrlSecrets("https://api.example/feed?api-key=SUPERSECRET&x=1&token=abc");
    expect(redacted).toContain("api-key=REDACTED");
    expect(redacted).toContain("token=REDACTED");
    expect(redacted).not.toContain("SUPERSECRET");
    expect(redacted).not.toContain("abc");
    expect(redacted).toContain("x=1");
  });

  it("summarises redirects, recommends updates only for permanent chains, and audits the registry", () => {
    const permanent = summariseFeedUrlRedirect({
      requestedUrl: "https://old.example/feed?utm_source=x",
      finalUrl: "https://new.example/feed",
      redirectChain: [
        { from: "https://old.example/feed?utm_source=x", to: "https://mid.example/feed", status: 301 },
        { from: "https://mid.example/feed", to: "https://new.example/feed", status: 308 },
      ],
    });
    expect(permanent).toMatchObject({
      redirected: true,
      permanentRedirect: true,
      updateRecommended: true,
      redirectCount: 2,
      canonicalRequestedUrl: "https://old.example/feed",
      canonicalFinalUrl: "https://new.example/feed",
      requestCanonicalChanged: true,
    });
    expect(permanent.notes.join(" ")).toMatch(/permanent/i);
    const temporary = summariseFeedUrlRedirect({
      requestedUrl: "https://old.example/feed",
      finalUrl: "https://temporary.example/feed",
      redirectChain: [{ from: "https://old.example/feed", to: "https://temporary.example/feed", status: 302 }],
    });
    expect(temporary).toMatchObject({ redirected: true, permanentRedirect: false, updateRecommended: false });
    expect(temporary.notes.join(" ")).toMatch(/temporary/i);
    const unchanged = summariseFeedUrlRedirect({ requestedUrl: "https://same.example/feed", finalUrl: "https://same.example/feed" });
    expect(unchanged).toMatchObject({ redirected: false, updateRecommended: false, redirectCount: 0 });

    const audit = auditRegistryFeedUrls(SOURCE_REGISTRY_SEED.feeds);
    expect(audit.version).toBe(FEED_URL_AUDIT_VERSION);
    expect(audit.summary).toEqual({ total: SOURCE_REGISTRY_SEED.feeds.length, nonCanonical: 1, enabledNonCanonical: 0 });
    expect(audit.nonCanonical[0]).toMatchObject({ feedId: "google-news-rss", enabled: false, changed: true });
  });

  it("tracks redirect chains in SafeFetcher and exposes URL metadata in FeedFetchResult", async () => {
    const seen: string[] = [];
    const fetcher = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      resolveHost: async (host) => (host.endsWith("example") ? ["93.184.216.34"] : []),
      fetchImpl: async (url) => {
        seen.push(url);
        if (url === "https://a.example/feed") return mockResponse(301, null, { location: "https://b.example/feed?utm_source=x" });
        if (url === "https://b.example/feed?utm_source=x") return mockResponse(302, null, { location: "/final.xml?b=2&a=1" });
        return mockResponse(200, rss, { "content-type": "application/rss+xml" });
      },
    });
    const res = await fetcher.fetchText("https://a.example/feed");
    expect(res.requestedUrl).toBe("https://a.example/feed");
    expect(res.finalUrl).toBe("https://b.example/final.xml?b=2&a=1");
    expect(res.url).toBe(res.finalUrl);
    expect(res.redirectChain).toEqual([
      { from: "https://a.example/feed", to: "https://b.example/feed?utm_source=x", status: 301 },
      { from: "https://b.example/feed?utm_source=x", to: "https://b.example/final.xml?b=2&a=1", status: 302 },
    ]);
    expect(seen).toEqual(["https://a.example/feed", "https://b.example/feed?utm_source=x", "https://b.example/final.xml?b=2&a=1"]);

    const baseFeed = SOURCE_REGISTRY_SEED.feeds.find((f) => f.id === "bbc-news-top-rss")!;
    const feed = { ...baseFeed, url: "https://a.example/feed", enabled: true };
    const fetchResult = await fetchFeed(feed, SOURCE_REGISTRY_SEED.publishers.find((p) => p.id === feed.sourceId), fetcher, { respectRobots: false, now: () => 1_700_000_000_000 });
    expect(fetchResult.status).toBe("ok");
    expect(fetchResult).toMatchObject({
      requestedUrl: "https://a.example/feed",
      finalUrl: "https://b.example/final.xml?b=2&a=1",
      canonicalFinalUrl: "https://b.example/final.xml?a=1&b=2",
      redirectCount: 2,
      urlChanged: true,
      urlUpdateRecommended: false, // 301+302 is not all-permanent
      urlCanonicalChanged: false,
    });
    expect(fetchResult.redirectChain).toHaveLength(2);

    // Secret query values in redirect targets are redacted in result metadata.
    let n = 0;
    const redirecting = new SafeFetcher({
      perHostMinIntervalMs: 0,
      retries: 0,
      fetchImpl: async () => {
        n++;
        return n === 1 ? mockResponse(301, null, { location: "https://b.example/feed?api_key=TOPSECRET" }) : mockResponse(200, rss, { "content-type": "application/rss+xml" });
      },
    });
    const secretResult = await fetchFeed(feed, undefined, redirecting, { respectRobots: false, now: () => 1_700_000_000_000 });
    expect(secretResult.status).toBe("ok");
    expect(secretResult.finalUrl).toContain("api_key=REDACTED");
    expect(JSON.stringify(secretResult)).not.toContain("TOPSECRET");
    expect(JSON.stringify(secretResult.redirectChain)).not.toContain("TOPSECRET");
  });
});
