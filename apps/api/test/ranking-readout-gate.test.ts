import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRESETS, PRESET_VERSION } from "@biaslens/shared";

const saved = JSON.parse(readFileSync(new URL("../../../docs/ops/ranking-readout.json", import.meta.url), "utf8"));

describe("no ranking change without a fairness readout (PRJ-6209)", () => {
  it("has a saved readout for the presets in the code", () => {
    const how = "A preset changed. Bump PRESET_VERSION, then run: npm run ranking:readout -- --stories stories.json --write (see docs/ops/RANKING_EXPERIMENTS.md)";
    expect(saved.presets, how).toEqual(PRESETS);
    expect(saved.presetVersion, how).toBe(PRESET_VERSION);
    expect(saved.stories).toBeGreaterThan(300);
  });

  it("has a written reason for every limit that was crossed", () => {
    for (const [preset, r] of Object.entries<any>(saved.readouts)) if (r.breaches.length) expect(String(r.accepted ?? "").trim().length, `${preset}: ${r.breaches.join("; ")}. Say in "accepted" who agreed and why`).toBeGreaterThan(30);
  });
});
