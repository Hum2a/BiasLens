/**
 * Statements that something is not so, turned back into the thing they reject (PRJ-5656).
 * "Minister denies taking bribes" becomes "Minister taking bribes", rejected by the minister. English only.
 */
export interface Denial {
  /** The rejected statement, put positively. */
  text: string;
  /** Who rejects it, or null when the outlet itself does. */
  by: string | null;
}

const CLAIM_NOUN = "(?:claims?|reports?|allegations?|accusations?|rumou?rs?|suggestions?)";
const DENIES = new RegExp(`^(.{2,60}?)\\s+(?:has |have |had |strongly |flatly |again )*(?:(?:den(?:ies|ied|y))(?:\\s+(?:the\\s+)?${CLAIM_NOUN})?|(?:reject|dismiss|refute|dispute)(?:s|es|ed|d)?\\s+(?:the\\s+|online\\s+)?${CLAIM_NOUN})\\s+(?:that\\s+|of\\s+)?(.+)$`, "i");
const NO_EVIDENCE = new RegExp(`^(?:(.{2,60}?)\\s+(?:finds?|found|sees?|says?|said)\\s+)?(?:there (?:is|was)\\s+)?no (?:evidence|proof)\\s+(?:that\\s+|for claims (?:that )?)?(.+)$`, "i");
const FALSE_FIRST = new RegExp(`^(?:fact.?check:\\s*)?(?:false|fake|bogus|baseless|debunked|untrue|unfounded)\\s+${CLAIM_NOUN}\\s+(?:that\\s+|of\\s+)?(.+)$`, "i");
const FALSE_LAST = new RegExp(`^(?:the\\s+)?${CLAIM_NOUN}\\s+(?:that\\s+|of\\s+)?(.+?)\\s+(?:is|are|was|were)\\s+(?:not true|untrue|false|fake|baseless|unfounded)\\b`, "i");
const TRAILING = /,\s+(?:(?:says?|said|finds?|found)\s+(.{2,50})|(.{2,50}?)\s+(?:says?|said|finds?|found))$/i;
const PRONOUN = /^(?:it|he|she|they)\s+/i;

export function denials(text: string): Denial[] {
  const out: Denial[] = [];
  for (const raw of text.split(/(?<=[.!?])\s+|;\s+|\s+[–—]\s+/)) {
    let sentence = raw.replace(/[.!?]+$/, "").trim();
    if (!sentence || sentence.length > 300) continue;
    let by: string | null = null;
    const tail = sentence.match(TRAILING);
    if (tail) {
      by = (tail[1] ?? tail[2])!;
      sentence = sentence.slice(0, tail.index);
    }
    const denies = sentence.match(DENIES);
    if (denies) {
      const who = denies[1]!.trim();
      let rest = denies[2]!.trim();
      if (PRONOUN.test(rest)) rest = rest.replace(PRONOUN, `${who} `);
      else if (/^[a-z]+ing\b/.test(rest)) rest = `${who} ${rest}`;
      out.push({ text: rest, by: who });
      continue;
    }
    const none = sentence.match(NO_EVIDENCE);
    if (none) {
      out.push({ text: none[2]!, by: none[1]?.trim() ?? by });
      continue;
    }
    const wrong = sentence.match(FALSE_FIRST) ?? sentence.match(FALSE_LAST);
    if (wrong) out.push({ text: wrong[1]!, by });
  }
  return out;
}
