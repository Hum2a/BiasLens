/** Whole-word matching for the scoring word lists. Patterns are kept, because building them took most of an update's time. */
const patterns = new Map<string, RegExp>();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Finds the term with no letter or digit on either side, case ignored. Group 1 is the term. `flags` may add "g". */
export function termPattern(term: string, flags: "i" | "gi" = "i"): RegExp {
  const key = `${flags} ${term}`;
  let re = patterns.get(key);
  if (!re) patterns.set(key, (re = new RegExp(`(?:^|[^a-z0-9])(${escape(term)})(?=$|[^a-z0-9])`, flags)));
  re.lastIndex = 0;
  return re;
}

/** True if the text, already in lower case, has the term as a whole word or phrase. */
export function hasWholeTerm(lowerText: string, term: string): boolean {
  const t = term.toLowerCase();
  // Most terms are absent, and this check is far cheaper than the pattern.
  return lowerText.includes(t) && termPattern(t).test(lowerText);
}
