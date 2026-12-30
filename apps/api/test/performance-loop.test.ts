import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { MEMEABILITY_VERSION, MEMEABILITY_WEIGHTS, SUBSCALES, buildAttributionReport, buildWeightProposal, parsePostPerformanceCsv, type StoredPerformance } from "@biaslens/shared";
import { D1Store } from "../src/d1";
import { createSandbox } from "../src/sandbox";

const NOW = new Date("2026-12-28T12:30:00.000Z");
const FORMATS = ["headline-remix", "expectation-vs-reality", "two-panel", "reaction-caption", "quote-card"];

/** A made-up account whose results follow the effects given, so the right answer is known. */
function account(seed: number, n: number, effect: Partial<Record<(typeof SUBSCALES)[number], number>> = {}, o: { formatOnly?: boolean; viral?: boolean } = {}): StoredPerformance[] {
  let s = seed;
  const u = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const g = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
  return Array.from({ length: n }, (_, i) => {
    const f = Math.floor(u() * FORMATS.length);
    const subscales = Object.fromEntries(SUBSCALES.map((k) => [k, Math.max(0, Math.min(100, 40 + 22 * g() + (o.formatOnly && k === "absurdity" ? f * 12 : 0)))])) as Record<(typeof SUBSCALES)[number], number>;
    let level = Math.log(0.05) + 0.6 * g() + (o.formatOnly ? f * 0.5 : 0) + (o.viral && i === 3 ? 5 : 0);
    for (const k of SUBSCALES) level += ((effect[k] ?? 0) * (subscales[k] - 40)) / 22;
    const reach = Math.round(Math.exp(6.5 + 1.1 * g()));
    const at = Date.UTC(2026, 5, 1) + i * 86_400_000;
    return {
      recordId: `r${i}`, postKey: `p${i}`, platform: "instagram", postedAt: new Date(at).toISOString(), measuredAt: new Date(at + 72 * 3_600_000).toISOString(),
      storyId: `st_${i}`, formatId: FORMATS[f]!, metrics: { reach, likes: Math.round(Math.exp(level) * reach), comments: 0, shares: 0, saves: 0, follows: 0 },
      scores: { subscales, memeability: 50, version: MEMEABILITY_VERSION }, savedAt: new Date(at).toISOString(),
    };
  });
}
const report = (rows: StoredPerformance[]) => buildAttributionReport(rows, NOW);

