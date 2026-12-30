/**
 * The light a headline puts one name in (PRJ-5682). Whole-headline sentiment cannot tell "A crushes B" from "B crushes A".
 * Rules on the words next to the name. Being a victim, being unlucky and speaking are neither good nor bad. English only.
 * Results: docs/ops/NAME_TONE.md.
 */
export const NAME_TONE_VERSION = "name-tone-v1";

export type Light = "good" | "bad" | "neither";
export interface NameTone {
  light: Light;
  /** The words that decided it, as written. */
  because: string | null;
}

/** Up to four words that may stand between a verb and the name it acts on: "stuns chess legend Magnus Carlsen". */
const GAP = "(?:(?!(?:and|or|to|by|for|with|over|after|as|in|on|at|from|of|says?|said|is|are|was|were|who|that|while|describes?|attacking|bombing|striking|invading)\\b|\\S+['’]s\\s)[‘'\"]?[\\p{L}\\p{N}][\\p{L}\\p{N}&.'’-]*\\s+){0,4}";
/** Between a name and its own verb: "Iran also", "Fulham boss", "PM Modi's government". */
const AFTER = "(?:(?:,| &| and) \\p{Lu}[\\p{L}.’'-]+)?(?:['’]s?)?\\s+(?:(?:also|now|again|finally|still|reportedly|brutally|quickly|narrowly|government|govt|star|striker|keeper|boss|team|side|minister|president|XI)\\s+){0,2}";

