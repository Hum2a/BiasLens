import { describe, expect, it } from "vitest";
import { AtomicClaimSchema } from "@biaslens/shared";
import { attributedSpans, computeBias, extractClaims, isAtomic, usableClaims } from "../src";
import fixture from "../../../fixtures/evals/claims-eval.json";

const PASSIVE = { sourceId: "test-outlet", sourceName: "Test Outlet" };
const cues = (title: string) => computeBias({ title, ...PASSIVE }).signals;

describe("claim extraction (PRJ-5651)", () => {
  it("meets the gate on the labelled fixture", () => {
    let expected = 0, found = 0, matched = 0, attributed = 0;
    const misses: string[] = [];
    for (const c of fixture.cases) {
      const got = extractClaims({ title: c.headline, excerpt: "excerpt" in c ? c.excerpt : null }).claims;
      expected += c.claims.length;
      found += got.length;
      for (const want of c.claims) {
        const hit = got.find((g) => g.subject === want.subject && g.predicate === want.predicate);
        if (!hit) { misses.push(`${c.headline} -> ${got.map((g) => `${g.subject}|${g.predicate}`).join("; ")}`); continue; }
        matched++;
        if (hit.attribution.type === want.type && hit.attribution.speaker === want.speaker && hit.modality === want.modality) attributed++;
        else misses.push(`${c.headline} -> ${JSON.stringify(hit.attribution)} ${hit.modality}`);
      }
    }
    expect(matched / found, misses.join("\n")).toBeGreaterThanOrEqual(0.9);
    expect(matched / expected, misses.join("\n")).toBeGreaterThanOrEqual(0.9);
    expect(attributed / matched, misses.join("\n")).toBeGreaterThanOrEqual(0.95);
  });

  it("returns verbatim, atomic, schema-valid spans with repeatable ids", () => {
    for (const c of fixture.cases) {
      const input = { title: c.headline, excerpt: "excerpt" in c ? c.excerpt : null };
      const first = extractClaims(input);
      expect(extractClaims(input)).toEqual(first);
      for (const claim of first.claims) {
        const text = claim.field === "headline" ? input.title : input.excerpt!;
        expect(text.slice(claim.start, claim.end)).toBe(claim.text);
        expect(AtomicClaimSchema.safeParse(claim).success).toBe(true);
        expect(isAtomic(claim.text)).toBe(true);
      }
    }
  });

  it("quarantines a claim that breaks the schema and keeps the rest", () => {
    const long = `Council approves ${"very ".repeat(100)}long plan`;
    const result = extractClaims({ title: long, excerpt: "The mayor resigned." });
    expect(result.quarantined).toHaveLength(1);
    expect(result.quarantined[0].reasons.join()).toContain("text");
    expect(result.claims.map((c) => c.subject)).toEqual(["The mayor"]);
  });

  it("captures values, time and place, and marks guesses as unusable", () => {
    const [claim] = extractClaims({ title: "Council spent £2 million in London last year" }).claims;
    expect(claim).toMatchObject({ location: "London", time: "last year", modality: "asserted" });
    expect(claim.values[0].canonical).toBe("GBP 2000000");
    const guess = extractClaims({ title: "Teachers strike over pay" });
    expect(guess.claims).toHaveLength(1);
    expect(usableClaims(guess)).toHaveLength(0);
  });

  it("survives odd input", () => {
    for (const title of ["", " ", "???", "‘", "‘’:", ": ", "a", "“".repeat(500), "x ".repeat(5000), "says says says, says says"]) expect(() => extractClaims({ title })).not.toThrow();
  });
});

describe("attribution in bias scoring (PRJ-5652)", () => {
  it("does not treat apostrophes as quotes", () => {
    expect(attributedSpans("Trump's plan can't pass the Senate's vote")).toEqual([]);
  });

  it("counts loaded wording only when it is the outlet's own", () => {
    const own = cues("Millions suffer as ministers slash benefits");
    expect(own.some((s) => s.type === "partisan_cue")).toBe(true);
    for (const title of ["Campaigner: ‘ministers slash benefits’", "Ministers slash benefits, says campaigner", "Campaigner says ministers slash benefits"]) {
      const signals = cues(title);
      expect(signals.filter((s) => s.type === "partisan_cue"), title).toEqual([]);
      expect(signals.some((s) => s.type === "attributed_cue" && s.weight === 0), title).toBe(true);
      expect(computeBias({ title, ...PASSIVE }).score, title).toBe(0);
    }
  });
});
