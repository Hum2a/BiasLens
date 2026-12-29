import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createSandbox, SANDBOX_DEMO_KEYS } from "../src/sandbox";
import { D1Store, type D1Like } from "../src/d1";
import type { AuditEventRecord } from "../src/store";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

async function setup() {
  const sandbox = await createSandbox();
  const { store, app } = sandbox;
  const clusters = (await store.listClusters()).filter((c) => c.lifecycle !== "takedown" && c.lifecycle !== "quarantined");
  const add = (e: Partial<AuditEventRecord>) =>
    store.addAuditEvent({ ts: "2026-12-29T10:00:00.000Z", actor: "scout", action: "claim.create", targetType: "story", targetId: clusters[0].representativeArticleId, meta: { clusterId: clusters[0].id }, ...e });
  const get = async (q = "") => {
    const res = await app.request(`/api/v1/activity${q}`);
    return { status: res.status, body: (await res.json()) as any };
  };
  return { store, app, clusters, add, get };
}

describe("activity feed (PRJ-5999)", () => {
  it("links every action, labels humans, and combines filters", async () => {
    const { clusters, add, get } = await setup();
    await add({});
    await add({ actor: "picker" });
    await add({ action: "feedback.submit", meta: { storyId: clusters[0].representativeArticleId, reasonCode: "wrong_facts" } });
    await add({ actor: "humza-admin", action: "correction.create", targetType: "cluster", targetId: clusters[0].id, meta: {} });
    await add({ actor: "humza-admin", action: "cluster.merged", targetType: "cluster", targetId: clusters[0].id, meta: { actorType: "rule", score: 0.91 } });

    const { body } = await get("?limit=100");
    expect(body.items.length).toBeGreaterThanOrEqual(5);
    for (const i of body.items) expect(i.target.href).toMatch(/^\/api\/v1\//);
    expect(body.items.find((i: any) => i.action === "corrected").actor).toEqual({ kind: "human", name: "Editor" });
    expect(body.items.find((i: any) => i.confidence?.basis === "merge_score")).toMatchObject({ actor: { kind: "system" }, confidence: { value: 0.91 } });
    expect(body.items.find((i: any) => i.action === "feedback").summary).toBe("Marked this story as having wrong facts");

    const one = (await get("?kind=agent&action=meme_flagged&actor=scout")).body.items;
    expect(one).toHaveLength(1);
    expect(one[0].actor.name).toBe("scout");
    expect((await get("?kind=human&action=meme_flagged")).body.items).toEqual([]);
    expect((await get("?kind=robot")).status).toBe(400);
    expect((await get("?action=key.issue")).status).toBe(400);
  });

  it("never shows private actions, details, editor names or removed stories", async () => {
    const { store, clusters, add, get } = await setup();
    await add({ actor: "humza-admin", action: "key.issue", targetType: "api_key", targetId: "secret-key-id" });
    await add({ action: "constructor", targetId: "secret-proto" });
    await add({ actor: "humza-admin", action: "moderation.decision", targetType: "cluster", targetId: clusters[0].id, requestId: "secret-request", meta: { reason: "secret reason" } });
    await add({ actor: "humza-admin", action: "source.quarantined", targetType: "source", targetId: "secret-unknown-source", meta: { reason: "secret reason" } });
    await add({ actor: "erased_subject" });
    await add({ actor: "scout", targetId: "st_missing", meta: { clusterId: "cl_missing" } });
    const text = JSON.stringify((await get("?limit=100")).body);
    expect(text).toContain("Reviewed this story");
    expect(text).toContain("Deleted agent");
    expect(text).not.toMatch(/secret|humza-admin|erased_subject|cl_missing/);

    await store.upsertStoriesAndClusters([], [{ ...clusters[0], lifecycle: "takedown" }]);
    expect(JSON.stringify((await get("?limit=100")).body)).not.toContain(clusters[0].id);
  });

  it("returns the same data through MCP", async () => {
    const { app, add, get } = await setup();
    await add({});
    const res = await app.request("/api/v1/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${Object.values(SANDBOX_DEMO_KEYS)[0]}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "activity_feed", arguments: { kind: "agent" } } }),
    });
    const text = JSON.stringify(await res.json());
    expect(text).toContain("Reserved this story for a meme");
    expect((await get("?kind=agent")).body.items).toHaveLength(1);
  });

  it("works on the production database with batched lookups and uses the new index", async () => {
    const { store, clusters } = await setup();
    const db = new DatabaseSync(":memory:");
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
    db.exec("PRAGMA foreign_keys = OFF;");
    let queries = 0;
    const d1 = {
      prepare(sql: string) {
        let params: any[] = [];
        const stmt = {
          bind: (...a: any[]) => ((params = a), stmt),
          first: async () => db.prepare(sql).get(...params) ?? null,
          all: async () => (queries++, { results: db.prepare(sql).all(...params) }),
          run: async () => ({ success: true, meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
        };
        return stmt;
      },
      batch: async (list: any[]) => Promise.all(list.map((s) => s.run())),
    } as unknown as D1Like;
    const prod = new D1Store(d1);
    const [a, b] = clusters;
    const stories = (await store.listStories()).filter((s) => s.clusterId === a.id || s.clusterId === b.id);
    await prod.upsertStoriesAndClusters(stories, [a, b]);
    db.prepare("UPDATE story_clusters SET lifecycle = 'takedown' WHERE id = ?").run(b.id);
    await prod.addAuditEvent({ ts: "2026-12-29T10:00:00.000Z", actor: "x", action: "api.call", targetType: "request", targetId: "r", meta: {} });
    await prod.addAuditEvent({ ts: "2026-12-29T10:00:01.000Z", actor: "x", action: "claim.create", targetType: "story", targetId: "s", meta: {} });
    expect((await prod.listAuditEventsByActions(["claim.create", "handoff.create"], 10)).map((e) => e.action)).toEqual(["claim.create"]);

    queries = 0;
    const found = await prod.findActivityStories([a.id, a.representativeArticleId, b.id, b.representativeArticleId]);
    expect(found.map((f) => f.ref).sort()).toEqual([a.id, a.representativeArticleId].sort());
    expect(found[0]).toMatchObject({ clusterId: a.id, storyId: a.representativeArticleId });
    expect(queries).toBe(2);
    const plan = db.prepare("EXPLAIN QUERY PLAN SELECT * FROM audit_events WHERE action IN ('a','b') ORDER BY id DESC LIMIT 5").all() as any[];
    expect(plan.map((p) => p.detail).join()).toContain("idx_audit_action");
  });
});
