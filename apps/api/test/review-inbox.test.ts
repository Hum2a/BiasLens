import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { orderInbox, reviewAge, reviewPriority, scorerAccuracy, SOURCE_REGISTRY_SEED, type ReviewDecisionRecord } from "@biaslens/shared";
import { D1Store, type D1Like } from "../src/d1";
import { createSandbox } from "../src/sandbox";

const PATH = "/api/v1/admin/review/inbox";
const decidePath = (id: string) => `${PATH}/${encodeURIComponent(id)}`;

describe("review inbox order (PRJ-6001)", () => {
  it("puts high impact and low confidence first, and moves late items up", () => {
    const p = (impact: number, confidence: number, age: "ok" | "due_soon" | "late" = "ok") => reviewPriority({ impact, confidence, age });
    expect(p(80, 0.2)).toBeGreaterThan(p(80, 0.9));
    expect(p(80, 0.5)).toBeGreaterThan(p(40, 0.5));
    expect(p(50, 0.5, "late")).toBeGreaterThan(p(50, 0.5, "due_soon"));
    expect(p(50, 0.5, "due_soon")).toBeGreaterThan(p(50, 0.5));
    expect(p(100, 0, "late")).toBe(100);
  });

  it("ages an item against its own target", () => {
    const at = (h: number) => reviewAge("2026-12-28T00:00:00Z", "2026-12-29T00:00:00Z", new Date(Date.parse("2026-12-28T00:00:00Z") + h * 3600_000));
    expect([at(1), at(18), at(25)]).toEqual(["ok", "due_soon", "late"]);
  });

  it("counts corrections and overturns against the scorer", () => {
    const d = (decision: "approve" | "correct" | "overturn") => ({ kind: "lean" as const, decision, decidedAt: "2026-12-28T00:00:00Z" });
    const [safety, , lean] = scorerAccuracy([d("approve"), d("approve"), d("correct"), d("overturn")]);
    expect(lean).toMatchObject({ scorer: "lean-scorer", decided: 4, approved: 2, corrected: 1, overturned: 1, accuracy: 0.5, early: true });
    expect(safety!.accuracy).toBeNull();
    expect(orderInbox([], new Set())).toEqual([]);
  });
});

