import { describe, expect, it } from "vitest";
import { parseSuggested, suggestionText } from "../src/suggestSource";

const s = { domain: "a.org", status: "pending" as const, times: 1, createdAt: "", updatedAt: "", reason: null, comment: null, sourceId: null };

describe("suggest an outlet (PRJ-5981)", () => {
  it("says where a suggestion stands, with the reason for a rejection", () => {
    expect(suggestionText(s)).toBe("Waiting for review.");
    expect(suggestionText({ ...s, status: "rejected", reason: "It does not publish news", comment: "It is a shop." })).toBe("Not added. It does not publish news. It is a shop.");
  });
  it("survives broken storage", () => {
    expect(parseSuggested("{")).toEqual([]);
    expect(parseSuggested('["a.org",3]')).toEqual(["a.org"]);
  });
});
