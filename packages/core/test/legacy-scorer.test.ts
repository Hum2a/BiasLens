import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import golden from "../../../fixtures/legacy/golden.json";
import { legacyBias, legacyContentBias, legacyTone } from "../../../scripts/legacy/scorer";

// The JavaScript VADER misses "not" at the start of a sentence. The Python original does not.
const TONE_DIFFERS = ["tone-negated"];

describe("archived 2025 scorer (PRJ-6132)", () => {
  it.each(golden.scoring)("matches the Python original: $id", (c) => {
    const text = `${c.title} ${c.description}`;
    expect(legacyContentBias(text)).toBeCloseTo(c.expected.contentBias, 9);
    expect(legacyBias(c)).toBe(c.expected.bias);
    const { tone, compound } = legacyTone(text);
    if (TONE_DIFFERS.includes(c.id)) return expect(tone).not.toBe(c.expected.tone);
    expect(tone).toBe(c.expected.tone);
    expect(compound).toBeCloseTo(c.expected.compound, 3);
  });

  it("records that the old parser lost Guardian titles and links", () => {
    const guardian = golden.parsing.find((c) => c.id === "bug-guardian-fields-lost");
    expect(guardian?.expected[0]).toMatchObject({ title: null, url: null });
  });

  it("is not imported by any app or package", () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const sources = ["apps", "packages"].flatMap((dir) =>
      readdirSync(path.join(root, dir)).flatMap((name) => {
        try {
          return readdirSync(path.join(root, dir, name, "src"), { recursive: true, encoding: "utf8" })
            .filter((f) => /\.tsx?$/.test(f))
            .map((f) => path.join(root, dir, name, "src", f));
        } catch {
          return []; // no src folder
        }
      }),
    );
    expect(sources.length).toBeGreaterThan(50);
    expect(sources.filter((f) => readFileSync(f, "utf8").includes("legacy/scorer"))).toEqual([]);
  });
});
