import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OFFICIAL_SERIES, checkOfficialFigures, mergeOfficialSeries, parseOnsSeries, type OfficialData, type OfficialSeriesId } from "../src";

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../../fixtures/evals/${f}`, import.meta.url), "utf8"));
const files = read("ons-series.json").files;
const ids = Object.keys(OFFICIAL_SERIES) as OfficialSeriesId[];
const data: OfficialData = { series: Object.fromEntries(ids.map((id) => [id, mergeOfficialSeries(undefined, id, OFFICIAL_SERIES[id].paths.map((p) => parseOnsSeries(id, files[p])), "2026-12-30T13:00:00.000Z")])) };

describe("official figures (PRJ-5666)", () => {
  it("gives the labelled answer for every line", () => {
    const wrong = read("official-data.json").cases.flatMap((c: any) => {
      const got = checkOfficialFigures({ title: c.title, publishedAt: c.at, region: c.region }, data);
      return (got[0]?.status ?? null) === c.expect ? [] : [{ title: c.title, want: c.expect, got: got[0] ?? null }];
    });
    expect(wrong).toEqual([]);
  });

  it("uses the figure known on the day, and keeps both after a revision", () => {
    const q3 = data.series.gdp_quarter!.values.filter((v) => v.period === "2026-09");
    expect(q3.map((v) => [v.value, v.published.slice(0, 10)])).toEqual([[0.7, "2026-11-12"], [0.6, "2026-12-22"]]);
    const again = mergeOfficialSeries(data.series.gdp_quarter, "gdp_quarter", OFFICIAL_SERIES.gdp_quarter.paths.map((p) => parseOnsSeries("gdp_quarter", files[p])), "2026-12-31T13:00:00.000Z");
    expect(again.values).toEqual(data.series.gdp_quarter!.values);
  });

  it("files unemployment under the last of its three months, across a new year", () => {
    expect(data.series.unemployment!.values.at(-1)).toMatchObject({ period: "2026-10", value: 4.7 });
    expect(parseOnsSeries("unemployment", { months: [{ date: "2026 DEC", value: "4.8", updateDate: "2027-03-16T00:00:00.000Z" }] }).values[0]!.period).toBe("2027-01");
  });

  it("says unverified, never mismatch, when it has no data", () => {
    const [c] = checkOfficialFigures({ title: "UK inflation jumps to 9.9%", publishedAt: "2026-12-20T09:00:00Z", region: "GB" }, { series: {} });
    expect(c).toMatchObject({ status: "unverified", official: null });
  });

  it("refuses a file in an unexpected form", () => {
    for (const bad of [null, {}, { months: [] }, { months: [{ date: "2026 NOV", value: "", updateDate: "2026-12-16" }] }, { months: [{ date: "Nov 26", value: "3.6", updateDate: "2026-12-16" }] }]) expect(() => parseOnsSeries("cpi", bad)).toThrow();
  });
});
