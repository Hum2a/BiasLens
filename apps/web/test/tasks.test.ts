import { describe, expect, it } from "vitest";
import { parseGiven, taskText } from "../src/tasks";

describe("tasks on cards (PRJ-6004)", () => {
  it("says who has it and how it is going", () => {
    expect(taskText({ kind: "watch", assignee: null, status: "open" })).toBe("Waiting for any agent: watch this story");
    expect(taskText({ kind: "meme_draft", assignee: "meme-bot", status: "in_progress" })).toBe("meme-bot is working on it: draft a meme");
    expect(taskText({ kind: "research", assignee: "meme-bot", status: "done" })).toBe("meme-bot finished: research this event");
  });
  it("survives broken browser storage", () => {
    for (const raw of [null, "", "{", "{}", '[1,null,"tsk_1"]']) expect(parseGiven(raw)).toEqual(raw?.includes("tsk_1") ? ["tsk_1"] : []);
  });
});
