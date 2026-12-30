import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { FeedItem, HealthResponse } from "../src/lib";
import { applyTrust, compareRankings, rankingLink, readRankingLink } from "../src/rankingProfiles";
import { readSourcePrefs } from "../src/sourcePrefs";
import { outletStates, StatusLine, updateNote, type FeedHealth } from "../src/statusStrip";

const item = (id: string, sourceName: string, composite: number, rank: number) => ({ clusterId: id, headline: `Story ${id}`, sourceName, composite, rank }) as FeedItem;
const list = [item("a", "BBC News", 70, 1), item("b", "Metro", 65, 2), item("c", "BBC News", 60, 3)];

describe("ranking links (PRJ-5961)", () => {
  it("carries the preset and weights and nothing else", () => {
    const url = rankingLink("https://x.test", "balanced", { freshness: 0.4, virality: 0.25, memeability: 0, sneaky: 1 });
    expect(url).toBe("https://x.test/?rank=balanced&w=freshness:40,virality:25");
    // A slider at 0 is left out of the link and must come back as 0, not as the preset's own weight.
    expect(readRankingLink(new URL(url).search)).toEqual({ preset: "balanced", weights: { freshness: 0.4, virality: 0.25, memeability: 0, diversity: 0, riskInverse: 0 } });
  });

  it("refuses links that are broken or made up", () => {
    for (const bad of ["", "?rank=balanced", "?rank=nope&w=freshness:40", "?rank=toString&w=freshness:40", "?rank=balanced&w=freshness:900", "?rank=balanced&w=evil:40", "?rank=balanced&w=freshness:0"]) expect(readRankingLink(bad), bad).toBeNull();
  });
});

describe("before and after (PRJ-5963)", () => {
  it("says in words where each story goes", () => {
    const after = [list[2], list[0], item("d", "Metro", 50, 3)];
    const r = compareRankings(list, after);
    expect(r.after.map((m) => m.text)).toEqual(["up 2 from 3", "down 1 from 1", "new to the list"]);
    expect(r.before.map((m) => m.text)).toEqual(["goes to 2", "leaves the list", "goes to 1"]);
    expect(r.changed).toBe(3);
    expect(compareRankings(list, list).changed).toBe(0);
  });
});

describe("outlet trust (PRJ-5964)", () => {
  it("moves stories, says where they were, and leaves the original list alone", () => {
    const out = applyTrust(list, { Metro: 10 });
    expect(out.map((i) => [i.clusterId, i.rank, i.yourTrust])).toEqual([
      ["b", 1, { points: 10, rankBefore: 2 }],
      ["a", 2, { points: 0, rankBefore: 1 }],
      ["c", 3, undefined],
    ]);
    expect(list.map((i) => i.rank)).toEqual([1, 2, 3]);
    expect(applyTrust(list, { "The Sun": -20 })).toBe(list);
  });

  it("keeps labels saved before the slider existed", () => {
    expect(readSourcePrefs((k) => (k === "biaslens_source_trust" ? '{"A":"more","B":"less","C":999,"D":"x","E":0}' : null)).trust).toEqual({ A: 10, B: -10, C: 20 });
  });
});

describe("status line (PRJ-6002)", () => {
  const feed = (sourceId: string, status: string, lastSuccessAt: string | null, enabled = true): FeedHealth => ({ sourceId, sourceName: sourceId.toUpperCase(), enabled, status, lastSuccessAt });
  const now = Date.parse("2026-12-30T09:00:00Z");
  const health = (over: Partial<HealthResponse> = {}) => ({ freshness: { latestFetchedAt: "2026-12-30T06:00:00Z", lagMinutes: 180, stale: false, targetMinutes: 30 }, updates: { hoursUtc: [6], nextAt: "2026-12-30T13:00:00Z", paused: null }, ...over }) as HealthResponse;

  it("names the outlets that are missing, and only those", () => {
    const outlets = outletStates([
      feed("bbc", "ok", "2026-12-30T06:00:30Z"),
      feed("gdelt", "auto_disabled", null),
      feed("metro", "stale", "2026-12-29T03:30:00Z"),
      feed("nasa", "pending", null),
      feed("rnz", "disabled", "2026-12-29T03:30:00Z", false),
    ]);
    expect(outlets.map((o) => [o.name, o.problem])).toEqual([
      ["GDELT", "switched off after repeated failures"],
      ["METRO", "missed the last update"],
      ["BBC", null],
      ["NASA", null],
    ]);
    expect(renderToStaticMarkup(<StatusLine health={health()} outlets={outlets} nowMs={now} />)).toMatch(/updated 3h ago · missing: GDELT, METRO · next /);
  });

  it("does not blame outlets when the update itself was skipped", () => {
    expect(outletStates([feed("bbc", "stale", "2026-12-29T20:00:30Z"), feed("npr", "stale", "2026-12-29T20:00:40Z")]).every((o) => o.problem === null)).toBe(true);
  });

  it("says why updates are paused", () => {
    expect(updateNote({ hoursUtc: [6], nextAt: "2026-12-31T06:00:00Z", paused: "daily_limit" })).toContain("today's free allowance is used up. The next one is due");
    expect(renderToStaticMarkup(<StatusLine health={health({ updates: { hoursUtc: [6], nextAt: null, paused: "switched_off" } })} outlets={[]} nowMs={now} />)).toContain("updates paused");
  });
});
