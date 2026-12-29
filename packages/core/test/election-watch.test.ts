import { describe, expect, it } from "vitest";
import { assessElectionStory } from "../src/electionWatch";

const topic = (title: string, excerpt?: string) => assessElectionStory({ title, excerpt })?.topic ?? null;

describe("election watch (PRJ-6185)", () => {
  it.each([
    ["Polling day moved to Friday, viral post claims", "voting_info"],
    ["Voters can now cast ballots by text message, post says", "voting_info"],
    ["Hundreds turned away from polling stations", "voting_info"],
    ["Do you need photo ID to vote?", "voting_info"],
    ["Deadline to register to vote is midnight tonight", "voting_info"],
    ["You can vote online in the election, false message says", "voting_info"],
    ["Local elections postponed in four areas", "voting_info"],
    ["Candidate claims election was rigged", "integrity"],
    ["Losing party says ballots were tampered with", "integrity"],
    ["Labour wins by-election by 200 votes", "result"],
    ["Exit polls point to hung parliament", "result"],
  ])("flags %s", (title, expected) => {
    expect(topic(title)).toBe(expected);
  });

  it.each([
    "Village elects cat as honorary mayor",
    "Strictly voting row as phone vote delayed",
    "MPs vote to back finance bill",
    "Shareholders vote online to approve merger",
    "England win dramatic last-ball cricket final",
    "Chancellor unveils budget with tax changes",
    "Fans vote for player of the month",
    "Union members vote to strike",
    "Party leader sets out election plans for schools",
  ])("leaves %s alone", (title) => {
    expect(topic(title)).toBeNull();
  });
});
