/** Names in headlines, by rule and without AI. Used for related stories and for what outlets leave out (PRJ-5949, PRJ-5953). */

const NOT_NAMES = new Set(
  "monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december live watch video analysis opinion voices exclusive breaking update first thing the a an this that these those new in on at after before why how what who when where it he she they we you i but and or for from with as to of is are was were will not no if his her its their our your my all more most just now here there than then can could should would do does did has have had be been being by about into over under up down out off says said say get got one two three pm mp mps prime minister president secretary chancellor senator governor mayor king queen prince princess sir dame lord lady dr mr mrs ms starting confirmed predicted cm lop tv rs".split(" "),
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

/** Names that start or end with an everyday word, so the word rules alone would cut them: "South Africa" is not "Africa". */
const PHRASES = new RegExp(`\\b(?:${[
  "New (?:Zealand|York|Delhi|Jersey|Mexico|Orleans|Hampshire|South Wales|Caledonia|England)",
  "South (?:Africa|Korea|Sudan|Carolina|Dakota|Wales|Australia|Yorkshire|Sydney)",
  "North (?:Korea|Carolina|Dakota|Macedonia|Yorkshire|Wales|London)",
  "West (?:Bengal|Bank|Ham|Virginia|Midlands|Indies|Brom|Yorkshire|Africa)",
  "East (?:Timor|Anglia|Sussex|Yorkshire|London|Africa)",
  "Northern (?:Ireland|Territory)",
  "(?:Man|Manchester) (?:City|United|Utd)",
  "(?:Newcastle|Leeds|West Ham|Sheffield|Hull|Leicester|Norwich) (?:United|City)",
  "World Cup|White House|Supreme Court|High Court|Downing Street|Security Council|European Union|Hong Kong|Sri Lanka|Red Sea|Middle East|Premier League|Champions League|Los Angeles|San Francisco",
].join("|")})\\b`, "g");
const SAME_PHRASE: Record<string, string> = { "man city": "Manchester City", "man utd": "Manchester United", "man united": "Manchester United", "manchester utd": "Manchester United" };

/** Small words inside a name: "Roberto De Zerbi", "Ursula von der Leyen". */
const PARTICLES = new Set("de da di del der den van von la le el al bin ben ibn ten ter dos".split(" "));
const CONTRACTION = /^\p{L}+[’'](?:m|ve|d|ll|re|t)$/iu;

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
    while (run.length && PARTICLES.has(run[run.length - 1].toLowerCase())) run.pop();
    if (run.length && run.length <= 5) {
      const last = run[run.length - 1].toLowerCase();
      const [key, text] = SAME[last] ?? [last, run.join(" ")];
      if (!out.has(key) || out.get(key)!.text.length < text.length) out.set(key, { key, text });
    }
    run = [];
  };
  for (const [phrase] of text.matchAll(PHRASES)) {
    const full = SAME_PHRASE[phrase.toLowerCase()] ?? phrase;
    out.set(full.toLowerCase(), { key: full.toLowerCase(), text: full });
  }
  const words = text.replace(PHRASES, "|").split(/\s+/);
  for (const [i, raw] of words.entries()) {
    const word = clean(raw.replace(/\b(?:\p{Lu}\.){2,}/gu, (m) => m.replace(/\./g, "")));
    const lower = word.toLowerCase();
    const acronym = /^\p{Lu}{2,6}$/u.test(word);
    // "Chelsea XI" and "Liverpool XI" are two teams. "Xi" is a person.
    const isName = word.length > 1 && /^\p{Lu}/u.test(word) && word !== "XI" && !CONTRACTION.test(word) && !NOT_NAMES.has(lower) && (acronym || !ordinary.has(lower));
    if (run.length && PARTICLES.has(lower) && /^\p{L}+$/u.test(raw) && /^\p{L}/u.test(words[i + 1] ?? "") && (/^\p{Lu}/u.test(words[i + 1]!) || PARTICLES.has(words[i + 1]!.toLowerCase()))) {
      run.push(word);
      continue;
    }
    if (!isName || /^[\p{Pi}"'(‘“]/u.test(raw)) end();
    if (isName) run.push(word);
    // A possessive, comma, colon or full stop ends a name.
    if (/(?:[’']s?|[^\p{L}\p{N}])$/u.test(raw)) end();
  }
  end();
  return [...out.values()];
}
