import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ActivityItem } from "@biaslens/shared";
import { ActivityRow } from "./activity";

const item: ActivityItem = {
  id: "1",
  at: "2026-12-29T12:00:00.000Z",
  actor: { kind: "human", name: "Editor" },
  action: "corrected",
  summary: "Recorded a correction to this story",
  target: { type: "cluster", id: "cl_1", label: "Council reopens bridge", href: "/api/v1/stories/cl_1", articleUrl: "https://example.com/bridge" },
  confidence: { value: 0.8, basis: "grouping" },
};

describe("activity feed (PRJ-5999)", () => {
  it("labels humans in words and links the article and the record", () => {
    const html = renderToStaticMarkup(createElement(ActivityRow, { item }));
    expect(html).toContain("Human");
    expect(html).toContain('href="https://example.com/bridge"');
    expect(html).toContain('href="/api/v1/stories/cl_1"');
    expect(html).toContain("80%");
  });
});
