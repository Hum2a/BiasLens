import { describe, expect, it } from "vitest";
import { findMemeSpikes, shouldRaise, templateRisks, type MemeSignal, type MemeStep } from "@biaslens/shared";
import { createApp } from "../src/app";
import { makeApiKeyRecord } from "../src/auth";
import { createSandbox } from "../src/sandbox";
import { verifyWebhookSignature } from "../src/webhooks";

const NOW = new Date("2026-12-28T12:30:00.000Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
const signals = (step: MemeStep, minutes: number[], clusterId = "c1"): MemeSignal[] => minutes.map((m) => ({ step, clusterId, at: minutesAgo(m) }));

describe("finding unusual meme activity (PRJ-6208)", () => {
  it("raises a sudden burst, but not a story that is always busy or a slow one", () => {
    expect(findMemeSpikes(signals("posted", [1, 5, 10, 20, 50]), NOW)).toMatchObject([{ level: "warning", reasons: ["5 memes posted in the last hour"] }]);
    expect(findMemeSpikes(signals("posted", [1, 5, 10, 20]), NOW)).toEqual([]);
    const steady = Array.from({ length: 24 * 5 }, (_, i) => i * 12);
    expect(findMemeSpikes(signals("posted", steady), NOW)).toEqual([]);
  });

  it("is urgent when readers report a story whose memes are out", () => {
    expect(findMemeSpikes(signals("reported", [100, 600]), NOW)).toEqual([]);
    expect(findMemeSpikes([...signals("reported", [100, 600]), ...signals("posted", [700])], NOW)).toMatchObject([{ level: "critical", reasons: ["2 reports and 1 meme posted in the last day"] }]);
    expect(findMemeSpikes(signals("reported", [1, 2, 3]), NOW)[0]!.level).toBe("critical");
  });

  it("does not repeat itself for six hours unless it gets worse", () => {
    const [warning] = findMemeSpikes(signals("posted", [1, 2, 3, 4, 5]), NOW);
    const critical = { ...warning!, level: "critical" as const };
    expect(shouldRaise(warning!, null, NOW)).toBe(true);
    expect(shouldRaise(warning!, { at: minutesAgo(60), level: "warning" }, NOW)).toBe(false);
    expect(shouldRaise(critical, { at: minutesAgo(60), level: "warning" }, NOW)).toBe(true);
    expect(shouldRaise(critical, { at: minutesAgo(60), level: "critical" }, NOW)).toBe(false);
    expect(shouldRaise(warning!, { at: minutesAgo(361), level: "critical" }, NOW)).toBe(true);
  });

  it("scores templates by what reviewers withheld, and says when there are too few", () => {
    const m = (templateId: string, moderationStatus: string, n: number, clusterId = "c1") => Array.from({ length: n }, () => ({ templateId, moderationStatus, clusterId }));
    const r = templateRisks([...m("bad", "approved", 5), ...m("bad", "rejected", 5), ...m("fine", "approved", 20), ...m("one-off", "approved", 9), ...m("one-off", "quarantined", 1), ...m("new", "rejected", 3), ...m("reported", "approved", 10, "c2")], new Set(["c2"]));
    expect(r.map((t) => [t.templateId, t.risk, t.level])).toEqual([["bad", 35, "high"], ["reported", 35, "high"], ["one-off", 8, "low"], ["fine", 1, "low"], ["new", null, "too_few"]]);
  });
});

describe("telling reviewers", () => {
  const setup = async (o: { status?: number; background?: boolean } = {}) => {
    const box = await createSandbox({ now: () => NOW });
    const calls: { body: any; raw: string; headers: Headers }[] = [];
    const work: Promise<unknown>[] = [];
    const mod = await makeApiKeyRecord({ agent: "mod-one", scopes: ["moderate", "subscriptions:write"] });
    const meme = await makeApiKeyRecord({ agent: "poster", scopes: ["stories:read", "handoff:write", "feedback:write", "subscriptions:write"] });
    for (const k of [mod, meme]) await box.store.saveApiKey(k.record);
    let status = 200;
    const app = createApp({ store: box.store, env: { RATE_LIMIT_DISABLED: "1" }, now: () => NOW, apiKeys: [mod.record, meme.record], resolveHost: async () => ["93.184.216.34"],
      ...(o.background ? { waitUntil: (p: Promise<unknown>) => void work.push(p) } : {}),
      fetchImpl: async (_url: string, init?: RequestInit) => { calls.push({ body: JSON.parse(String(init?.body)), raw: String(init?.body), headers: new Headers(init?.headers) }); return new Response("ok", { status }); } });
    const call = async (method: string, path: string, key: string | null, body?: unknown) => {
      const res = await app.request(`/api/v1/${path}`, { method, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, json: (await res.json()) as any };
    };
    const hook = async (key: string) => (await call("POST", "subscriptions", key, { url: "https://hooks.example.com/in", filters: {} })).json;
    const sub = await hook(mod.plaintext!);
    await hook(meme.plaintext!);
    calls.length = 0;
    status = o.status ?? 200;
    const story = (await box.store.listStories({})).find((s) => s.clusterId)!;
    const post = (n: number) => call("POST", "meme-outcomes", meme.plaintext!, { storyId: story.id, state: "posted", postedUrl: `https://example.com/p/${n}` });
    return { ...box, call, post, story, calls, work, sub, mod: mod.plaintext!, meme: meme.plaintext! };
  };
  const spikes = <T extends { body: any }>(calls: T[]) => calls.filter((c) => c.body.type === "meme.spike");

  it("reaches a reviewer in the same request that crosses the line, once, and nobody else", async () => {
    const t = await setup();
    for (let i = 0; i < 4; i++) expect((await t.post(i)).status).toBe(201);
    expect(spikes(t.calls)).toHaveLength(0);
    const started = Date.now();
    await t.post(4);
    expect(Date.now() - started).toBeLessThan(15 * 60_000);
    const [alert, ...more] = spikes(t.calls);
    expect(more).toHaveLength(0);
    expect(alert!.body).toMatchObject({ agent: "mod-one", data: { clusterId: t.story.clusterId, level: "warning", reasons: ["5 memes posted in the last hour"] } });
    expect(await verifyWebhookSignature(t.sub.signingSecret, alert!.headers.get("BiasLens-Signature")!, alert!.raw, NOW.getTime() / 1000)).toBe(true);
    await t.post(5);
    expect(spikes(t.calls)).toHaveLength(1);
  });

  it("counts a post once, however often its results are sent", async () => {
    const t = await setup();
    for (let i = 0; i < 8; i++) await t.call("POST", "meme-outcomes", t.meme, { storyId: t.story.id, state: "posted", postedUrl: "https://example.com/p/1", note: `reading ${i}` });
    expect(spikes(t.calls)).toHaveLength(0);
  });

  it("raises it again when readers start reporting, with no names or notes in the message", async () => {
    const t = await setup();
    for (let i = 0; i < 5; i++) await t.post(i);
    const reasons = Object.keys((await import("@biaslens/shared")).REPORT_REASONS);
    for (let i = 0; i < 2; i++) expect((await t.call("POST", "reports", null, { storyId: t.story.id, reason: reasons[0], note: "private words" })).status).toBe(201);
    const sent = spikes(t.calls);
    expect(sent.map((c) => c.body.data.level)).toEqual(["warning", "critical"]);
    expect(sent[1]!.raw).not.toMatch(/private words|poster/);
  });

  it("alerts a reviewer as soon as a story is reported as harmful, once per story, without the reader's code or note (PRJ-6218)", async () => {
    const t = await setup();
    const urgent = () => t.calls.filter((c) => c.body.type === "report.urgent");
    const report = (storyId: string, reason: string) => t.call("POST", "reports", null, { storyId, reason, note: "private words" });
    await report(t.story.id, "wrong_facts");
    expect(urgent()).toHaveLength(0);
    const { report: made } = (await report(t.story.id, "harmful")).json;
    expect(urgent()).toHaveLength(1);
    expect(urgent()[0]!.body).toMatchObject({ agent: "mod-one", data: { storyId: t.story.id, reason: "It is harmful or unsafe", reportedAt: NOW.toISOString(), decideBy: "2026-12-29T12:30:00.000Z" } });
    expect(urgent()[0]!.raw).not.toMatch(new RegExp(`private words|${made.reportId}`));
    await report(t.story.id, "harmful");
    expect(urgent()).toHaveLength(1);
    const others = (await t.store.listStories({})).filter((s) => s.clusterId !== t.story.clusterId);
    for (const s of others) await report(s.id, "harmful");
    expect(urgent().length).toBe(Math.min(10, new Set([t.story.clusterId, ...others.map((s) => s.clusterId)]).size));
  });

  it("keeps the report when the reviewer's address is down (PRJ-6218)", async () => {
    const t = await setup({ status: 500, background: true });
    expect((await t.call("POST", "reports", null, { storyId: t.story.id, reason: "harmful" })).status).toBe(201);
    await Promise.all(t.work);
    expect(await t.store.listContentReports("2026-01-01T00:00:00.000Z")).toHaveLength(1);
  });

  it("does not make the reader wait, or fail, when the reviewer's address is down", async () => {
    const t = await setup({ status: 500, background: true });
    for (let i = 0; i < 5; i++) expect((await t.post(i)).status).toBe(201);
    await Promise.all(t.work);
    const watch = (await t.call("GET", "admin/meme-watch", t.mod)).json;
    expect(watch.alerts).toMatchObject([{ clusterId: t.story.clusterId, told: 1 }]);
  });

  it("shows the funnel, spikes with headlines, and templates to reviewers only", async () => {
    const t = await setup();
    for (let i = 0; i < 5; i++) await t.post(i);
    const made = await t.call("POST", "meme-artifacts", t.meme, { storyId: t.story.id, templateId: "headline-remix", caption: "When the story writes itself", licence: { templateLicence: "original", sourceAttribution: "BBC" }, attribution: "BBC", dimensions: { width: 1080, height: 1080 } });
    expect(made.status).toBe(201);
    expect((await t.call("GET", "admin/meme-watch", t.meme)).status).toBe(403);
    const w = (await t.call("GET", "admin/meme-watch", t.mod)).json;
    expect(w).toMatchObject({ funnel: { made: 1, posted: 5, reports: 0, withheld: 0 }, spikes: [{ level: "warning", headline: expect.any(String) }], templates: [{ templateId: "headline-remix", memes: 1, risk: null }], reviewersReached: 1, partial: false });
  });
});
