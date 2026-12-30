import { readFileSync } from "node:fs";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { securityHeaders } from "@biaslens/shared";
import { createSandbox } from "../src/sandbox";
import { LedgerBuffer } from "../src/usage-gate";

describe("what callers without a key can cost us (PRJ-6198)", () => {
  it("stores no anonymous calls, and every call made with a key", async () => {
    const { req, store, keys } = await createSandbox();
    const calls = async () => (await store.listAuditEvents(5000)).filter((e) => e.action === "api.call");
    for (let i = 0; i < 100; i++) await req("POST", `/api/v1/nothing-${i}`);
    expect(await calls()).toEqual([]);
    for (let i = 0; i < 40; i++) await req("POST", "/api/v1/rank", { key: keys.agent, body: {} });
    expect((await calls()).length).toBe(40);
  });

  it("limits ranking, picking and changes per caller, before anything is written", async () => {
    // Limits count by the clock minute, so a real clock can start a new count partway through.
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    const { req, store } = await createSandbox({ env: { RATE_LIMIT_DISABLED: "0" } });
    const statuses = async (path: string, n: number) => {
      const seen: number[] = [];
      for (let i = 0; i < n; i++) seen.push((await req("POST", path, { body: {} })).status);
      return seen;
    };
    expect((await statuses("/api/v1/rank", 125)).slice(-3)).toEqual([429, 429, 429]);
    const before = (await store.listAuditEvents(5000)).length;
    expect((await statuses("/api/v1/nothing", 520)).at(-1)).toBe(429);
    expect((await store.listAuditEvents(5000)).length).toBe(before);
  });

  it("refuses a request over 1 MB", async () => {
    const { req } = await createSandbox();
    expect((await req("POST", "/api/v1/captions/validate", { body: { text: "x".repeat(1_100_000) } })).status).toBe(413);
  });

  it("saves read-only usage once in a while and written rows at once", () => {
    const l = new LedgerBuffer(1000, 60_000);
    expect(l.add(400, 0, 0)).toBeNull();
    expect(l.add(700, 0, 1)).toEqual({ rowsRead: 1100, rowsWritten: 0 });
    expect(l.add(5, 0, 2)).toBeNull();
    expect(l.add(5, 3, 3)).toEqual({ rowsRead: 10, rowsWritten: 3 });
    expect(l.add(1, 0, 10)).toBeNull();
    expect(l.add(1, 0, 60_010)).toEqual({ rowsRead: 2, rowsWritten: 0 });
  });

  it("gives the web page the same security headers as the API", () => {
    const lines = readFileSync(new URL("../../web/public/_headers", import.meta.url), "utf8").split(/\r?\n/).filter((l) => l.startsWith("  "));
    expect(Object.fromEntries(lines.map((l) => [l.trim().split(": ")[0], l.trim().slice(l.trim().indexOf(": ") + 2)]))).toEqual(securityHeaders());
  });
});
