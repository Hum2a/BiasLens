/**
 * What happened, to whom, where and when, read from a headline by rules (PRJ-5633).
 * Accuracy on headlines the rules were not written from is in `docs/ops/EVENT_FRAMES.md` (`npm run eval:event-frames`).
 */
import { EVENT_PLACES } from "./eventPlaces";
import { classifyTopics } from "./topics";

export const EVENT_FRAME_VERSION = "event-frame-v1";

export const EVENT_TYPES = ["attack", "protest", "death", "accident", "court", "crime", "weather", "health", "science", "business", "politics", "sport", "culture", "travel"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface EventFrame {
  version: string;
  type: { value: EventType; confidence: number; from: string } | null;
  /** Someone's view of the event, not the event itself: "UK condemns strikes on Cuba". */
  reaction: boolean;
  who: { name: string; confidence: number }[];
  where: { name: string; confidence: number }[];
  /** The day it happened, or will. `from` is the wording it was read from, or "published" when the headline gives none. */
  when: { date: string; confidence: number; from: string };
}

/** First match wins, so a man charged after a death is a court case, and a strike that kills is an attack. */
const TYPE_WORDS: [EventType, RegExp][] = [
  ["protest", /\b(?:protest(?:s|ers?)?|rall(?:y|ies)|demonstrat(?:ors?|ions?|ed)|riots?|picket|walk(?:s|ed)? out in protest)\b/i],
  ["attack", /\b(?:air ?strikes?|missiles?|bomb(?:ed|ing|s)?|shelling|drone attacks?|military strikes?|precision strikes?|(?:us|u\.s\.|israeli|russian|trump['’]s|saudi) (?:strikes?|attacks?)|(?:strikes?|struck|attack(?:s|ed)?) (?:on |against )?(?:cuba|iran|kyiv|ukraine|gaza|lebanon|syria|yemen|venezuela|russia|israel)|militants?|insurgents?)\b/i],
  ["court", /\b(?:court|trial|judges?|jur(?:y|ors)|sentenced?|jailed|jail time|pleads?|pleaded|convicted|charged with|charges? (?:man|woman|teen)|(?:man|woman|teen(?:ager)?),? (?:\d+,? )?charged|lawsuit|sues?|sued|appeal(?:s|ed)? (?:against|over)|fraud appeal|acquitted|inquest verdict|chargesheets?)\b/i],
  ["crime", /\b(?:murder(?:s|ed|er)?|stabb(?:ed|ing)|sho(?:t|oting)|rape[ds]?|rapist|assault(?:s|ed|ing)?|arrest(?:s|ed)?|robb(?:ed|ery)|burglar\w*|theft|stolen|stole|steal|hack(?:ed|ing|ers?)|cyber ?-?attacks?|smuggl\w+|traffick\w+|fraud|scam|cocaine|kidnap\w*|grooming|killer|police hunt)\b/i],
  ["accident", /\b(?:crash(?:es|ed)?|collid(?:es?|ed)|collision|capsiz\w+|derail\w+|blaze|fire|flames|explosion|blast|collapses? (?:in|at|on)|avalanche|earthquake|rescued?|drown\w*)\b/i],
  ["weather", /\b(?:snow|storms?|flood(?:s|ed|ing)?|heatwave|cold wave|weather|blizzard|hurricane|cyclone|swelters?|polar vortex|ice warning|yellow warning)\b/i],
  ["death", /\b(?:dies|died|death|dead|killed|tributes? paid|funeral of|passes away)\b/i],
  ["sport", /\b(?:\d+-\d+|premier league|champions league|world cup|test match|striker|midfielder|goalkeeper|transfer|half[- ]time|equaliser|referee|line honours|knocked out|quarter-final|semi-final|ryder cup|grand slam|coach|player ratings|innings|wickets?)\b/i],
  ["business", /\b(?:merg(?:es|ed|er)|takeover|administration|administrators|shares|profits?|jobs at risk|stores? to close|settle(?:s|ment)?|recalls?|for sale|on the market)\b/i],
  ["politics", /\b(?:election|by-elections?|parliament|minister|mps?|senate|congress(?:man|woman|ional)?|council(?:s|lors?)?|bill|assembly|party leader|sanctions|treaty|white house|voters?)\b/i],
  ["health", /\b(?:hospitals?|nhs|a&es?|flu|measles|vaccin\w+|outbreak|doctors?|patients?|cancer)\b/i],
  ["travel", /\b(?:flights?|airlines?|airport|trains?|rail(?:way|ways)?|ferr(?:y|ies)|deliveries|motorists)\b/i],
];
const TOPIC_TYPES: Record<string, EventType> = {
  sport: "sport", politics: "politics", world: "politics", business: "business", economy: "business", health: "health", science: "science", space: "science", climate: "weather", weather: "weather",
  entertainment: "culture", culture: "culture", celebrity: "culture", gaming: "culture", anime: "culture", music: "culture", film: "culture", tv: "culture", crime: "crime", travel: "travel", technology: "business", tech: "business",
};

/** A piece that explains, lists or reflects reports no event of its own. */
const NOT_AN_EVENT = /^(?:how (?:to|my|i|we)|why (?:i|we|you)|what (?:my|to)|the \d+|\d+ (?:best|of the|things)|best )|\b(?:quiz|crossword|recipes?|things to do|gift guide|horoscopes?|\| (?:explained|opinion))\b/i;

const REACTION = /\b(?:condemn\w*|react(?:s|ed|ion)?|respon(?:ds?|ded|se)|concern(?:ed)?|calls? for|urges?|urged|criticis\w+|slams?|blasts?|back(?:s|ed|lash)|supports?|welcomes?|praises?|denies|defends?|celebrates?|hails?|refuses? to back|issues? (?:a )?statement|vows?|warns?)\b/i;

/** Words that start a name's run of capitals but are not part of a name. */
const NOT_NAME = new Set(
  `a an the and or but for of in on at to from with by after before over under as is are was were be been has have had will would could should can may might must not no yes
  i we you he she it they my our your his her its their this that these those what why how who when where which new old first last best top next live watch video more most
  man woman men women boy girl teen police officials report reports study survey revealed exclusive opinion analysis explained papers inside plus two three four five six seven eight nine ten
  christmas year day days eve january february march april june july august september october november december monday tuesday wednesday thursday friday saturday sunday
  pm mp cm dem gop mr mrs ms dr sir lord lady king queen president minister prime chancellor secretary judge government party home foreign court high supreme
  could former over around thousands hundreds dozens another any some many all only just now then there here if so than until while during still once every both`.split(/\s+/),
);

const TOKEN = /[\p{L}\p{N}][\p{L}\p{N}'’&.-]*/gu;
const clean = (w: string) => w.replace(/['’]s?$/, "").replace(/[.,]$/, "");

/** Longest place names first, so "South Korea" is not read as "Korea". */
function readPlaces(text: string): { found: Map<string, number>; rest: string } {
  const found = new Map<string, number>();
  let rest = "";
  const tokens = [...text.matchAll(TOKEN)];
  const taken = new Set<number>();
  for (let i = 0; i < tokens.length; i++) {
    for (const size of [3, 2, 1]) {
      const part = tokens.slice(i, i + size);
      if (part.length < size) continue;
      const written = text.slice(part[0]!.index, part.at(-1)!.index! + part.at(-1)![0].length);
      if (!/^\p{Lu}/u.test(written)) continue;
      const place = EVENT_PLACES.get(written.replace(/['’]s?$/, "").toLowerCase()) ?? EVENT_PLACES.get(clean(written).toLowerCase());
      if (!place || (/^us$/i.test(written) && written !== "US")) continue;
      if (!found.has(place)) found.set(place, part[0]!.index!);
      for (let k = 0; k < size; k++) taken.add(i + k);
      i += size - 1;
      break;
    }
  }
  tokens.forEach((t, i) => {
    rest += taken.has(i) ? " | " : text.slice(i ? tokens[i - 1]!.index! + tokens[i - 1]![0].length : 0, t.index! + t[0].length);
  });
  return { found, rest };
}

/** The excerpt has this word with a capital after a lowercase word, so it is a name and not just the start of a sentence. */
function midSentence(word: string, excerpt: string): boolean {
  for (let at = excerpt.indexOf(word); at >= 0; at = excerpt.indexOf(word, at + 1)) {
    if (/\p{Ll} $/u.test(excerpt.slice(Math.max(0, at - 2), at)) && !/^[\p{L}\p{N}]/u.test(excerpt.slice(at + word.length))) return true;
  }
  return false;
}

/** Runs of words with capitals. In a headline where most words have one, capitals say nothing and only acronyms are kept. */
function readNames(text: string, excerpt: string): { name: string; confidence: number }[] {
  const words = [...text.matchAll(TOKEN)].map((m) => m[0]);
  const lettered = words.filter((w) => /^\p{L}/u.test(w) && w.length > 3);
  const titled = lettered.length > 3 && lettered.filter((w) => /^\p{Lu}/u.test(w)).length / lettered.length > 0.75;
  const names = new Map<string, number>();
  // "Labour's Darren Jones" is two names.
  for (const run of text.replace(/['’]s\b/g, " ,").matchAll(/\p{Lu}[\p{L}\p{N}'’&.-]*(?: (?:\p{Lu}[\p{L}\p{N}'’&.-]*|of the|de|van|al))*/gu)) {
    const parts = run[0].split(" ").map(clean);
    while (parts.length && (NOT_NAME.has(parts[0]!.toLowerCase()) || !/^\p{Lu}/u.test(parts[0]!))) parts.shift();
    // Only a lone word is checked at the end: "George Best" is a name.
    while (parts.length > 2 && (NOT_NAME.has(parts.at(-1)!.toLowerCase()) || !/^\p{Lu}/u.test(parts.at(-1)!))) parts.pop();
    if (!parts.length || parts.join(" ") === "AI") continue;
    const acronym = parts.length === 1 && /^\p{Lu}{2,}s?$/u.test(parts[0]!);
    if (titled && !acronym) continue;
    // A single capital word that opens the headline is usually just its first word.
    const opens = !/[\p{L}\p{N}]/u.test(text.slice(0, run.index)) || /[.:!?] ?['‘“"]?$/.test(text.slice(0, run.index));
    if (parts.length === 1 && opens && !acronym && !midSentence(parts[0]!, excerpt)) continue;
    const name = parts.join(" ");
    if (name.length < 2) continue;
    names.set(name, Math.max(names.get(name) ?? 0, parts.length > 1 ? 0.8 : acronym ? 0.7 : 0.6));
  }
  return [...names].slice(0, 6).map(([name, confidence]) => ({ name, confidence }));
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY_MS = 86_400_000;

/** Days named in words are read against the day of publication. "On Friday" means the nearest one, unless the wording looks ahead or back. */
function readDate(text: string, published: Date): EventFrame["when"] {
  const t = text.toLowerCase();
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const at = published.getTime();
  const months = MONTHS.join("|");
  const m = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${months})\\b|\\b(${months}) (\\d{1,2})(?:st|nd|rd|th)?\\b(?!:)`));
  if (m) {
    const [dayOfMonth, month] = [Number(m[1] ?? m[4]), MONTHS.indexOf((m[2] ?? m[3])!)];
    // The year that puts it closest to publication.
    const best = [-1, 0, 1].map((y) => Date.UTC(published.getUTCFullYear() + y, month, dayOfMonth)).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0]!;
    if (dayOfMonth >= 1 && dayOfMonth <= 31) return { date: day(best), confidence: 0.9, from: m[0] };
  }
  const near: [RegExp, number][] = [[/\byesterday\b/, -1], [/\blast night\b/, -1], [/\btomorrow\b/, 1], [/\b(?:today|tonight)\b/, 0]];
  for (const [rx, shift] of near) if (rx.test(t)) return { date: day(at + shift * DAY_MS), confidence: 0.85, from: t.match(rx)![0] };
  const fixed: [RegExp, number, number][] = [[/\bnew year['’]?s eve\b/, 11, 31], [/\bnew year['’]?s day\b/, 0, 1], [/\bchristmas eve\b/, 11, 24], [/\bchristmas day\b/, 11, 25], [/\bboxing day\b/, 11, 26]];
  for (const [rx, month, d] of fixed) {
    if (!rx.test(t)) continue;
    const best = [-1, 0, 1].map((y) => Date.UTC(published.getUTCFullYear() + y, month, d)).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0]!;
    return { date: day(best), confidence: 0.85, from: t.match(rx)![0] };
  }
  const named = t.match(new RegExp(`\\b(?:(next|last|this) )?(${DAYS.join("|")})\\b`));
  if (named) {
    const ahead = (DAYS.indexOf(named[2]!) - published.getUTCDay() + 7) % 7;
    const future = named[1] === "next" || (named[1] !== "last" && /\b(?:will|to|set|from|ahead|due|expected|coming)\b/.test(t));
    return { date: day(at + (future ? ahead : ahead ? ahead - 7 : 0) * DAY_MS), confidence: 0.6, from: named[0] };
  }
  return { date: day(at), confidence: 0.5, from: "published" };
}

/** Leaders whose name in a headline about a strike stands for the country that made it. */
const SPEAKS_FOR: Record<string, string> = { Trump: "US", "Donald Trump": "US", Putin: "Russia", "Vladimir Putin": "Russia", Netanyahu: "Israel", "Benjamin Netanyahu": "Israel" };

/** Words a headline adds around the bare fact of a strike without adding another event. */
const STOCK = new Set(
  `what we know so far why has have had did do does the a an is are was were and or in on of to for from by as at it its he his she her they after with how happened happens happen next might now
  live watch latest update updates news first thing explained explains explain says said say announces announced confirms confirmed breaking map maps mapped where when who pictures video
  launch launches launched order orders ordered carry carries carried out issue issues issued president donald military overnight new precision air strike strikes airstrike airstrikes attack attacks attacked struck hit hits
  bomb bombs bombed bombing missile missiles operation against us uk`.split(/\s+/),
);
const STRIKE = /\b(?:air ?strikes?|strikes?|struck|attack(?:s|ed)?|bomb(?:s|ed|ing)?|missiles?)\b/i;
const MILITARY = /\b(?:air ?strikes?|missiles?|bomb(?:s|ed|ing)?|precision|military|drones?)\b/i;
const LABOUR = /\b(?:trains?|rail|tube|bus|nurses?|doctors?|teachers?|workers?|unions?|walkout|pay|airport|staff|posties|postal|shark|dog|knife|heart|terror|cyber)\b/i;
const REACTS = /\b(?:condemn\w*|react(?:s|ed|ion)?|concern(?:ed)?|calls? for|cannot support|can['’]t support|refuses? to back|issues? (?:a )?statement|expresses|has not seen)\b/i;
/** Other words a headline may use beyond the bare fact and still only report it. */
const SPARE_WORDS = 1;

/**
 * A key two headlines share when both report the same strike and nothing else, or the same country's reaction to it.
 * In a big story the words they share are too common that week for word matching to join them. Null for every other headline.
 */
export function strikeKey(title: string): string | null {
  if (!STRIKE.test(title)) return null;
  const places = [...readPlaces(title).found.keys()];
  const leader = Object.keys(SPEAKS_FOR).find((n) => new RegExp(`\\b${n}\\b`).test(title));
  const attacker = leader ? SPEAKS_FOR[leader]! : null;
  const hit = title.match(/\b(?:(?:air ?)?strikes?|struck|attack(?:s|ed)?|bomb(?:s|ed)?|missiles?)\b(?: (?:on|against|in|at))? ((?:\p{Lu}[\p{L}.]*)(?: \p{Lu}[\p{L}.]*)?)/iu);
  const target = hit ? [...readPlaces(hit[1]!).found.keys()][0] : undefined;
  if (!target || target === attacker) return null;
  // "Shark attack in Australia" and "rail strike in France" are not military strikes.
  if (/ (?:in|at) \p{Lu}[^ ]*(?: \p{Lu}[^ ]*)?$/u.test(hit![0]) && !leader && !MILITARY.test(title)) return null;
  if (LABOUR.test(title)) return null;
  const react = title.match(REACTS);
  if (react) {
    // Whoever is named before the reaction is the one reacting.
    const before = title.slice(0, react.index);
    if (STRIKE.test(before)) return null;
    const by = /\bworld\b/i.test(before) ? "world" : [...readPlaces(before).found.keys()].at(-1);
    return by && by !== target ? `reaction:${by}:strike:${target}` : null;
  }
  if (places.some((p) => p !== target && p !== (attacker ?? "US") && attacker) || places.length > 2) return null;
  const spare = (readPlaces(title).rest.toLowerCase().match(/[\p{L}\d'’]+/gu) ?? []).filter((w) => !STOCK.has(w.replace(/['’]s?$/, "")) && !(leader ?? "").toLowerCase().split(" ").includes(w.replace(/['’]s?$/, "")));
  return spare.length <= SPARE_WORDS ? `strike:${target}` : null;
}

export function eventFrame(input: { title: string; excerpt?: string | null; publishedAt?: string | null; topics?: string[] }): EventFrame {
  const { title } = input;
  const places = readPlaces(title);
  const published = new Date(input.publishedAt ?? 0);
  let type: EventFrame["type"] = null;
  if (!NOT_AN_EVENT.test(title)) {
    for (const [value, words] of TYPE_WORDS) {
      const m = title.match(words);
      if (m) {
        type = { value, confidence: 0.8, from: m[0].toLowerCase() };
        break;
      }
    }
    if (!type) {
      const topic = (input.topics ?? classifyTopics(`${title}. ${input.excerpt ?? ""}`)).find((t) => TOPIC_TYPES[t]);
      if (topic) type = { value: TOPIC_TYPES[topic]!, confidence: 0.55, from: `topic:${topic}` };
    }
  }
  return {
    version: EVENT_FRAME_VERSION,
    type,
    reaction: REACTION.test(title),
    who: readNames(places.rest, input.excerpt ?? ""),
    where: [...places.found.keys()].map((name) => ({ name, confidence: 0.9 })),
    when: readDate(title, Number.isNaN(published.getTime()) ? new Date(0) : published),
  };
}
