/**
 * Points at the words in a headline that carry a judgement or leave someone out, and offers a plainer
 * version (PRJ-5951). Rules only: no model, no person. Words inside quotation marks are someone's own,
 * so they are never marked or changed. English only.
 */
export const WORDING_NOTES_VERSION = "wording-notes-v1";

export type WordingKind = "loaded_verb" | "loaded_word" | "no_actor" | "unnamed_source";
export interface WordingNote {
  start: number;
  end: number;
  original: string;
  kind: WordingKind;
  /** Null when no plainer wording would be safe: the note only explains. */
  plainer: string | null;
  why: string;
}
export interface WordingNotes {
  version: string;
  original: string;
  /** The original with every suggestion applied, or null when there is none. */
  plainer: string | null;
  notes: WordingNote[];
  by: "rules";
}

const VERB = "A stronger word than “said” or “criticised”. It adds how the writer sees it.";
const DOUBT = "Hints that it may not be true. “Says” leaves that to you.";
const CONCEDE = "Suggests guilt or reluctance. “Says” leaves that to you.";
const JUDGE = "The writer's judgement, not a fact about the event.";

type Rule = { find: RegExp; kind: WordingKind; plainer: string | null; why: string };
/** `find` marks the phrase itself in group 1 when it needs context on either side. */
const RULES: Rule[] = [
  { find: /\b(slams(?! (?:shut|into|on|against|down)\b)|blasts(?= (?:[A-Z]|as\b))|tears into|hits out at|lashes out at|rips into)\b/g, kind: "loaded_verb", plainer: "criticises", why: VERB },
  { find: /\b((?:slammed|blasted)(?= (?:as|for|over|by)\b|$)|lashed out at|hit out at|tore into)/g, kind: "loaded_verb", plainer: "criticised", why: VERB },
  { find: /\b(hits back at)\b/g, kind: "loaded_verb", plainer: "responds to", why: VERB },
  { find: /\b(hits back)\b(?! at\b)/g, kind: "loaded_verb", plainer: "responds", why: VERB },
  { find: /\b(hit back at)\b/g, kind: "loaded_verb", plainer: "responded to", why: VERB },
  { find: /\b(vows to)\b/g, kind: "loaded_verb", plainer: "promises to", why: VERB },
  { find: /\b(vowed to)\b/g, kind: "loaded_verb", plainer: "promised to", why: VERB },
  { find: /\b(hails)\b/g, kind: "loaded_verb", plainer: "praises", why: "Approving. “Praises” says the same with less ceremony." },
  { find: /\b(touts)\b/g, kind: "loaded_verb", plainer: "promotes", why: VERB },
  { find: /(?<=[a-z] )(admits)\b(?! (?:to|on)\b)/g, kind: "loaded_verb", plainer: "says", why: CONCEDE },
  { find: /(?<=[a-z] )(insists)\b(?! (?:to|on)\b)/g, kind: "loaded_verb", plainer: "says", why: DOUBT },
  { find: /(?<=[A-Z][\w’'-]* )(claims)(?= (?:[A-Z]|[‘“'"]|(?:he|she|it|they|the|that)\b))/g, kind: "loaded_verb", plainer: "says", why: DOUBT },
  { find: /(?<=champion |minister |leader |president |spokesman |spokeswoman |chief |boss )(claims)(?= (?:[A-Z]|[‘“'"]))/g, kind: "loaded_verb", plainer: "says", why: DOUBT },
  { find: /\b(branded)(?= [‘“'"])/g, kind: "loaded_verb", plainer: "called", why: VERB },
  { find: /\b(war of words)\b/gi, kind: "loaded_word", plainer: "argument", why: "A battle image for people disagreeing." },
  { find: /\b((?:travel|flight|airport|rail) chaos)\b/gi, kind: "loaded_word", plainer: "$disruption", why: "“Chaos” could mean anything from delays to a full stop." },
  { find: /(?<=[’']s )(regime)\b/g, kind: "loaded_word", plainer: "government", why: "Usually kept for governments the writer disapproves of." },
  { find: /\b(massive)\b(?= [a-z])/gi, kind: "loaded_word", plainer: "large", why: "Gives a feeling of size without a number." },
  { find: /\b((?:an? )?(?:shocking|stunning|savage|horrifying|horrific|controversial|humiliating|sensational|jaw-dropping|so-called) )(?=[A-Za-z0-9])(?!(?:and|or|but|as|to|for|in|on|at|by|that)\b)/gi, kind: "loaded_word", plainer: "$drop", why: JUDGE },
  { find: /\b(killed|shot dead|shot|injured|wounded)\b(?=[^.;:]*? in (?:(?!suspected|militant|police|army|rebel|terrorist)[a-z]+ ){0,2}(?:strikes?|airstrikes?|shootings?|attacks?|raids?|shelling|bombings?)\b)/g, kind: "no_actor", plainer: null, why: "Says what happened to people, not who did it. The outlet may not have known yet." },
  { find: /\b((?:sources|insiders|critics|experts|observers|analysts|officials) (?:say|says|said|warn|claim|fear))\b/gi, kind: "unnamed_source", plainer: null, why: "Does not say which people. The article may name them." },
  { find: /\b(reportedly|allegedly)\b/gi, kind: "unnamed_source", plainer: null, why: "Passes on a claim without saying whose it is. This can be the careful choice when nothing is proven." },
];

/** Marks every character inside quotation marks. An apostrophe within or after a word does not open a quotation. */
function quotedMask(text: string): boolean[] {
  const mask = new Array<boolean>(text.length).fill(false);
  for (const re of [/“[^”]*(?:”|$)/g, /"[^"]*(?:"|$)/g, /(?<![\p{L}\p{N}])‘.*?(?:’(?![\p{L}\p{N}])|$)/gu, /(?<![\p{L}\p{N}])'.*?(?:'(?![\p{L}\p{N}])|$)/gu])
    for (const m of text.matchAll(re)) mask.fill(true, m.index, m.index + m[0].length);
  return mask;
}

const matchCase = (word: string, like: string) => (/^[A-Z]/.test(like) && word ? word[0]!.toUpperCase() + word.slice(1) : word);

export function wordingNotes(headline: string): WordingNotes {
  const quoted = quotedMask(headline);
  const notes: WordingNote[] = [];
  for (const rule of RULES)
    for (const m of headline.matchAll(rule.find)) {
      const raw = m[1]!;
      const start = m.index + m[0].indexOf(raw);
      const end = start + raw.trimEnd().length;
      if (quoted.slice(start, end).some(Boolean) || notes.some((n) => start < n.end && end > n.start)) continue;
      const original = headline.slice(start, end);
      let plainer = rule.plainer;
      if (plainer === "$disruption") plainer = original.replace(/chaos/i, "disruption");
      else if (plainer === "$drop") {
        const article = /^(an?) /i.exec(original)?.[1];
        const next = headline.slice(end).trimStart();
        plainer = article ? matchCase(/^[aeiou]/i.test(next) ? "an" : "a", article) : "";
      } else if (plainer) plainer = matchCase(plainer, original);
      notes.push({ start, end, original, kind: rule.kind, plainer, why: rule.why });
    }
  notes.sort((a, b) => a.start - b.start);
  let text = "";
  let at = 0;
  for (const n of notes) {
    if (n.plainer === null) continue;
    text += headline.slice(at, n.start) + n.plainer;
    at = n.plainer === "" ? n.end + 1 : n.end;
  }
  text += headline.slice(at);
  const changed = notes.some((n) => n.plainer !== null);
  return { version: WORDING_NOTES_VERSION, original: headline, plainer: changed ? text[0]!.toUpperCase() + text.slice(1) : null, notes, by: "rules" };
}
