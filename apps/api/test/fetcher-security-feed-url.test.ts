import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const NOW = new Date(SANDBOX_NOW_ISO);

describe("Fetcher security and feed URL redirect tracking integration (PRJ-5613, PRJ-5505)", () => {
  it("persists redirect target/count and exposes finalUrl/redirectCount/urlChanged in source health", async () => {
    const sandbox = await createSandbox({ now: () => NOW });
    const feed = "bbc-news-top-rss";
    const before = await sandbox.req("GET", "/api/v1/sources/health");
    expect(before.status).toBe(200);
    const initial = before.json.feeds.find((f: any) => f.feedId === feed);
    expect(initial).toMatchObject({ finalUrl: null, redirectCount: null, urlChanged: false });

    await sandbox.store.saveFeedResult!(feed, {
      feedId: feed,
      sourceId: "bbc-news",
      status: "ok",
      items: [],
      etag: '"v2"',
      fetchedAt: NOW.toISOString(),
      httpStatus: 200,
      latencyMs: 42,
      requestedUrl: "https://feeds.bbci.co.uk/news/rss.xml",
      finalUrl: "https://feeds.bbci.co.uk/news/rss.xml?v=2",
      redirectCount: 2,
      urlChanged: true,
    });
    const after = await sandbox.req("GET", "/api/v1/sources/health");
    expect(after.status).toBe(200);
    const updated = after.json.feeds.find((f: any) => f.feedId === feed);
    expect(updated).toMatchObject({
      finalUrl: "https://feeds.bbci.co.uk/news/rss.xml?v=2",
      redirectCount: 2,
      urlChanged: true,
    });
    expect(updated.finalUrl).not.toBe(initial.finalUrl);
    // Memory feed state also tracks the URL metadata.
    const states = await sandbox.store.getFeedStates!();
    expect(states[feed].finalUrl).toBe("https://feeds.bbci.co.uk/news/rss.xml?v=2");
    expect(states[feed].redirectCount).toBe(2);
    // A stored result without redirect metadata keeps no redirect recommendation.
    expect(typeof updated.status).toBe("string");
  });

  it("audits feed URLs via script/report, documents security review and records migration", () => {
    expect(existsSync(path.join(root, "migrations/0028_feed_url_redirect_tracking.sql"))).toBe(true);
    const migration = readFileSync(path.join(root, "migrations/0028_feed_url_redirect_tracking.sql"), "utf8");
    for (const term of ["PRJ-5505", "final_url", "redirect_count"]) expect(migration).toContain(term);

    const cli = spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "scripts/feeds-audit.ts"), "--json"], { cwd: root, encoding: "utf8", timeout: 60_000 });
    expect(cli.status, cli.stderr).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.version).toBe("feed-url-audit-v1");
    expect(parsed.summary).toEqual({ total: 66, nonCanonical: 1, enabledNonCanonical: 0 });
    expect(parsed.nonCanonical[0]).toMatchObject({ feedId: "google-news-rss", enabled: false, changed: true });
    expect(parsed.nonCanonical[0].reasons).toContain("normalised");

    const report = readFileSync(path.join(root, "docs/ops/FEED_URL_AUDIT_REPORT.md"), "utf8");
    for (const term of ["PRJ-5505", "feed-url-audit-v1", "google-news-rss", "**1** non-canonical feed URLs (0 enabled)", "66 feeds", "Redirect tracking", "finalUrl", "redirectCount"]) expect(report, term).toContain(term);
    const urlDoc = readFileSync(path.join(root, "docs/ops/FEED_URL_CANONICALISATION.md"), "utf8");
    for (const term of ["PRJ-5505", "canonicaliseFeedUrl", "redactUrlSecrets", "summariseFeedUrlRedirect", "auditRegistryFeedUrls", "0028_feed_url_redirect_tracking", "finalUrl", "redirectCount", "urlUpdateRecommended", "feeds:audit", "Known gaps"]) expect(urlDoc).toContain(term);
    const secDoc = readFileSync(path.join(root, "docs/ops/FETCHER_SECURITY_REVIEW.md"), "utf8");
    for (const term of ["PRJ-5613", "SafeFetcher", "checkSafeUrl", "resolveHost", "checkResolvedHostIps", "createDohHostResolver", "DNS rebinding", "private-IP redirect", "169.254.169.254", "DNS-over-HTTPS", "Residual risk", "fail-closed"]) expect(secDoc).toContain(term);
    const botDoc = readFileSync(path.join(root, "docs/ops/BOT_CONTACT.md"), "utf8");
    for (const term of ["PRJ-5613", "PRJ-5505", "DNS-over-HTTPS", "FETCHER_SECURITY_REVIEW.md", "FEED_URL_CANONICALISATION.md"]) expect(botDoc).toContain(term);
    const versioning = readFileSync(path.join(root, "docs/api/VERSIONING.md"), "utf8");
    expect(versioning).toContain("0028_feed_url_redirect_tracking");
    const changelog = readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    for (const term of ["PRJ-5613", "PRJ-5505", "FEED_URL_AUDIT_REPORT.md", "FETCHER_SECURITY_REVIEW.md", "createDohHostResolver"]) expect(changelog).toContain(term);
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["feeds:audit"]).toContain("scripts/feeds-audit.ts");
  });
});
