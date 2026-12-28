import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli";

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) };
}

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

function mockFetch(handler: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = async (input: string, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const call: Call = { url: input, method: init?.method ?? "GET", headers, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    return handler(call, calls.length);
  };
  return { calls, fetchImpl };
}

const jsonRes = (obj: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json", ...headers } });

describe("BiasLens CLI", () => {
  it("prints help and version", async () => {
    const c = capture();
    expect(await runCli(["node", "biaslens", "help"], c)).toBe(0);
    expect(c.out.join("\n")).toContain("biaslens <command>");
    expect(c.out.join("\n")).toContain("pick");
    const v = capture();
    expect(await runCli(["node", "biaslens", "--version"], v)).toBe(0);
    expect(v.out[0]).toContain("biaslens-cli 1.0.0");
  });

  it("search builds query and formats results", async () => {
    const { calls, fetchImpl } = mockFetch(() =>
      jsonRes({ items: [{ story: { id: "st_1", sourceName: "BBC News", title: "Cat mayor", scores: { memeability: 70, freshness: 90, virality: 50, risk: 5, bias: -10 } }, cluster: {}, claim: null }], total: 1, nextCursor: null }),
    );
    const c = capture();
    const code = await runCli(["node", "biaslens", "search", "cat", "mayor", "--preset", "meme-hunt", "--topic", "weird", "--limit", "5"], { ...c, fetchImpl, env: { BIASLENS_BASE_URL: "https://api.test" } });
    expect(code).toBe(0);
    expect(calls[0].url).toBe("https://api.test/api/v1/stories?q=cat+mayor&preset=meme-hunt&topic=weird&limit=5");
    expect(c.out.join("\n")).toContain("st_1");
    expect(c.out.join("\n")).toContain("Cat mayor");
  });

  it("pick --json returns JSON and handles flag options", async () => {
    const { calls, fetchImpl } = mockFetch(() => jsonRes({ story: { id: "st_1", title: "Cat mayor" }, brief: { briefId: "br_1", headline: "Cat mayor", source: { name: "BBC", url: "https://bbc.example" }, attributionLine: "Source: BBC", risk: { level: "low" }, rights: { excerptMaxChars: 280, imageRights: "none", allowedAssetSources: ["original"] }, angles: [], suggestedFormats: [], captionDrafts: [] }, ranking: { rank: 1, composite: 80, preset: "meme-hunt", explanation: "why" }, claimHint: { tool: "claim_story", args: { id: "st_1" } } }));
    const c = capture();
    const code = await runCli(["node", "biaslens", "pick", "--preset", "meme-hunt", "--allow-risky", "--exclude", "st_a,st_b", "--json"], { ...c, fetchImpl });
    expect(code).toBe(0);
    expect(calls[0].url).toMatch(/\/api\/v1\/pick$/);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ preset: "meme-hunt", allowRisky: true, excludeStoryIds: ["st_a", "st_b"] });
    expect(JSON.parse(c.out[0]).story.id).toBe("st_1");
  });

  it("claim uses env key + idempotency header and never prints key", async () => {
    const key = "bl_live_secret_test_key_123456";
    const { calls, fetchImpl } = mockFetch(() => jsonRes({ claimId: "clm_1", storyId: "st_1", status: "active", expiresAt: "2026-12-28T13:00:00Z", reused: false }));
    const c = capture();
    const code = await runCli(["node", "biaslens", "claim", "st_1", "--intent", "meme", "--ttl", "600"], { ...c, fetchImpl, env: { BIASLENS_API_KEY: key } });
    expect(code).toBe(0);
    expect(calls[0].headers.authorization).toBe(`Bearer ${key}`);
    expect(calls[0].headers["idempotency-key"]).toBeTruthy();
    expect(calls[0].body).toEqual({ intent: "meme", ttlSeconds: 600 });
    expect(c.out.join("\n")).toContain("clm_1");
    expect(c.out.join("\n") + c.err.join("\n")).not.toContain(key);
  });

  it("retries 429/5xx with backoff and reuses idempotency key (PRJ-5918)", async () => {
    const sleeps: number[] = [];
    const { calls, fetchImpl } = mockFetch((_call, n) => {
      if (n === 1) return jsonRes({ detail: "slow down" }, 429, { "Retry-After": "1" });
      if (n === 2) return jsonRes({ detail: "boom" }, 503);
      return jsonRes({ claimId: "clm_2", storyId: "st_1", status: "active", expiresAt: "2026-12-28T13:00:00Z" });
    });
    const c = capture();
    const code = await runCli(["node", "biaslens", "claim", "st_1"], { ...c, fetchImpl, sleep: async (ms) => { sleeps.push(ms); }, env: { BIASLENS_API_KEY: "k" }, retryBaseMs: 10 });
    expect(code).toBe(0);
    expect(calls.length).toBe(3);
    expect(calls[0].headers["idempotency-key"]).toBe(calls[1].headers["idempotency-key"]);
    expect(calls[1].headers["idempotency-key"]).toBe(calls[2].headers["idempotency-key"]);
    expect(sleeps[0]).toBe(1000);
    expect(sleeps[1]).toBe(20);
  });

  it("surfaces API errors with hint and exit code 2", async () => {
    const { fetchImpl } = mockFetch(() => jsonRes({ code: "CLAIM_CONFLICT", detail: "Already claimed", hint: "Pick another story" }, 409));
    const c = capture();
    const code = await runCli(["node", "biaslens", "claim", "st_1"], { ...c, fetchImpl, env: { BIASLENS_API_KEY: "k" } });
    expect(code).toBe(2);
    const text = c.err.join("\n");
    expect(text).toContain("409 CLAIM_CONFLICT");
    expect(text).toContain("Already claimed");
    expect(text).toContain("Hint: Pick another story");
  });

  it("validates captions locally via API and returns exit code 2 when blocked", async () => {
    const { fetchImpl } = mockFetch((call) => jsonRes(call.body.text.includes("fraud") ? { ok: false, violations: [{ code: "DEFAMATION_RISK", message: "bad" }], voice: { ok: false, violations: [] } } : { ok: true, violations: [], voice: { ok: true, violations: [] } }));
    const good = capture();
    expect(await runCli(["node", "biaslens", "caption", "validate", "No notes. Just the headline."], { ...good, fetchImpl })).toBe(0);
    expect(good.out.join("\n")).toContain("Caption OK");
    const bad = capture();
    expect(await runCli(["node", "biaslens", "caption", "validate", "The minister is a fraud"], { ...bad, fetchImpl })).toBe(2);
    expect(bad.out.join("\n")).toContain("DEFAMATION_RISK");
  });

  it("feedback requires --url when posted and handoff prints deep link", async () => {
    const c1 = capture();
    expect(await runCli(["node", "biaslens", "feedback", "st_1", "--reason", "great", "--outcome", "posted"], { ...c1, fetchImpl: async () => jsonRes({}) })).toBe(1);
    expect(c1.err.join("\n")).toContain("--url is required");
    const { fetchImpl } = mockFetch((call) => {
      if (call.url.endsWith("/handoff")) return jsonRes({ handoffId: "ho_1", deepLink: "https://meme.humza.website/editor?handoff=x", expiresAt: "2026-12-28T18:00:00Z", payload: { attributionLine: "Source: BBC News — https://bbc.example" } });
      return jsonRes({ feedbackId: "fb_1", recorded: true, claimStatus: "converted" });
    });
    const f = capture();
    expect(await runCli(["node", "biaslens", "feedback", "st_1", "--reason", "great", "--outcome", "posted", "--url", "https://instagram.example/p/1"], { ...f, fetchImpl, env: { BIASLENS_API_KEY: "k" } })).toBe(0);
    expect(f.out.join("\n")).toContain("fb_1");
    const h = capture();
    expect(await runCli(["node", "biaslens", "handoff", "st_1", "--claim", "clm_1", "--format", "headline-remix"], { ...h, fetchImpl, env: { BIASLENS_API_KEY: "k" } })).toBe(0);
    expect(h.out.join("\n")).toContain("https://meme.humza.website/editor?handoff=x");
  });

  it("generates shell completions (PRJ-5920)", async () => {
    for (const shell of ["bash", "zsh", "powershell"]) {
      const c = capture();
      expect(await runCli(["node", "biaslens", "completions", shell], c)).toBe(0);
      expect(c.out.join("\n")).toContain("biaslens");
      expect(c.out.join("\n")).toContain("pick");
    }
    const bad = capture();
    expect(await runCli(["node", "biaslens", "completions", "fish"], bad)).toBe(1);
  });
});
