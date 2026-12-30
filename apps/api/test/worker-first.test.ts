import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createSandbox } from "../src/sandbox";

describe("pages the server makes", () => {
  it("are all sent to the Worker, or the site would show the app in their place", async () => {
    const lists = [...readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8").matchAll(/^run_worker_first = (\[.*\])/gm)].map((m) => JSON.parse(m[1]) as string[]);
    const { app } = await createSandbox();
    const pages = [...new Set(app.routes.filter((r) => r.method === "GET" && r.path !== "*" && r.path !== "/*" && !r.path.startsWith("/api/")).map((r) => r.path))];
    expect(lists.length).toBeGreaterThan(0);
    expect(pages).toContain("/briefing/:id");
    for (const list of lists) expect(pages.filter((p) => !list.some((l) => (l.endsWith("/*") ? p.startsWith(l.slice(0, -1)) : p === l)))).toEqual([]);
  });
});
