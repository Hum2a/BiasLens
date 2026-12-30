import { describe, expect, it } from "vitest";
import { runSyntheticChecks, type SyntheticDeps } from "../src/synthetic";

function mockAll(overrides: Record<string, { status?: number; body: string }> = {}) {
  const calls: string[] = [];
  const fetchImpl = async (input: string, init?: RequestInit) => {
    calls.push(input);
    const path = new URL(input).pathname + new URL(input).search;
    const o = Object.entries(overrides).find(([k]) => path.startsWith(k))?.[1];
    if (o) return new Response(o.body, { status: o.status ?? 200, headers: { "Content-Type": "application/json" } });
    if (path === "/") return new Response("<html><title>BiasLens</title></html>", { status: 200 });
    if (path === "/api/v1/usage/gate") return new Response(JSON.stringify({ gate: "open", today: { d1RowsWritten: 10, d1RowsRead: 100 } }), { status: 200 });
    if (path === "/api/v1/health") return new Response(JSON.stringify({ status: "ok", counts: { stories: 10 }, freshness: { stale: false } }), { status: 200 });
    if (path === "/api/v1/openapi.json") return new Response(JSON.stringify({ openapi: "3.1.0", paths: { "/a": {} } }), { status: 200 });
    if (path.startsWith("/api/v1/feed")) return new Response(JSON.stringify({ items: [{}, {}] }), { status: 200 });
    if (path.startsWith("/api/v1/stories")) return new Response(JSON.stringify({ items: [{}], total: 1 }), { status: 200 });
    if (path === "/api/v1/mcp") {
      const body = JSON.parse(String(init?.body));
      if (body.method === "initialize") return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-06-18" } }), { status: 200 });
      if (body.method === "tools/list") return new Response(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: Array.from({ length: 13 }, (_, i) => ({ name: `t${i}` })) } }), { status: 200 });
    }
    if (path === "/security.txt") return new Response("Contact: mailto:biaslens@humza.website\n", { status: 200 });
    return new Response("not found", { status: 404 });
  };
  return { calls, fetchImpl };
}

const tlsOk: SyntheticDeps["tlsCheck"] = async () => ({ ok: true, daysRemaining: 80, validTo: "2027-03-18T00:00:00Z" });

describe("synthetic checks (PRJ-6121)", () => {
  it("passes all checks against healthy mock endpoints", async () => {
    const { calls, fetchImpl } = mockAll();
    const res = await runSyntheticChecks("https://biaslens.humza.website", { fetchImpl, tlsCheck: tlsOk, now: () => new Date("2026-12-28T12:00:00Z") });
    expect(res.ok).toBe(true);
    expect(res.checks.map((c) => c.name)).toEqual(["homepage", "api-health", "freshness", "free-tier-gate", "shared-link", "openapi", "feed", "search", "mcp", "security-txt", "domain-tls"]);
    expect(calls.some((u) => u.includes("/api/v1/mcp"))).toBe(true);
    expect(res.checks.find((c) => c.name === "domain-tls")?.detail).toContain("80 days");
  });

  it("fails when TLS is expiring, health is bad, or MCP is broken", async () => {
    const { fetchImpl } = mockAll({
      "/api/v1/health": { body: JSON.stringify({ status: "degraded" }) },
      "/api/v1/mcp": { body: JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "down" } }) },
    });
    const res = await runSyntheticChecks("https://biaslens.humza.website", {
      fetchImpl,
      tlsCheck: async () => ({ ok: false, daysRemaining: 3, detail: "cert expires in 3 days" }),
    });
    expect(res.ok).toBe(false);
    expect(res.checks.find((c) => c.name === "api-health")?.ok).toBe(false);
    expect(res.checks.find((c) => c.name === "mcp")?.ok).toBe(false);
    expect(res.checks.find((c) => c.name === "domain-tls")?.detail).toContain("3 days");
    expect(res.checks.find((c) => c.name === "homepage")?.ok).toBe(true);
  });

  it("fails when ingestion data is stale unless allowStale is set", async () => {
    const staleBody = JSON.stringify({
      status: "ok",
      counts: { stories: 1106 },
      freshness: { stale: true, lagMinutes: 404.6, targetMinutes: 30, latestFetchedAt: "2026-12-29T05:31:14.822Z" },
    });
    const { fetchImpl } = mockAll({ "/api/v1/health": { body: staleBody } });
    const strict = await runSyntheticChecks("https://biaslens.humza.website", { fetchImpl, tlsCheck: tlsOk });
    expect(strict.ok).toBe(false);
    expect(strict.checks.find((c) => c.name === "api-health")?.ok).toBe(true);
    expect(strict.checks.find((c) => c.name === "freshness")?.ok).toBe(false);
    expect(strict.checks.find((c) => c.name === "freshness")?.detail).toContain("stale");

    const relaxed = await runSyntheticChecks("https://biaslens.humza.website", { fetchImpl, tlsCheck: tlsOk, allowStale: true });
    expect(relaxed.ok).toBe(true);
    expect(relaxed.checks.find((c) => c.name === "freshness")?.detail).toContain("WARN stale");
  });

  it("skips TLS check for http local bases", async () => {
    const { fetchImpl } = mockAll();
    const res = await runSyntheticChecks("http://localhost:8787", { fetchImpl, tlsCheck: tlsOk });
    expect(res.ok).toBe(true);
    expect(res.checks.find((c) => c.name === "domain-tls")?.detail).toContain("skipped");
  });
});
