import { describe, expect, it } from "vitest";
import { parseReports, reportStatusText, type ReportView } from "./reports";

const open: ReportView = { status: "open", dueAt: "2026-12-29T12:00:00Z", decision: null, appeal: null, canAppeal: false };
const rejected = { outcome: "rejected" as const, reason: "We checked and found no error", note: null };

describe("reader reports", () => {
  it("ignores damaged browser storage", () => {
    expect(parseReports("{oops")).toEqual([]);
    expect(parseReports('[{"id":"rpt_1","headline":"A"},{"id":2},null]')).toEqual([{ id: "rpt_1", headline: "A" }]);
  });

  it("describes every stage in plain words", () => {
    expect(reportStatusText(open)).toMatch(/^Waiting for review\./);
    expect(reportStatusText({ ...open, status: "decided", decision: rejected })).toBe("We did not agree: we checked and found no error.");
    expect(reportStatusText({ ...open, status: "appealed", decision: rejected, appeal: { dueAt: open.dueAt, decision: null } })).toMatch(/A different reviewer/);
    expect(reportStatusText({ ...open, status: "closed", decision: rejected, appeal: { dueAt: open.dueAt, decision: { outcome: "upheld", reason: "We found the error you described", note: "Fixed." } } })).toBe("Appeal decided. We agreed with you: we found the error you described. Fixed.");
  });
});
