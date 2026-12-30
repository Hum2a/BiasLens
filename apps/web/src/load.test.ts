import { afterEach, describe, expect, it, vi } from "vitest";
import { describeQueueCard, mergeQueueBoards, type QueueCard } from "./lib";
import { getJson } from "./load";
import { shareAltText, shareFacts, wrapText } from "./shareCard";

const answer = (status: number, body: string, headers: Record<string, string> = {}) => vi.stubGlobal("fetch", async () => new Response(body, { status, headers: { "X-Request-Id": "req_123456", ...headers } }));
afterEach(() => vi.unstubAllGlobals());

describe("loading (PRJ-6031)", () => {
  it("gives the server's reason, a code and the request it belongs to", async () => {
    answer(404, JSON.stringify({ code: "NOT_FOUND", detail: "Story not found" }));
    await expect(getJson("/x")).rejects.toMatchObject({ message: "Story not found", reference: "NOT_FOUND req_123456" });
  });
  it("says how long to wait, and does not repeat a server error's inner detail", async () => {
    answer(429, JSON.stringify({ code: "RATE_LIMITED", detail: "bucket empty" }), { "Retry-After": "12" });
    await expect(getJson("/x")).rejects.toMatchObject({ message: "Too many requests. Try again in 12 seconds." });
    answer(502, "<html>bad gateway</html>");
    await expect(getJson("/x")).rejects.toMatchObject({ code: "HTTP_502" });
  });
  it("tells being unreachable from being refused", async () => {
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
    await expect(getJson("/x")).rejects.toMatchObject({ code: "UNREACHABLE" });
  });
});

describe("edits in two tabs (PRJ-6031)", () => {
  const card = (clusterId: string, over: Partial<QueueCard> = {}): QueueCard => ({ clusterId, column: "candidate", assignee: "unassigned", postedUrl: null, dropReason: null, addedAt: "t0", updatedAt: "t0", memeability: null, risk: null, ...over });
  it("keeps both tabs' changes to different cards", () => {
    const base = { a: card("a"), b: card("b"), c: card("c") };
    const { board, conflicts } = mergeQueueBoards(base, { a: card("a", { column: "drafting" }), b: base.b }, { ...base, b: card("b", { assignee: "agent" }), d: card("d") });
    expect(conflicts).toEqual([]);
    expect(board.a.column).toBe("drafting");
    expect(board.b.assignee).toBe("agent");
    expect(Object.keys(board).sort()).toEqual(["a", "b", "d"]);
  });
  it("returns both versions when the same card changed in both", () => {
    const mine = card("a", { column: "posted", postedUrl: "https://example.org/p" });
    const theirs = card("a", { column: "dropped", dropReason: "Too sad" });
    const { board, conflicts } = mergeQueueBoards({ a: card("a") }, { a: mine }, { a: theirs });
    expect(board.a).toEqual(theirs);
    expect(conflicts).toEqual([{ clusterId: "a", mine, theirs }]);
    expect([describeQueueCard(mine), describeQueueCard(theirs), describeQueueCard(null)]).toEqual(["Posted, https://example.org/p", "Dropped, Too sad", "Removed"]);
  });
  it("does not treat a filled-in score or the same change as a conflict", () => {
    const base = { a: card("a") };
    expect(mergeQueueBoards(base, { a: card("a", { risk: 10 }) }, { a: card("a", { risk: 20 }) }).conflicts).toEqual([]);
    expect(mergeQueueBoards(base, { a: card("a", { column: "drafting", updatedAt: "t1" }) }, { a: card("a", { column: "drafting", updatedAt: "t2" }) }).conflicts).toEqual([]);
  });
});

describe("share card (PRJ-5954)", () => {
  it("has outlets, range and time in its text", () => {
    const item = { headline: "Talks end", sourceName: "A", scores: { bias: -20 }, bias: { median: 5 }, otherHeadlines: [{ sourceName: "B", bias: 30 }, { sourceName: "B", bias: null }] } as any;
    expect(shareAltText(shareFacts(item, "2026-12-30T08:05:00.000Z"))).toBe('BiasLens card for the headline "Talks end". 2 outlets. Headline wording from −20 to +30, middle +5, where -100 is left and +100 is right. An estimate, made 2026-12-30 08:05 UTC.');
  });
  it("leaves out our own estimate of an outlet", () => {
    const item = { headline: "Talks end", sourceName: "A", scores: { bias: -15, leanBasis: "outlet" }, storyScores: { bias: -15, leanBasis: "outlet" }, otherHeadlines: [{ sourceName: "B", bias: 0, leanBasis: "none" }] } as any;
    expect(shareAltText(shareFacts(item, "2026-12-30T08:05:00.000Z"))).toBe('BiasLens card for the headline "Talks end". 2 outlets. No left or right wording found. Made 2026-12-30 08:05 UTC.');
    item.otherHeadlines.push({ sourceName: "C", bias: 26, leanBasis: "words" });
    expect(shareFacts(item, "x").wording).toEqual({ low: 26, middle: 26, high: 26 });
  });
  it("wraps, and shortens what does not fit", () => {
    const fits = (l: string) => l.length <= 10;
    expect(wrapText("one two three four", fits, 3)).toEqual(["one two", "three four"]);
    expect(wrapText("one two three four five six", fits, 2)).toEqual(["one two", "three fou…"]);
    expect(wrapText("incomprehensibilities", fits, 2)).toEqual(["incompreh…"]);
  });
});
