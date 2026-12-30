import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkImpersonation, memeDisclosure } from "../src/index";

const { cases } = JSON.parse(readFileSync(new URL("../../../fixtures/evals/impersonation.json", import.meta.url), "utf8")) as { cases: { text: string; source?: string; depiction?: object; codes: string[] }[] };

describe("impersonation checks (PRJ-6186)", () => {
  it.each(cases)("$text", ({ text, source, depiction, codes }) => {
    expect(checkImpersonation(text, { sourceTexts: source ? [source] : [], depiction }).map((i) => i.code)).toEqual(codes);
  });

  it("gives every exported meme a label", () => {
    expect(memeDisclosure("Satire: the King quits").label).toBe("Satire. These words are made up.");
    expect(memeDisclosure("One lettuce", { aiGenerated: true })).toMatchObject({ satire: false, aiGenerated: true, label: "Meme. Not a news report. Made with AI." });
  });
});
