import { describe, expect, it } from "vitest";
import worker, { type WorkerEnv } from "../src/index";

const ask = (ip: string, extra: Record<string, string> = {}) =>
  worker.fetch(new Request("https://biaslens.test/api/v1/scores/normalise", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...extra }, body: "{}" }), { "RATE_LIMIT_SCORE-NORMALISE_PER_MIN": "2" } as unknown as WorkerEnv, {}).then((r) => r.status);

describe("rate limits in the Worker", () => {
  it("counts across requests, for each caller", async () => {
    const first = [await ask("192.0.2.1"), await ask("192.0.2.1"), await ask("192.0.2.1")];
    expect(first.slice(0, 2)).not.toContain(429);
    expect(first[2]).toBe(429);
    expect(await ask("192.0.2.2")).not.toBe(429);
  });

  it("ignores an address the caller made up", async () => {
    await ask("192.0.2.3");
    await ask("192.0.2.3");
    expect(await ask("192.0.2.3", { "x-forwarded-for": "203.0.113.9" })).toBe(429);
  });

  it("counts every call in an MCP batch", async () => {
    const batch = (n: number) => worker.fetch(new Request("https://biaslens.test/api/v1/mcp", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "192.0.2.4" }, body: JSON.stringify(Array.from({ length: n }, (_, id) => ({ jsonrpc: "2.0", id, method: "ping" }))) }), { RATE_LIMIT_MCP_PER_MIN: "5" } as unknown as WorkerEnv, {}).then((r) => r.status);
    expect(await batch(3)).toBe(200);
    expect(await batch(3)).toBe(429);
  });
});