describe("review inbox API (PRJ-6001)", () => {
  it("is for admins, and lists all three kinds in priority order", async () => {
    const { req, keys } = await createSandbox();
    expect((await req("GET", PATH)).status).toBe(401);
    expect((await req("GET", PATH, { key: keys.agent })).status).toBe(403);
    expect((await req("GET", `${PATH}?kind=nope`, { key: keys.admin })).status).toBe(400);
    const r = await req("GET", `${PATH}?limit=100`, { key: keys.admin });
    expect(r.status).toBe(200);
    for (const kind of ["safety", "grouping", "lean"]) expect(r.json.byKind[kind], kind).toBeGreaterThan(0);
    const order = r.json.items.map((i: any) => i.priority);
    expect(order).toEqual([...order].sort((a, b) => b - a));
    for (const i of r.json.items.filter((x: any) => x.kind === "lean")) expect(i.call).toMatch(/^Framing leans (left|right) \([+-]\d+\)$/);
    expect(new Set(r.json.items.map((i: any) => i.callKey)).size).toBe(r.json.items.length);
  });

  it("clears 20 items one after another, and none comes back", async () => {
    const { req, keys, store } = await createSandbox();
    // The sandbox holds too few calls, so copy one lean call into enough separate stories.
    const seed = (await req("GET", `${PATH}?kind=lean`, { key: keys.admin })).json.items[0];
    const [story, cluster] = [(await store.getStory(seed.storyId))!, (await store.getCluster(seed.clusterId))!];
    const copies = Array.from({ length: 20 }, (_, n) => ({ ...story, id: `st_copy${n}`, clusterId: `cl_copy${n}`, duplicateOf: null }));
    await store.upsertStoriesAndClusters(copies, copies.map((s) => ({ ...cluster, id: s.clusterId!, articleIds: [s.id], representativeArticleId: s.id, grouping: undefined })));
    const first = (await req("GET", `${PATH}?limit=20`, { key: keys.admin })).json;
    expect(first.items).toHaveLength(20);
    for (const i of first.items) {
      const done = await req("POST", decidePath(i.itemId), { key: keys.admin, body: { decision: "approve", callKey: i.callKey } });
      expect(done.status, i.itemId).toBe(200);
    }
    const after = (await req("GET", `${PATH}?limit=100`, { key: keys.admin })).json;
    const left = new Set(after.items.map((i: any) => i.callKey));
    expect(first.items.filter((i: any) => left.has(i.callKey))).toEqual([]);
    expect(after.total).toBe(first.total - 20);
    expect(after.accuracy.reduce((n: number, a: any) => n + a.decided, 0)).toBe(20);
  }, 60_000);

  it("needs a reason to correct or overturn, and refuses a stale or repeated decision", async () => {
    const { req, keys } = await createSandbox();
    const item = (await req("GET", `${PATH}?kind=lean`, { key: keys.admin })).json.items[0];
    const decide = (body: unknown, key: string = keys.admin) => req("POST", decidePath(item.itemId), { key, body });
    expect((await decide({ decision: "approve", callKey: item.callKey }, keys.agent)).status).toBe(403);
    expect((await decide({ decision: "maybe", callKey: item.callKey })).status).toBe(400);
    expect((await decide({ decision: "overturn", callKey: item.callKey })).status).toBe(400);
    expect((await decide({ decision: "correct", callKey: item.callKey, reason: "  " })).status).toBe(400);
    expect((await decide({ decision: "correct", callKey: item.callKey, reason: "Quoted words", correction: { label: "purple" } })).status).toBe(400);
    expect((await decide({ decision: "approve", callKey: "call_old" })).status).toBe(409);
    expect((await decide({ decision: "approve", callKey: item.callKey })).status).toBe(200);
    expect((await decide({ decision: "approve", callKey: item.callKey })).status).toBe(409);
  });

  it("carries out each kind of change, lowers that scorer's accuracy and keeps names out of the public figures", async () => {
    const { req, keys, store } = await createSandbox();
    const top = async (kind: string) => (await req("GET", `${PATH}?kind=${kind}`, { key: keys.admin })).json.items[0];
    const lean = await top("lean");
    const fixed = await req("POST", decidePath(lean.itemId), { key: keys.admin, body: { decision: "correct", callKey: lean.callKey, reason: "The headline quotes someone", correction: { label: "centre" } } });
    expect(fixed.status).toBe(200);
    expect((await store.listLabelOverrides())[0]).toMatchObject({ targetType: "biasLabel", storyId: lean.storyId, value: "centre" });

    const group = await top("grouping");
    const suspect = group.stories.find((s: any) => s.suspect).storyId;
    const split = await req("POST", decidePath(group.itemId), { key: keys.admin, body: { decision: "overturn", callKey: group.callKey, reason: "Different event" } });
    expect(split.status).toBe(200);
    expect((await store.getCluster(group.clusterId))!.articleIds).not.toContain(suspect);

    const safety = await top("safety");
    const hidden = await req("POST", decidePath(safety.itemId), { key: keys.admin, body: { decision: "correct", callKey: safety.callKey, reason: "Too sensitive", correction: { action: "quarantine" } } });
    expect(hidden.status).toBe(200);
    expect((await store.getCluster(safety.clusterId))!.lifecycle).toBe("quarantined");
    const again = (await req("GET", `${PATH}?kind=safety&limit=100`, { key: keys.admin })).json.items;
    expect(again.map((i: any) => i.itemId)).not.toContain(safety.itemId);

    const pub = await req("GET", "/api/v1/scorers/accuracy");
    expect(pub.status).toBe(200);
    expect(pub.json.scorers.map((s: any) => [s.kind, s.decided, s.accuracy])).toEqual([["safety", 1, 0], ["grouping", 1, 0], ["lean", 1, 0]]);
    expect(pub.text ?? JSON.stringify(pub.json)).not.toMatch(/opencode|quotes someone|Different event/);
    const audit = await req("GET", "/api/v1/admin/audit?action=review.decided", { key: keys.admin });
    expect(audit.json.items).toHaveLength(3);
  });

  it("takes the decision back when the change fails", async () => {
    const { req, keys, store } = await createSandbox();
    const group = (await req("GET", `${PATH}?kind=grouping`, { key: keys.admin })).json.items[0];
    const original = store.upsertStoriesAndClusters;
    store.upsertStoriesAndClusters = async () => { throw new Error("database is down"); };
    const failed = await req("POST", decidePath(group.itemId), { key: keys.admin, body: { decision: "overturn", callKey: group.callKey, reason: "Different event" } });
    expect(failed.status).toBe(500);
    store.upsertStoriesAndClusters = original;
    expect(await store.listReviewDecisions()).toEqual([]);
  });
});

describe("review decisions table", () => {
  it("keeps one decision per call", async () => {
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    const db = new DatabaseSync(":memory:");
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
    const d1 = {
      prepare(query: string) {
        let params: unknown[] = [];
        const stmt = {
          bind(...args: unknown[]) { params = args; return stmt; },
          async first() { return db.prepare(query).get(...(params as never[])) ?? null; },
          async all() { return { results: db.prepare(query).all(...(params as never[])) }; },
          async run() { return { success: true, meta: { changes: Number(db.prepare(query).run(...(params as never[])).changes) } }; },
        };
        return stmt;
      },
    } as unknown as D1Like;
    const store = new D1Store(d1, SOURCE_REGISTRY_SEED);
    const rec: ReviewDecisionRecord = { decisionId: "rd_1", itemId: "lean:cl_1", callKey: "call_1", kind: "lean", scorer: "lean-scorer", clusterId: "cl_1", storyId: "st_1", decision: "overturn", reason: "Quoted words", call: "Framing leans left (-40)", correction: { label: "unclear" }, reviewer: "editor", decidedAt: "2026-12-28T12:00:00.000Z" };
    expect(await store.saveReviewDecision(rec)).toBe(true);
    expect(await store.saveReviewDecision({ ...rec, decisionId: "rd_2" })).toBe(false);
    expect(await store.listReviewDecisions()).toEqual([rec]);
    await store.deleteReviewDecision("rd_1");
    expect(await store.saveReviewDecision({ ...rec, decisionId: "rd_2" })).toBe(true);
  });
});
