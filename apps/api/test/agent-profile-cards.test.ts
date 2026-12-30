import { describe, expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

async function setup() {
  const { store, app } = await createSandbox();
  const cluster = (await store.listClusters()).find((c) => c.lifecycle !== "takedown" && c.lifecycle !== "quarantined")!;
  const acted = (actor: string) =>
    store.addAuditEvent({ ts: "2026-12-29T10:00:00.000Z", actor, action: "claim.create", targetType: "story", targetId: cluster.representativeArticleId, meta: { clusterId: cluster.id } });
  const key = (agent: string, revokedAt: string | null) =>
    store.saveApiKey({ id: `k-${agent}`, agent, hash: `h-${agent}`, prefix: `p-${agent}`, scopes: ["read"], revokedAt, profile: { name: agent, owner: "secret-owner", purpose: "secret-purpose", contact: "secret-contact" } as never });
  const decide = (n: number, decision: "approve" | "overturn") =>
    store.saveReviewDecision({ decisionId: `d${n}`, itemId: `i${n}`, callKey: `c${n}`, kind: "safety", scorer: "safety-scorer", clusterId: cluster.id, storyId: cluster.representativeArticleId, decision, reason: null, call: "risky", correction: null, reviewer: "secret-reviewer", decidedAt: "2026-12-29T10:00:00.000Z" });
  const get = async () => (await (await app.request("/api/v1/agents")).json()) as any;
  return { store, acted, key, decide, get };
}

describe("agent profile cards (PRJ-6000)", () => {
  it("gives no overturn rate until a person has reviewed something, then gives it with its count", async () => {
    const { decide, get } = await setup();
    const card = async (id: string) => (await get()).items.find((i: any) => i.id === id);
    expect((await card("safety-scorer")).review).toMatchObject({ reviewed: 0, overturned: 0, overturnRate: null });
    expect((await card("feed-reader")).review).toBeNull();
    for (const n of [1, 2, 3]) await decide(n, "approve");
    await decide(4, "overturn");
    expect((await card("safety-scorer")).review).toMatchObject({ reviewed: 4, overturned: 1, overturnRate: 0.25, early: true });
    expect((await card("lean-scorer")).review.reviewed).toBe(0);
  });

  it("names only agents seen in public, marks one without a working key as paused, and keeps private details private", async () => {
    const { acted, key, get } = await setup();
    await acted("scout");
    await acted("picker");
    await acted("erased_subject");
    await key("scout", "2026-12-29T11:00:00.000Z");
    await key("picker", null);
    await key("quiet-agent", null);
    const body = await get();
    const by = (n: string) => body.items.find((i: any) => i.name === n);
    expect(by("scout")).toMatchObject({ kind: "agent", status: "paused", pausedReason: "Its access was ended." });
    expect(by("picker")).toMatchObject({ status: "active", pausedReason: null });
    expect(by("Deleted agent")).toBeUndefined();
    expect(JSON.stringify(body)).not.toMatch(/secret|quiet-agent|erased_subject/);
  });
});
