import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { suggestionDomain } from "@biaslens/shared";
import { D1Store, type D1Like } from "../src/d1";
import { createSandbox } from "../src/sandbox";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

async function setup() {
  const { app, store, keys } = await createSandbox();
  const send = async (path: string, body?: unknown, key?: string) => {
    const r = await app.request(`/api/v1${path}`, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json()) as any };
  };
  return { store, send, admin: (keys as any).admin as string };
}

describe("suggested outlets (PRJ-5981)", () => {
  it("accepts only public website names", () => {
    expect(suggestionDomain(" https://www.Example-News.co.uk/path?x=1 ")).toBe("example-news.co.uk");
    expect(suggestionDomain("news.example.org")).toBe("news.example.org");
    for (const bad of ["", "nonsense", "javascript:alert(1)", "http://127.0.0.1", "http://[::1]/", "localhost", "a.internal", "https://user:pw@news.org", "news.org:8080"]) expect(suggestionDomain(bad), bad).toBeNull();
  });

  it("joins repeats, keeps new names and notes private, and tells the suggester the reason", async () => {
    const { send, admin } = await setup();
    const first = await send("/source-suggestions", { url: "https://www.daily-herring.org/", country: "gb", why: "Covers fishing towns" });
    expect(first).toMatchObject({ status: 201, body: { merged: false, suggestion: { domain: "daily-herring.org", status: "pending", times: 1 } } });
    expect((await send("/source-suggestions", { url: "daily-herring.org/news" })).body).toMatchObject({ merged: true, suggestion: { times: 2 } });
    const open = (await send("/source-suggestions")).body;
    expect(open).toMatchObject({ waiting: 1, items: [] });

    expect((await send("/admin/source-suggestions")).status).toBe(401);
    expect((await send("/admin/source-suggestions", undefined, admin)).body.items[0].notes[0]).toMatchObject({ country: "GB", why: "Covers fishing towns" });
    expect((await send("/admin/source-suggestions/daily-herring.org/decide", { status: "rejected" }, admin)).status).toBe(400);
    expect((await send("/admin/source-suggestions/daily-herring.org/decide", { status: "added" }, admin)).status).toBe(400);
    await send("/admin/source-suggestions/daily-herring.org/decide", { status: "rejected", reason: "no_feed" }, admin);

    const after = (await send("/source-suggestions/daily-herring.org")).body.suggestion;
    expect(after).toMatchObject({ status: "rejected", reason: "It offers no public feed we may read" });
    expect(JSON.stringify([after, (await send("/source-suggestions")).body])).not.toContain("fishing");
    expect((await send("/admin/source-suggestions", undefined, admin)).body.items[0].notes).toEqual([]);
  });

  it("answers for outlets already read or barred without storing anything", async () => {
    const { send, store } = await setup();
    expect((await send("/source-suggestions", { url: "bbc.co.uk" })).body.suggestion).toMatchObject({ status: "added", sourceId: "bbc-news" });
    expect((await send("/source-suggestions", { url: "https://metro.co.uk" })).body.suggestion).toMatchObject({ status: "rejected", reason: expect.stringContaining("terms") });
    // Not in the outlet list, but its terms were read and rule us out.
    expect((await send("/source-suggestions", { url: "https://www.euronews.com/news" })).body.suggestion).toMatchObject({ status: "rejected", reason: expect.stringContaining("terms"), sourceId: null });
    expect((await send("/source-suggestions/metro.co.uk")).body.suggestion.status).toBe("rejected");
    expect(await store.listSourceSuggestions()).toEqual([]);
  });

  it("stops taking new websites after the daily limit but still joins repeats", async () => {
    const { send, store } = await setup();
    await send("/source-suggestions", { url: "first-paper.org" });
    const one = (await store.getSourceSuggestion("first-paper.org"))!;
    for (let i = 0; i < 199; i++) await store.saveSourceSuggestion({ ...one, domain: `paper${i}.org` });
    expect((await send("/source-suggestions", { url: "one-more.org" })).status).toBe(429);
    expect((await send("/source-suggestions", { url: "first-paper.org" })).status).toBe(201);
  });

  it("keeps one database row per website", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(readFileSync(new URL("../../../migrations/0048_source_suggestions.sql", import.meta.url), "utf8"));
    const prepare = (query: string) => {
      let params: never[] = [];
      const s = { bind: (...a: unknown[]) => ((params = a as never[]), s), first: async () => db.prepare(query).get(...params) ?? null, all: async () => ({ results: db.prepare(query).all(...params) }), run: async () => db.prepare(query).run(...params) };
      return s;
    };
    const d1 = new D1Store({ prepare } as unknown as D1Like);
    const rec = { domain: "a.org", status: "pending" as const, times: 1, createdAt: "2026-12-30T10:00:00.000Z", updatedAt: "2026-12-30T10:00:00.000Z", notes: [], rejection: null, comment: null, reviewer: null };
    await d1.saveSourceSuggestion(rec);
    await d1.saveSourceSuggestion({ ...rec, status: "reviewing", times: 2, updatedAt: "2026-12-30T11:00:00.000Z" });
    expect(await d1.listSourceSuggestions()).toEqual([expect.objectContaining({ domain: "a.org", status: "reviewing", times: 2 })]);
    expect(await d1.getSourceSuggestion("b.org")).toBeUndefined();
    expect(await d1.countSourceSuggestions("2026-12-30T10:30:00.000Z")).toBe(0);
  });
});
