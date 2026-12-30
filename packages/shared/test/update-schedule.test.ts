import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lastPlannedUpdate, nextUpdateAt, updatePlan, UPDATE_HOURS_UTC } from "../src/updateSchedule";

const t = (s: string) => new Date(s);

describe("update schedule (PRJ-6002)", () => {
  it("matches the schedule the site really runs on", () => {
    const toml = readFileSync(new URL("../../../apps/api/wrangler.toml", import.meta.url), "utf8");
    expect(toml).toContain(`crons = ["0 ${UPDATE_HOURS_UTC.join(",")} * * *"]`);
  });

  it("finds the updates either side of a moment", () => {
    expect(nextUpdateAt(t("2026-12-30T09:00:00Z")).toISOString()).toBe("2026-12-30T13:00:00.000Z");
    expect(nextUpdateAt(t("2026-12-30T13:00:00Z")).toISOString()).toBe("2026-12-30T20:00:00.000Z");
    expect(nextUpdateAt(t("2026-12-31T21:00:00Z")).toISOString()).toBe("2027-01-01T06:00:00.000Z");
    expect(lastPlannedUpdate(t("2026-12-30T05:59:00Z")).toISOString()).toBe("2026-12-29T20:00:00.000Z");
    expect(lastPlannedUpdate(t("2026-12-30T13:00:00Z")).toISOString()).toBe("2026-12-30T13:00:00.000Z");
  });

  it("says when updates are paused and when they start again", () => {
    const now = t("2026-12-30T09:00:00Z");
    expect(updatePlan(now, { ingestionEnabled: true })).toMatchObject({ paused: null, nextAt: "2026-12-30T13:00:00.000Z" });
    expect(updatePlan(now, { ingestionEnabled: true, gateReasons: ["D1 rows written today (account-wide) 60505 (+reserve 0) >= budget 50000"] })).toMatchObject({ paused: "daily_limit", nextAt: "2026-12-31T06:00:00.000Z" });
    expect(updatePlan(now, { ingestionEnabled: true, gateReasons: ["Neon CU-hours this month 61 >= budget 60"] })).toMatchObject({ paused: "limit", nextAt: null });
    expect(updatePlan(now, { ingestionEnabled: false })).toMatchObject({ paused: "switched_off", nextAt: null });
  });
});
