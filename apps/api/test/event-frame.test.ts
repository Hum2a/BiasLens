import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EVENT_FRAME_FLOOR, EVENT_FRAME_VERSION, evaluateEventFrames, eventFrame, strikeKey, type EventFrameGold } from "@biaslens/core";
import { createSandbox } from "../src/sandbox";

const gold = JSON.parse(readFileSync(new URL("../../../fixtures/evals/event-frames.json", import.meta.url), "utf8")) as EventFrameGold;
const frame = (title: string, publishedAt = "2026-12-30T09:00:00Z", excerpt?: string) => eventFrame({ title, publishedAt, excerpt });

describe("event frames (PRJ-5633)", () => {
  it("reads type, names and places well enough on labelled headlines", () => {
    const r = evaluateEventFrames(gold.items);
    expect(r.type.share).toBeGreaterThanOrEqual(EVENT_FRAME_FLOOR.type);
    expect(r.who.f1).toBeGreaterThanOrEqual(EVENT_FRAME_FLOOR.who);
    expect(r.where.f1).toBeGreaterThanOrEqual(EVENT_FRAME_FLOOR.where);
  });

  it("reads what, who and where", () => {
    const f = frame("Man charged after Jane Example stabbed in South Korea");
    expect(f.type?.value).toBe("court");
    expect(f.who.map((w) => w.name)).toEqual(["Jane Example"]);
    expect(f.where.map((w) => w.name)).toEqual(["South Korea"]);
    expect(frame("Tell us about it").where).toEqual([]);
    expect(frame("F-16 fighter jets collide", undefined, "Two F-16 jets (US) hit C++ [sic]").type?.value).toBe("accident");
  });

  it("reads dates against the day of publication, across a year end", () => {
    expect(frame("New law starts on 1 January").when).toMatchObject({ date: "2027-01-01", confidence: 0.9 });
    expect(frame("Man in court over Christmas Day murder").when.date).toBe("2026-12-25");
    expect(frame("Storm hit town last night").when.date).toBe("2026-12-29");
    // 30 December 2026 is a Wednesday.
    expect(frame("Two hurt in crash on Monday").when.date).toBe("2026-12-28");
    expect(frame("Strike to begin on Friday").when.date).toBe("2027-01-01");
    expect(frame("Ferry sinks").when).toEqual({ date: "2026-12-30", confidence: 0.5, from: "published" });
  });

  it("gives one key to plain reports of a strike and another to each reaction", () => {
    expect(strikeKey("US strikes Cuba: What we know so far")).toBe("strike:Cuba");
    expect(strikeKey("Why has Trump attacked Cuba and what happens next?")).toBe("strike:Cuba");
    expect(strikeKey("What we know as Israel launches airstrikes on Lebanon")).toBe("strike:Lebanon");
    expect(strikeKey("France condemns Israeli strikes on Lebanon")).toBe("reaction:France:strike:Lebanon");
    expect(strikeKey("World leaders react to Russian attack on Ukraine")).toBe("reaction:world:strike:Ukraine");
  });

  it("gives no key to other strikes or to other events around one", () => {
    for (const t of ["Train strikes on Friday: what we know", "Airlines cancel flights after US strikes on Cuba", "Cubans in Miami celebrate US strikes on Cuba", "Shark attack in Australia", "Heart attack warning in England", "Rail strikes in France", "Nurses strike in England", "Knife attack in London", "Train strikes hit London", "Rubio holds talks after US strikes Cuba"])
      expect(strikeKey(t), t).toBeNull();
  });

  it("is in the evidence answer", async () => {
    const box = await createSandbox();
    const cluster = (await box.store.listClusters())[0]!;
    const res = (await box.req("GET", `/api/v1/clusters/${cluster.id}/evidence`)).json as any;
    expect(res.event.version).toBe(EVENT_FRAME_VERSION);
    expect(res.event.when.date).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(res.event.note).toContain("headline");
  });
});
