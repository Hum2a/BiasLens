import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { READER_DATA, deleteReaderData, exportReaderData } from "./readerData";

const box = (values: Record<string, string>) => {
  const m = new Map(Object.entries(values));
  return { m, get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k) };
};

describe("what the browser keeps (PRJ-6057)", () => {
  const listed = READER_DATA.flatMap((d) => d.keys);

  it("lists every key the code uses, once, on the page and in the privacy notice", () => {
    const dir = new URL("./", import.meta.url);
    const used = new Set(readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !/readerData|\.test\./.test(f)).flatMap((f) => readFileSync(new URL(f, dir), "utf8").match(/(?<=["'`])biaslens_[a-z_]+/g) ?? []));
    expect([...used].sort()).toEqual([...listed].sort());
    const notice = readFileSync(new URL("../../../docs/legal/PRIVACY_NOTICE.md", import.meta.url), "utf8");
    expect(listed.filter((k) => !notice.includes(`\`${k}`))).toEqual([]);
  });

  it("exports everything of ours, and nothing else", () => {
    const out = JSON.parse(exportReaderData(box({ biaslens_saved: '["st_1"]', biaslens_theme: "dark", other: "x" }), new Date("2026-12-30T12:00:00Z")));
    expect(out.data).toEqual({ biaslens_saved: ["st_1"], biaslens_theme: "dark" });
  });

  it("deletes everything of ours, old keys too, and leaves other sites' data", () => {
    const b = box({ biaslens_saved: "[]", biaslens_old_thing: "1", other: "x" });
    expect(deleteReaderData(b)).toBe(2);
    expect([...b.m.keys()]).toEqual(["other"]);
  });
});
