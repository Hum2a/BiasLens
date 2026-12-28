import { describe, expect, it } from "vitest";
import { BiasLensApiError, BiasLensClient, BiasLensNetworkError } from "../src/client";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

function mock(handler: (call: Call, n: number) => Response) {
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

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

describe("BiasLens TypeScript SDK (PRJ-5916)", () => {
  it("builds search queries, sends auth and parses responses", async () => {
    const { calls, fetchImpl } = mock(() => json({ items: [{ story: { id: "st_1" } }], total: 1, limit: 5, nextCursor: null }));
    const client = new BiasLensClient({ baseUrl: "https://api.test/", apiKey: "bl_live_sdk_test_key_0001", fetchImpl });
    const res = await client.searchStories({ q: "cat", preset: "meme-hunt", limit: 5 });
    expect(res.total).toBe(1);
    expect(calls[0].url).toBe("https://api.test/api/v1/stories?q=cat&preset=meme-hunt&limit=5");
    expect(calls[0].headers.authorization).toBe("Bearer bl_live_sdk_test_key_0001");
  });

  it("retries 429/5xx with backoff, reuses one Idempotency-Key and respects Retry-After", async () => {
    const sleeps: number[] = [];
    const { calls, fetchImpl } = mock((_c, n) => {
      if (n === 1) return json({ status: 429, code: "RATE_LIMITED", detail: "slow down", title: "rate limited", type: "about:blank" }, 429, { "Retry-After": "1" });
      if (n === 2 || n === 3) return json({ status: 503, code: "HTTP_503", detail: "boom", title: "error", type: "about:blank" }, 503);
      return json({ claimId: "clm_1", storyId: "st_1", agent: "sdk-agent", status: "active", expiresAt: "2026-12-28T13:00:00Z" });
    });
    const client = new BiasLensClient({ baseUrl: "https://api.test", apiKey: "k", fetchImpl, maxAttempts: 4, retryBaseMs: 10, sleep: async (ms) => { sleeps.push(ms); } });
    const claim = await client.claimStory("st_1", { intent: "meme" });
    expect(claim.claimId).toBe("clm_1");
    expect(calls.length).toBe(4);
    const keys = new Set(calls.map((c) => c.headers["idempotency-key"]));
    expect(keys.size).toBe(1);
    expect(sleeps[0]).toBe(1000);
    expect(sleeps[1]).toBe(20);
    expect(sleeps[2]).toBe(40);
  });

  it("throws typed API error from problem+json without leaking key", async () => {
    const key = "bl_live_secret_sdk_key_123456";
    const { fetchImpl } = mock(() => json({ type: "about:blank", title: "conflict", status: 409, detail: "Already claimed", code: "CLAIM_CONFLICT", hint: "pick another" }, 409));
    const client = new BiasLensClient({ baseUrl: "https://api.test", apiKey: key, fetchImpl });
    await expect(client.claimStory("st_1")).rejects.toSatisfy((e: unknown) => {
      expect(e).toBeInstanceOf(BiasLensApiError);
      const err = e as BiasLensApiError;
      expect(err.status).toBe(409);
      expect(err.code).toBe("CLAIM_CONFLICT");
      expect(err.hint).toBe("pick another");
      expect(String(err.message)).not.toContain(key);
      return true;
    });
  });

  it("handles network errors with typed error after attempts", async () => {
    const client = new BiasLensClient({ baseUrl: "https://api.test", maxAttempts: 2, retryBaseMs: 1, sleep: async () => {}, fetchImpl: async () => { throw new Error("socket hang up"); } });
    await expect(client.health()).rejects.toBeInstanceOf(BiasLensNetworkError);
  });

  it("covers bulk, handoff, caption and pickClaimAndBrief helper", async () => {
    const { calls, fetchImpl } = mock((call) => {
      if (call.url.endsWith("/api/v1/pick")) {
        return json({ story: { id: "st_9", title: "Cat mayor" }, brief: { provenance: { preset: "meme-hunt" }, briefId: "br_1" }, ranking: {}, claimHint: {} });
      }
      if (call.url.endsWith("/api/v1/claims/batch")) return json({ results: [{ storyId: "st_9", ok: true, claimId: "clm_9" }], requested: 1, claimed: 1, reused: 0, failed: 0 });
      if (call.url.includes("/claim")) return json({ claimId: "clm_9", storyId: "st_9", agent: "a", status: "active", expiresAt: "2026-12-28T13:00:00Z" });
      if (call.url.includes("/brief")) return json({ brief: { briefId: "br_9", provenance: { preset: "meme-hunt" } }, handoffPayload: {}, claim: null });
      if (call.url.endsWith("/api/v1/handoff")) return json({ handoffId: "ho_1", briefId: "br_9", storyId: "st_9", clusterId: "cl_9", claimId: "clm_9", expiresAt: "2026-12-28T18:00:00Z", payload: {}, format: null });
      if (call.url.endsWith("/api/v1/stories/batch")) return json({ items: [{ id: "st_9", ok: true, story: {} }], requested: 1, ok: 1 });
      if (call.url.endsWith("/api/v1/captions/validate")) return json({ ok: true, violations: [], voice: { ok: true, violations: [] } });
      if (call.url.includes("/handoffs/ho_1")) return json({ handoffId: "ho_1" });
      return json({});
    });
    const client = new BiasLensClient({ baseUrl: "https://api.test", apiKey: "k", fetchImpl });
    const seq = await client.pickClaimAndBrief({ pick: { preset: "meme-hunt" }, claim: { intent: "meme" } });
    expect(seq.claim.claimId).toBe("clm_9");
    expect(seq.brief.brief.briefId).toBe("br_9");
    expect((await client.getStories(["st_9"])).ok).toBe(1);
    expect((await client.claimBatch({ storyIds: ["st_9"] })).claimed).toBe(1);
    expect((await client.createHandoff({ storyId: "st_9", claimId: "clm_9" })).handoffId).toBe("ho_1");
    expect((await client.getHandoff("ho_1")).handoffId).toBe("ho_1");
    expect((await client.validateCaption("No notes. Just the headline.")).ok).toBe(true);
    expect(calls.every((c) => c.headers.authorization === "Bearer k")).toBe(true);
    expect(calls.filter((c) => c.method === "POST").every((c) => Boolean(c.headers["idempotency-key"]))).toBe(true);
  });

  it("pickClaimAndBrief requires apiKey", async () => {
    const client = new BiasLensClient({ baseUrl: "https://api.test", apiKey: "", fetchImpl: async () => json({}) });
    await expect(client.pickClaimAndBrief()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
