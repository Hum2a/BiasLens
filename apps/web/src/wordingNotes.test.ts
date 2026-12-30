import { describe, expect, it } from "vitest";
import { wordingNotes } from "@biaslens/shared";

const plainer = (h: string) => wordingNotes(h).plainer;

describe("Wording notes (PRJ-5951)", () => {
  it("offers a plainer version and keeps the original", () => {
    const n = wordingNotes("Minister slams council and hails a stunning result");
    expect(n.original).toBe("Minister slams council and hails a stunning result");
    expect(n.plainer).toBe("Minister criticises council and praises a result");
    expect(n.notes.map((x) => x.kind)).toEqual(["loaded_verb", "loaded_verb", "loaded_word"]);
    expect(n.notes.every((x) => x.why.length > 10 && n.original.slice(x.start, x.end) === x.original)).toBe(true);
  });
  it("fixes the article and the capital when a word is left out", () => {
    expect(plainer("Shocking attack on ferry")).toBe("Attack on ferry");
    expect(plainer("Police describe a horrific accident")).toBe("Police describe an accident");
  });
  it("never touches quoted words", () => {
    expect(wordingNotes("Leader says plan is ‘a stunning, massive win’").notes).toEqual([]);
    expect(wordingNotes("'He slams the door on us': players' union reacts").notes).toEqual([]);
    expect(plainer("Taiwan hits back at Trump’s ‘shocking remarks’")).toBe("Taiwan responds to Trump’s ‘shocking remarks’");
  });
  it("tells “claims” the verb from claims the noun and claiming a prize", () => {
    expect(plainer("Trump claims Cuba posed a threat")).toBe("Trump says Cuba posed a threat");
    for (const h of ["Detained over espionage claims, couple appeal", "Fishery Lane claims shock 33-1 win", "How to claim a refund", "Bill empowers claims tribunals"]) expect(wordingNotes(h).notes).toEqual([]);
  });
  it("explains a missing actor or speaker without inventing one", () => {
    const n = wordingNotes("Two killed in drone attack, officials say");
    expect(n.plainer).toBeNull();
    expect(n.notes.map((x) => x.kind)).toEqual(["no_actor", "unnamed_source"]);
    expect(wordingNotes("Seven killed in suspected militant attack").notes).toEqual([]);
  });
  it("leaves plain headlines alone", () => {
    for (const h of ["Council approves new cycle lanes", "Door slams shut on rail deal bid", ""]) expect(wordingNotes(h).plainer).toBeNull();
  });
});
