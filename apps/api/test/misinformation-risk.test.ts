import { describe, expect, it } from "vitest";
import { createSandbox, SANDBOX_NOW_ISO } from "../src/sandbox";

const node = (claimReviewed: string, url: string) => ({
  "@context": "https://schema.org", "@type": "ClaimReview", url, claimReviewed, datePublished: "2026-11-20",
  reviewRating: { "@type": "Rating", alternateName: "False", ratingValue: "False" }, author: { "@type": "Organization", name: "Snopes" },
});

async function setup() {
  const sandbox = await createSandbox({ now: () => new Date(SANDBOX_NOW_ISO) });
  const ingest = (claim: string, slug: string) => sandbox.req("POST", "/api/v1/admin/claim-reviews/ingest", { key: sandbox.keys.admin, body: { sourceId: "snopes", payload: node(claim, `https://www.snopes.com/fact-check/${slug}/`) } });
  return { sandbox, ingest };
}

describe("misinformation risk API (PRJ-5662, PRJ-5672)", () => {
  it("explains risk, matches fact-checks and holds back borderline matches", async () => {
    const { sandbox, ingest } = await setup();
    const id = (await sandbox.req("GET", "/api/v1/stories?limit=1")).json.items[0].story.id;
    const story = (await sandbox.store.getStory(id))!;
    await sandbox.store.upsertStoriesAndClusters([{ ...story, title: "Vaccines contain tracking microchips", excerpt: null }], []);
    const before = await sandbox.req("GET", `/api/v1/stories/${id}/misinformation-risk`);
    expect(before.status).toBe(200);
    expect(before.json).toMatchObject({ version: "misinfo-risk-v1", factChecksCompared: 0, factChecks: [], needsReview: [] });
    expect(before.json.note).toContain("No fact-checks are loaded");

    expect((await ingest("Vaccines do not contain tracking microchips", "a")).status).toBe(201);
    const borderline = await sandbox.req("GET", `/api/v1/stories/${id}/misinformation-risk`);
    expect(borderline.json.needsReview).toHaveLength(1);
    expect(borderline.json.score).toBe(before.json.score);
    expect((await sandbox.req("GET", "/api/v1/admin/fact-check-matches")).status).toBe(401);
    expect((await sandbox.req("GET", "/api/v1/admin/fact-check-matches", { key: sandbox.keys.reader })).status).toBe(403);
    const queue = await sandbox.req("GET", "/api/v1/admin/fact-check-matches", { key: sandbox.keys.admin });
    expect(queue.json.items).toMatchObject([{ storyId: id, band: "review" }]);

    await ingest("Vaccines contain tracking microchips", "b");
    const matched = await sandbox.req("GET", `/api/v1/stories/${id}/misinformation-risk`);
    expect(matched.json.band).toBe("high");
    expect(matched.json.factChecks).toMatchObject([{ originalRating: "False", url: "https://www.snopes.com/fact-check/b/" }]);
    const mcp = await sandbox.req("POST", "/api/v1/mcp", { key: sandbox.keys.agent, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "misinformation_risk", arguments: { id } } } });
    expect(mcp.json.result.structuredContent.score).toBe(matched.json.score);
  });

  it("never picks a story whose claim was rated false, and still picks if the check breaks", async () => {
    const { sandbox, ingest } = await setup();
    const pick = () => sandbox.req("POST", "/api/v1/pick", { key: sandbox.keys.agent, body: { preset: "meme-hunt" } });
    const first = await pick();
    expect(first.status).toBe(200);
    const id = first.json.story.id;
    const story = (await sandbox.store.getStory(id))!;
    await sandbox.store.upsertStoriesAndClusters([{ ...story, title: "Vaccines contain tracking microchips" }], []);
    await ingest("Vaccines contain tracking microchips", "b");
    const second = await pick();
    expect(second.json.story?.id).not.toBe(id);

    sandbox.store.listClaimReviews = async () => { throw new Error("store down"); };
    expect((await pick()).status).toBe(200);
  });
});