/** X did this: said of the name before the verb. */
const DOES_BAD = [
  "(?:is |was |are |were |been |being )?(?:accused|convicted|jailed|sacked|fired|fined|banned|suspended|disqualified|slammed|criticised|criticized|condemned|blamed|mocked|ridiculed|sued|crushed(?! under)|thrashed|beaten|outplayed|humiliated|(?<!['’]s )ousted|found guilty|charged with|arrested|censured|disgraced|booed)",
  "(?:under fire|faces? (?:backlash|criticism|fury|anger|calls to (?:quit|resign)|charges|trial))",
  "(?:fails?|failed|loses|lost|slumps?|crash(?:es)? out|collapses|struggl(?:es|ing|ed)|flops?|blunders?|stumbles?|lied|lies|misled|admits? (?:lying|fraud|guilt))",
  "(?:bombs?|bombed|invades?|invaded|massacres?|threatens?|abuses?|steals?|stole)",
  "(?:claims?|claimed) (?:responsibility for )?attacks?",
  "(?:drops|dumps|axes)(?= (?:struggling|star|striker|keeper|captain))",
  "(?:RSS )?threats?\\b",
  "killers?\\b",
  "network\\b",
];
const DOES_GOOD = [
  "(?:is |was |are |were |been )?(?:praised|hailed|honoured|honored|celebrated|acclaimed|lauded|crowned|cleared of|acquitted|vindicated)",
  "(?:wins?|won|beats?|stuns?|stunned|crush(?:es|ed(?! under))|thrash(?:es|ed)?|defeats?|triumphs?|clinch(?:es|ed)?|secures?|bounces? back|storms? to|makes? history|shines?|thrives?)",
  "(?:claims?|claimed|takes? out|took out|seals?|sealed) (?:[\\p{L}\\p{N}$£'’-]+ ){0,6}(?:win|victory|title|gold|crown)",
  "(?:rescues?|rescued|saves?|saved|donates?|donated|inspires?|inspired|intensif(?:y|ies) (?:rescue|relief))",
  "(?:\\p{L}+ )?(?:inspiring)",
  "(?:\\d+ )?(?:edges?|climbs?|soars?|surges?|rises?|rall(?:y|ies)) (?:higher|to (?:a )?record)",
  "(?:gains?|earns?|receives?) (?:[\\p{L}]+ ){0,3}(?:recognition|award|praise)",
];
/** This was done to X: said of the name after the verb. */
const DONE_BAD = [
  "(?:slams?|slammed|blasts?|blasted|criticis(?:es|ed|e)|criticiz(?:es|ed|e)|accus(?:es|ed|e)|condemns?|condemned|blam(?:es|ed|e)|mocks?|mocked|denounc(?:es|ed|e)|rebukes?|rebuked|lambasts?|ridicul(?:es|ed|e)|berates?|charges|sues|sacks?|ousts?)",
  "(?:targets?|targeted|hits? out at|hits? back at|lash(?:es|ed) out at|takes? aim at|jibe at|swipe at|dig at|fury at|anger at|outrage at|protests? against|attacks)",
  "(?:beats?|beat|stuns?|stunned|crush(?:es|ed)|thrash(?:es|ed)?|defeats?|defeated|overcomes?|outclass(?:es|ed)?|humiliat(?:es|ed|e))",
  "(?:cowed by|threats? (?:from|by)|(?:assault|attack|abuse|killed|shot|attacked|invaded|bombed) by(?: (?:a|the|former|ex))*|crimes? of|victims? of|failures? of|justify)",
  "(?:alarmed|outraged?|angry|furious|dismayed) (?:after|as|at|by|over)",
];
const DONE_GOOD = [
  "(?:prais(?:es|ed|e)|hails?|hailed|honou?rs?|honou?red|applauds?|applauded|salutes?|lauds?|lauded|backs|backed|endors(?:es|ed|e)|congratulat(?:es|ed|e)|thanks?|thanked)",
  "(?:tributes? (?:to|flow for|paid to|pour in for)|win for|victory for|triumph for|most loved['’]?|beloved|heroic|award(?:ed)? (?:to|for)|joy for)",
  "(?:fabulous|inspiring|brilliant|amazing|wonderful) (?:group|team|people|work)(?: of \\p{L}+)?['’]? (?:behind|of|at)",
];
const NOT = /\b(?:not|never|no|won['’]t|doesn['’]t|didn['’]t|isn['’]t|wasn['’]t|denies|denied|rejects?)\s+(?:\p{L}+\s+)?$/iu;
const any = (list: string[]) => `(?:${list.join("|")})`;

/** After the name, these mean someone or something else is the target: "Punjab CM", "Gladiators star", "Cuba attack". */
const NOT_THE_TARGET = "(?!['’]?s? (?:CM|PM|chief|leader|star|president|minister|mission|fans?|supporters)\\b)(?!(?: \\p{L}+)? (?:attacks?|strikes?|war|invasion|bombing|raids?)\\b(?! (?:on|in|against)\\b))";
/** "Why has X accused Y" is X accusing, and "if X wins" has not happened. */
const TURNS_BEFORE = /\b(?:has|have|had|did|does|if|could|should|will|would)\s+$/i;
/** "The Chelsea win" and "from Traitors win": a noun, not something the name did. */
const NOUN_WIN = /^(?:win|triumph)$/i;

/** Stands in for the name, so the patterns are built once and never match part of a name. */
const MARK = "\uE000";
const TESTS = ([
  ["bad", `${MARK}${AFTER}(${any(DOES_BAD)})(?![\\p{L}'’])`, "after"],
  ["good", `${MARK}${AFTER}(${any(DOES_GOOD)})(?![\\p{L}'’])`, "after"],
  ["bad", `(?<![\\p{L}])(${any(DONE_BAD)})\\s+${GAP}['‘"]?${MARK}${NOT_THE_TARGET}`, "before"],
  ["good", `(?<![\\p{L}])(${any(DONE_GOOD)})\\s+${GAP}['‘"]?${MARK}${NOT_THE_TARGET}`, "before"],
] as [Light, string, "after" | "before"][]).map(([light, source, side]) => ({ light, side, pattern: new RegExp(source, "iu") }));

/** The headline with every whole-word use of the name marked. Case counts, so "us" is never the United States. */
function mark(text: string, name: string): string {
  let out = "";
  for (let at = 0; ; ) {
    const i = text.indexOf(name, at);
    if (i < 0) return out + text.slice(at);
    const end = i + name.length;
    const whole = !/[\p{L}\p{N}]/u.test(text[i - 1] ?? "") && !/[\p{L}\p{N}]/u.test(text[end] ?? "");
    out += text.slice(at, i) + (whole ? MARK : name);
    at = end;
  }
}

export function nameTone(headline: string, name: string): NameTone {
  const nothing: NameTone = { light: "neither", because: null };
  if (!name.trim()) return nothing;
  // A byline after a bar is the writer, not the subject.
  const text = mark(headline.replace(/\s+\|\s+[^|]+$/, ""), name);
  if (!text.includes(MARK)) return nothing;
  // The words nearest the name decide.
  let best: { light: Light; because: string; gap: number } | null = null;
  for (const { light, side, pattern } of TESTS) {
    const m = pattern.exec(text);
    if (!m) continue;
    const words = m[1]!;
    const gap = m[0].length - words.length - MARK.length;
    const before = text.slice(0, m.index);
    if (side === "after") {
      if (NOT.test(m[0].slice(0, m[0].length - words.length)) || TURNS_BEFORE.test(before)) continue;
      if (NOUN_WIN.test(words) && !/(?:^|[,:;–—-]\s*|\b(?:as|and|while|after|but)\s+)$/i.test(before)) continue;
    } else if (NOT.test(before) || (/^(?:beat|thrash|defeat|overcome)$/i.test(words) && /\bto\s+$/i.test(before))) continue;
    if (!best || gap < best.gap) best = { light, because: words.replaceAll(MARK, name).trim(), gap };
  }
  return best ? { light: best.light, because: best.because } : nothing;
}

export interface NameToneStory {
  sourceId: string;
  title: string;
  url: string;
  at: string;
  language?: string | null;
}

/** How each outlet's headlines put one name, from stored headlines. `forms` are the ways the name is written. */
export function nameToneProfile(stories: readonly NameToneStory[], forms: readonly string[], sourceName: (id: string) => string) {
  const longest = [...forms].sort((a, b) => b.length - a.length);
  const read = stories
    .filter((s) => !s.language || s.language.startsWith("en"))
    .flatMap((s) => {
      const form = longest.find((f) => mark(s.title, f).includes(MARK));
      return form ? [{ ...s, ...nameTone(s.title, form) }] : [];
    });
  const count = (list: typeof read) => ({ headlines: list.length, good: list.filter((r) => r.light === "good").length, bad: list.filter((r) => r.light === "bad").length, neither: list.filter((r) => r.light === "neither").length });
  const outlets = [...new Set(read.map((r) => r.sourceId))];
  return {
    version: NAME_TONE_VERSION,
    ...count(read),
    bySource: outlets
      .map((id) => ({ sourceId: id, sourceName: sourceName(id), ...count(read.filter((r) => r.sourceId === id)) }))
      .sort((a, b) => b.headlines - a.headlines || a.sourceName.localeCompare(b.sourceName)),
    /** Each headline in a good or bad light, newest first, with the words that decided it. */
    evidence: read
      .filter((r) => r.light !== "neither")
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 12)
      .map((r) => ({ light: r.light, because: r.because, headline: r.title, url: r.url, sourceName: sourceName(r.sourceId), at: r.at })),
    note: "How headlines put this name, not what anyone thinks of it. Read by rule from headlines alone, so some are missed. English only.",
  };
}