describe("what meme results say about the scores (PRJ-5830, PRJ-5831)", () => {
  it("finds a real effect and moves that weight a little, keeping the total at 1", () => {
    const r = report(account(9, 150, { relatability: 0.4 }));
    expect(r.effects.find((e) => e.subscale === "relatability")!.verdict).toBe("helps");
    const w = r.suggestion!.weights;
    expect(w.relatability).toBeGreaterThan(MEMEABILITY_WEIGHTS.relatability);
    expect(w.relatability).toBeLessThanOrEqual(MEMEABILITY_WEIGHTS.relatability * 1.2 + 0.001);
    expect(Object.values(w).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(r.heldOut.suggested!).toBeGreaterThan(r.heldOut.current!);
  });

  it("rarely suggests anything when no subscale matters, when only the format does, or after one viral post", () => {
    for (const o of [{}, { formatOnly: true }, { viral: true }]) {
      const wrong = Array.from({ length: 40 }, (_, k) => report(account(1000 + k * 77, 60, {}, o))).filter((r) => r.suggestion).length;
      expect(wrong).toBeLessThanOrEqual(5);
    }
  });

  it("does not let one viral post change the answer", () => {
    const rows = account(9, 150, { relatability: 0.4 });
    const viral = structuredClone(rows);
    viral[3]!.metrics.likes *= 200;
    const [a, b] = [report(rows), report(viral)];
    expect(b.capped).toBeGreaterThan(0);
    for (const [i, e] of a.effects.entries()) expect(Math.abs(e.effect! - b.effects[i]!.effect!)).toBeLessThan(0.1);
  });

  it("does not reward a post only for reaching more people", () => {
    const rows = account(9, 60);
    const wide = structuredClone(rows);
    for (const r of wide) { r.metrics.reach! *= 10; r.metrics.likes *= 10; }
    const [a, b] = [report(rows), report(wide)];
    for (const [i, f] of a.formats.entries()) expect(Math.abs(f.resultPer1000 / b.formats[i]!.resultPer1000 - 1)).toBeLessThan(0.15);
  });

  it("uses one reading per post, near three days old, and leaves out what cannot be compared", () => {
    const [a, b, c, d, e] = account(3, 5) as [StoredPerformance, StoredPerformance, StoredPerformance, StoredPerformance, StoredPerformance];
    const later = (s: StoredPerformance, hours: number) => new Date(Date.parse(s.postedAt) + hours * 3_600_000).toISOString();
    const r = report([
      a, { ...a, recordId: "again", measuredAt: later(a, 200) },
      { ...b, measuredAt: later(b, 5) },
      { ...c, metrics: { ...c.metrics, reach: null } },
      { ...d, scores: null },
      { ...e, formatId: null },
    ]);
    expect(r.posts).toEqual({ stored: 5, used: 0, tooNew: 1, noReach: 1, noScores: 1, noFormat: 1, onlyOneInFormat: 1 });
  });

  it("says why there is no suggestion, and gives the same answer in any order", () => {
    expect(report([]).blockers).toHaveLength(2);
    expect(report(account(5, 30, { relatability: 0.8 }))).toMatchObject({ suggestion: null, blockers: [expect.stringContaining("Needs 40 usable posts, has 30")] });
    const rows = account(9, 80, { relatability: 0.4 });
    expect(report([...rows].reverse())).toEqual(report(rows));
  });
});

describe("saving results and deciding on weights (PRJ-5829, PRJ-5832)", () => {
  const setup = async () => {
    const box = await createSandbox({ now: () => NOW });
    const call = (method: string, path: string, body?: unknown, key = box.keys.admin) => box.req(method, `/api/v1/admin/${path}`, { key, ...(body ? { body } : {}) });
    return { ...box, call };
  };
  const seed = (store: any) => store.addPerformance(account(9, 120, { relatability: 0.4 }));

  it("joins results to the story's scores and saves each measurement once", async () => {
    const { call, store } = await setup();
    const story = (await store.listStories({}))[0]!;
    const row = { postId: "p1", storyId: story.id, formatId: "Two Panel", postedAt: "2026-12-25T12:00:00.000Z", measuredAt: "2026-12-28T12:00:00.000Z", likes: 10, comments: 1, shares: 2, saves: 3, reach: 500, follows: 1 };
    expect((await call("POST", "post-performance/import", { rows: [row] })).json.stored).toBe(false);
    expect(await store.listPerformance(10)).toEqual([]);
    const first = await call("POST", "post-performance/import", { save: true, rows: [row, { ...row, postId: "p2", storyId: "st_gone", formatId: "nope", reach: undefined }] });
    expect(first.json).toMatchObject({ stored: true, saved: { added: 2, alreadyStored: 0, storyNotFound: ["post:unknown:p2"], formatNotKnown: ["post:unknown:p2"], withoutReach: ["post:unknown:p2"] } });
    expect((await call("POST", "post-performance/import", { save: true, rows: [row] })).json.saved).toMatchObject({ added: 0, alreadyStored: 1 });
    const saved = (await store.listPerformance(10)).find((r) => r.postKey.endsWith("p1"))!;
    expect(saved.scores).toMatchObject({ version: MEMEABILITY_VERSION, subscales: { absurdity: expect.any(Number), framingContrast: expect.any(Number) } });
    expect(saved.metrics).toEqual({ reach: 500, likes: 10, comments: 1, shares: 2, saves: 3, follows: 1 });
    expect(JSON.stringify(saved)).not.toContain("opencode");
    expect((await call("GET", "post-performance/report")).json).toMatchObject({ posts: { stored: 2 }, suggestion: null, currentWeights: MEMEABILITY_WEIGHTS });
  });

  it("refuses results from the future, too many at once, bad numbers, and anyone but an admin", async () => {
    const { call, keys } = await setup();
    const row = { postId: "p1", postedAt: "2026-12-25T12:00:00.000Z", measuredAt: "2026-12-29T12:00:00.000Z", likes: 1, comments: 0, shares: 0, saves: 0 };
    expect((await call("POST", "post-performance/import", { save: true, rows: [row] })).status).toBe(400);
    expect((await call("POST", "post-performance/import", { save: true, rows: Array.from({ length: 21 }, (_, i) => ({ ...row, postId: `p${i}`, measuredAt: row.postedAt })) })).status).toBe(400);
    expect((await call("POST", "post-performance/import", { rows: [{ ...row, reach: -1 }] })).json.invalid).toHaveLength(1);
    for (const [m, p] of [["GET", "post-performance/report"], ["GET", "weight-proposals"], ["POST", "weight-proposals"], ["POST", "weight-proposals/x/decide"]] as const) expect((await call(m, p, m === "POST" ? {} : undefined, keys.agent)).status).toBe(403);
  });

  it("puts weights forward only with enough evidence, records one decision, and changes no score", async () => {
    const { call, store, req } = await setup();
    expect((await call("POST", "weight-proposals", {})).json.code).toBe("NOT_ENOUGH_EVIDENCE");
    await seed(store);
    const before = (await req("GET", "/api/v1/stories?limit=20")).json;
    const made = await call("POST", "weight-proposals", {});
    expect(made.status).toBe(201);
    const id = made.json.proposal.proposalId;
    expect((await call("POST", "weight-proposals", {})).json.code).toBe("ALREADY_PROPOSED");
    expect((await call("POST", `weight-proposals/${id}/decide`, { outcome: "approved" })).status).toBe(400);
    const yes = { outcome: "approved", reason: "Relatable posts did better over 120 posts" };
    expect((await call("POST", `weight-proposals/${id}/decide`, yes)).json.proposal).toMatchObject({ status: "approved", decision: { by: "opencode", reason: yes.reason } });
    expect((await call("POST", `weight-proposals/${id}/decide`, { ...yes, outcome: "rejected" })).json.code).toBe("ALREADY_DECIDED");
    expect((await call("POST", "weight-proposals/wp_none/decide", yes)).status).toBe(404);
    expect((await call("GET", "weight-proposals")).json.items).toHaveLength(1);
    const scores = (r: any) => r.items.map((i: any) => [i.id ?? i.story?.id, i.scores ?? i.story?.scores]);
    expect(scores((await req("GET", "/api/v1/stories?limit=20")).json)).toEqual(scores(before));
    expect((await store.listAuditEventsByActions(["weights.proposed", "weights.decided"], 10)).length).toBe(2);
  });

  it("will not approve a proposal made for older weights", async () => {
    const { call, store } = await setup();
    const p = buildWeightProposal({ ...report(account(9, 120, { relatability: 0.4 })), weightsVersion: "memeability-v1" }, "admin", NOW.toISOString())!;
    await store.addWeightProposal(p);
    expect((await call("POST", `weight-proposals/${p.proposalId}/decide`, { outcome: "approved", reason: "Looks right to me" })).json.code).toBe("OUT_OF_DATE");
  });

  it("does the same in the real database", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec(readFileSync(new URL("../../../migrations/0053_meme_performance.sql", import.meta.url), "utf8"));
    const d1 = { prepare: (sql: string) => { const bind = (...v: any[]) => ({ run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...v).changes) } }), first: async () => db.prepare(sql).get(...v) ?? null, all: async () => ({ results: db.prepare(sql).all(...v) }) }); return { bind, ...bind() }; } };
    const store = new D1Store(d1 as any);
    const rows = account(9, 60, { relatability: 0.6 });
    expect(await store.addPerformance(rows.slice(0, 40))).toBe(40);
    expect(await store.addPerformance(rows)).toBe(20);
    expect(await store.listPerformance(100)).toEqual([...rows].reverse());
    const p = buildWeightProposal(report(rows), "admin", NOW.toISOString())!;
    expect([await store.addWeightProposal(p), await store.addWeightProposal(p)]).toEqual([true, false]);
    const decided = { ...p, status: "rejected" as const, decision: { by: "admin", at: NOW.toISOString(), reason: "Too few posts yet" } };
    expect([await store.decideWeightProposal(decided), await store.decideWeightProposal(decided)]).toEqual([true, false]);
    expect(await store.getWeightProposal(p.proposalId)).toEqual(decided);
    expect(await store.listWeightProposals()).toEqual([decided]);
  });

  it("reads reach and follows from a CSV", () => {
    expect(parsePostPerformanceCsv("postId,postedAt,likes,comments,shares,saves,reach,follows\np1,2026-12-25T12:00:00Z,1,2,3,4,900,").rows[0]).toMatchObject({ reach: 900, saves: 4 });
  });
});
