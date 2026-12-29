import { describe, expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

describe("published summaries (PRJ-5646)", () => {
  it("replaces an unsupported summary everywhere and cites the supported one", async () => {
    const sandbox = await createSandbox();
    const { story, cluster } = (await sandbox.req("GET", "/api/v1/stories?limit=1")).json.items[0];
    const read = async () => ({
      list: (await sandbox.req("GET", "/api/v1/stories?limit=50")).json.items.find((i: any) => i.cluster.id === cluster.id).cluster.summary,
      full: (await sandbox.req("GET", `/api/v1/stories/${story.id}?mode=full`)).json,
    });
    const before = await read();
    expect(before.full.groundedSummary).toMatchObject({ version: "grounded-summary-v1", coverage: 1, withheld: [] });
    expect(before.full.groundedSummary.sentences[0].citation.quote).toBe(story.title);

    const stored = (await sandbox.store.getCluster(cluster.id))!;
    await sandbox.store.setClusterSummary!(cluster.id, { summary: "Reuters report: 900 people arrested in Paris", summaryAsOf: stored.summaryAsOf!, summaryVersion: stored.summaryVersion!, summaryMaterialHash: stored.summaryMaterialHash!, summaryStale: false, summaryStaleSince: null });
    expect((await sandbox.store.getCluster(cluster.id))!.summary).toContain("900 people");
    const after = await read();
    expect(after.list).toContain(story.title);
    expect(after.list).not.toContain("900");
    expect(after.full.cluster.summary).toBe(after.list);
    expect(after.full.groundedSummary.coverage).toBe(1);
  });
});
