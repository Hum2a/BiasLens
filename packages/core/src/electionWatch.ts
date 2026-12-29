/**
 * Finds stories that need extra care during an election (PRJ-6185): how, when or where to vote, who won, or whether the
 * vote was fair. It says what a headline is about. It never says the headline is false.
 */
export const ELECTION_WATCH_VERSION = "election-watch-v1";

export type ElectionTopic = "voting_info" | "result" | "integrity";

export interface ElectionNotice {
  version: typeof ELECTION_WATCH_VERSION;
  topic: ElectionTopic;
  label: string;
}

const LABELS: Record<ElectionTopic, string> = {
  voting_info: "Check how, when and where to vote with the official source.",
  result: "Results are only final once officially declared. Check the official source.",
  integrity: "Claims about whether a vote was fair need checking. See the official source.",
};

const PUBLIC_VOTE = /\b(elections?|referendum|by-?election|polling|ballots?|votes?|voters?|voting|electoral|electorate|exit polls?)\b/i;
/** Votes that are not public elections. */
const OTHER_VOTE = /\b(strictly|eurovision|love island|i'?m a celebrity|x factor|bafta|oscars?|grammys?|player of the (month|year|season)|shareholders?|board members?|vote of (no )?confidence|(mps|lords|peers|senators|councillors|commons|union members?) (to )?vote)\b/i;

const VOTING_INFO = [
  /\b(polling|election|voting) (day|date|hours?|times?)\b/i,
  /\bpolling (stations?|places?)\b/i,
  /\b(voter|photo) id\b/i,
  /\b(postal|proxy|absentee|mail-?in|early|online|text|phone) (vote|votes|voting|ballots?)\b/i,
  /\b(vot(e|es|ing)|ballots?) (by|via) (post|text|phone|mail|email|proxy|sms)\b|\bvote online\b/i,
  /\b(register|registration|deadline|eligible|turned away|how|where|when)\b.{0,30}\b(to vote|voters?|voting)\b/i,
  /\bvot(e|er|ing)\b.{0,30}\b(registration|deadline)\b/i,
  /\b(elections?|votes?|polls?|voting|referendum)\b.{0,30}\b(moved|postponed|cancelled|canceled|delayed|extended|rescheduled)\b/i,
];
const INTEGRITY = [
  /\b(election|vote|votes|ballots?|voter)\b.{0,25}\b(rigg(ed|ing)|stolen|fraud|tamper(ed|ing)|suppression|hacked)\b/i,
  /\b(rigged|stolen|fraudulent|fake)\b.{0,15}\b(election|votes?|ballots?|referendum)\b/i,
];
const RESULT = [
  /\b(wins?|won|loses?|lost|victory|landslide|defeats?|concedes?|declared (the )?winner|holds? (the )?seat|gains? (the )?seat|exit polls?|results?)\b/i,
];

export function assessElectionStory(input: { title: string; excerpt?: string | null }): ElectionNotice | null {
  const text = `${input.title}. ${input.excerpt ?? ""}`;
  if (!PUBLIC_VOTE.test(text) || OTHER_VOTE.test(text)) return null;
  const has = (rules: RegExp[], t = text) => rules.some((r) => r.test(t));
  // Result words such as "wins" are common, so they count only when the headline itself is about an election.
  const electionHeadline = /\b(elections?|referendum|by-?election|electoral|exit polls?)\b/i.test(input.title);
  const topic: ElectionTopic | null = has(VOTING_INFO) ? "voting_info" : has(INTEGRITY) ? "integrity" : electionHeadline && has(RESULT, input.title) ? "result" : null;
  return topic ? { version: ELECTION_WATCH_VERSION, topic, label: LABELS[topic] } : null;
}
