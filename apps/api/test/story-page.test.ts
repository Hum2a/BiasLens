import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";
import { storyPage } from "../src/source-page";

const index = readFileSync(new URL("../../web/index.html", import.meta.url), "utf8");

describe("link previews (PRJ-5954)", () => {
  it("describes the story, escaped, and leaves the app itself alone", () => {
    const html = storyPage(index, { clusterId: "cl_x", headline: 'He said "$& <b>stop</b>"', outletCount: 3, wording: { middle: 0, spread: 50 }, rows: [{ wording: -20 }, { wording: 30 }, { wording: null }] as any });
    expect(html).toContain('<meta property="og:title" content="He said &quot;$&amp; &lt;b&gt;stop&lt;/b&gt;&quot;" />');
    expect(html).toContain('<meta property="og:url" content="https://biaslens.humza.website/story/cl_x" />');
    expect(html).toContain("3 outlets side by side. Headline wording runs from -20 to +30");
    expect(html).toContain('name="robots" content="noindex,follow"');
    expect(html).toContain('<script type="module" src="/src/main.tsx"></script>');
    // Social sites do not show SVG previews.
    expect(html).toContain("/og-card.png");
  });
  it("opens the story in the app when there is no built site to fill in", async () => {
    const { app } = await createSandbox();
    const res = await app.request("/story/cl_x");
    expect([res.status, res.headers.get("location")]).toEqual([302, "/?cluster=cl_x"]);
  });
});
