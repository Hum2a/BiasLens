import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AgentProfileCard } from "@biaslens/shared";
import { AgentCard, overturnText } from "../src/agentCards";

const card: AgentProfileCard = { id: "safety-scorer", name: "Safety scorer", kind: "automatic", role: "Flags stories.", covers: "Every headline", status: "paused", pausedReason: "News updates are switched off.", lastWork: null, review: { reviewed: 40, overturned: 6, corrected: 2, overturnRate: 0.15, early: false }, actor: "BiasLens" };

describe("agent cards (PRJ-6000)", () => {
  it("always shows the count behind a rate, and no rate without one", () => {
    expect(overturnText(card)).toBe("A person overturned 6 of the 40 calls they reviewed (15%) and corrected 2.");
    expect(overturnText({ ...card, review: { reviewed: 0, overturned: 0, corrected: 0, overturnRate: null, early: true } })).not.toMatch(/\d/);
    expect(overturnText({ ...card, review: null })).not.toMatch(/\d/);
  });

  it("says when and why a part is paused", () => {
    const html = renderToStaticMarkup(<ul><AgentCard card={card} onShow={() => {}} /></ul>);
    expect(html).toContain("Paused");
    expect(html).toContain("News updates are switched off.");
  });
});
