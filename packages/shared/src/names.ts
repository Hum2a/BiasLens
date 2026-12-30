/** Names in headlines, by rule and without AI. Used for related stories and for what outlets leave out (PRJ-5949, PRJ-5953). */

const NOT_NAMES = new Set(
  "monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december live watch video analysis opinion voices exclusive breaking update first thing the a an this that these those new in on at after before why how what who when where it he she they we you i but and or for from with as to of is are was were will not no if his her its their our your my all more most just now here there than then can could should would do does did has have had be been being by about into over under up down out off says said say get got one two three pm mp mps prime minister president secretary chancellor senator governor mayor king queen prince princess sir dame lord lady dr mr mrs ms".split(" "),
);

const clean = (w: string) => w.replace(/[’']s?$/u, "").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/**
 * Words that also appear without a capital. "Get" at the start of a headline is not a name when "get" is used elsewhere.
 * Give it as much text as there is to hand.
 */
export function ordinaryWords(texts: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const t of texts) for (const m of t.matchAll(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}\p{N}'’-]*/gu)) out.add(clean(m[0]).toLowerCase());
  return out;
}

/** One place, several names. */
const SAME: Record<string, [key: string, text: string]> = { states: ["us", "US"], usa: ["us", "US"], britain: ["uk", "UK"], kingdom: ["uk", "UK"], nations: ["un", "UN"] };

export interface FoundName {
  /** Lower-case last word, so "Donald Trump" and "Trump" match. */
  key: string;
  text: string;
}

export function findNames(text: string, ordinary: Set<string>): FoundName[] {
  const out = new Map<string, FoundName>();
  let run: string[] = [];
  const end = () => {
    if (run.length && run.length <= 4) {
      const last = run[run.length - 1].toLowerCase();
      const [key, text] = SAME[last] ?? [last, run.join(" ")];
      if (!out.has(key) || out.get(key)!.text.length < text.length) out.set(key, { key, text });
    }
    run = [];
  };
  for (const raw of text.split(/\s+/)) {
    const word = clean(raw.replace(/\b(?:\p{Lu}\.){2,}/gu, (m) => m.replace(/\./g, "")));
    const lower = word.toLowerCase();
    const acronym = /^\p{Lu}{2,6}$/u.test(word);
    const isName = word.length > 1 && /^\p{Lu}/u.test(word) && !NOT_NAMES.has(lower) && (acronym || !ordinary.has(lower));
    if (!isName || /^[\p{Pi}"'(‘“]/u.test(raw)) end();
    if (isName) run.push(word);
    // A possessive, comma, colon or full stop ends a name.
    if (/(?:[’']s?|[^\p{L}\p{N}])$/u.test(raw)) end();
  }
  end();
  return [...out.values()];
}
