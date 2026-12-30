/**
 * Stops a meme from passing off made-up words or pictures as a real public figure's (PRJ-6186).
 * Policy and examples: docs/legal/IMPERSONATION_POLICY.md.
 */
import { z } from "zod";

export const IMPERSONATION_VERSION = "impersonation-v1";

/** What the maker says is in the picture. */
export const MemeDepictionSchema = z.object({
  /** Any part of the image, video or voice was made or changed with AI. */
  aiGenerated: z.boolean().default(false),
  /** A real, recognisable person is shown or heard. */
  realPerson: z.boolean().default(false),
  /** A real photo or recording was changed so the person seems to do or say something else. */
  altered: z.boolean().default(false),
});
export type MemeDepiction = z.infer<typeof MemeDepictionSchema>;

export interface ImpersonationIssue {
  code: "INVENTED_QUOTE" | "POSED_AS_OFFICIAL" | "FAKE_LIKENESS";
  message: string;
  term?: string;
}

export interface MemeDisclosure {
  version: string;
  satire: boolean;
  aiGenerated: boolean;
  /** Print this on the exported image or in the post. */
  label: string;
}

const OFFICE = String.raw`(?:the\s+)?(?:(?:deputy |acting |former )?prime minister|deputy pm|\bpm\b|first minister|(?:vice[- ])?president|chancellor|(?:home|foreign|health|education|defence|justice|transport|energy|business|treasury) secretary|secretary of state|(?:health |home |finance |foreign )?minister|attorney general|speaker of the house|mayor(?: of \w+)?|governor|senator|king(?: \w+)?|queen(?: \w+)?|prince(?:ss)?(?: \w+)?|pope(?: \w+)?|archbishop(?: of \w+)?|downing street|no\.? ?10|number 10|white house|kremlin|(?:buckingham )?palace|home office|the treasury|police|electoral commission|labour(?: party)?|conservatives?|tories|reform uk|lib dems|democrats|republicans)`;
const NAME = String.raw`\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){1,2}`;
const SAYS = String.raw`(?:says?|said|tells?|told \w+|admits?|admitted|announces?|announced|confirms?|confirmed|vows?|declares?|declared|tweets?|tweeted|posts?|posted)`;
const OPEN = `["“‘']`;
const CLOSE = `["”’']`;
/** Everyday speakers in meme captions. "Me: ..." claims nothing about anyone. */
const NOT_A_PERSON = /^(?:me|my|you|your|nobody|no one|everyone|everybody|also|breaking|headline|source|the news|google|chat|random|area|local|average|new year|good morning|group chat)\b/i;

const PATTERNS: { re: RegExp; speaker: number; words: number }[] = [
  // Prime Minister: "I give up"   /   Prime Minister says "I give up"
  { re: new RegExp(String.raw`(?<![\p{L}])(${OFFICE})(?:\s+${SAYS}\s*[:,]?|\s*:)?\s*${OPEN}([^"”]{3,300}?)${CLOSE}(?![\p{L}])`, "giu"), speaker: 1, words: 2 },
  { re: new RegExp(String.raw`(?<![\p{L}])(${NAME})(?:\s+${SAYS}\s*[:,]?|\s*:)?\s*${OPEN}([^"”]{3,300}?)${CLOSE}(?![\p{L}])`, "gu"), speaker: 1, words: 2 },
  // Prime Minister: I give up
  { re: new RegExp(String.raw`(?:^|\n)\s*(${OFFICE})\s*:\s*(?!${OPEN})([^\n]{3,300})`, "giu"), speaker: 1, words: 2 },
  // "I give up" - Prime Minister   /   "I give up", says the Prime Minister
  { re: new RegExp(String.raw`${OPEN}([^"”]{3,300}?)${CLOSE}\s*[,.]?\s*(?:[-–—~]|${SAYS})\s*(${OFFICE})(?![\p{L}])`, "giu"), speaker: 2, words: 1 },
  { re: new RegExp(String.raw`${OPEN}([^"”]{3,300}?)${CLOSE}\s*[,.]?\s*(?:[-–—~]|${SAYS})\s*(${NAME})`, "gu"), speaker: 2, words: 1 },
];

const POSED = [
  new RegExp(String.raw`\bofficial (?:statement|announcement|notice|letter) (?:from|by|of)\s+(?:${OFFICE}|${NAME})`, "iu"),
  new RegExp(String.raw`\bleaked (?:memo|audio|email|recording|video|messages?|letter)s? (?:from|by|of|shows?)\s+(?:${OFFICE}|${NAME})`, "iu"),
  new RegExp(String.raw`\b(?:as|i am|i'm) your (?:new )?(?:${OFFICE})\b`, "iu"),
];

/** At the start, because feeds cut long captions short. */
const SATIRE_LABEL = /^\s*[[(]?\s*(?:satire|parody|spoof)\b/i;
const VOTING = /\b(?:vote|votes|voting|ballots?|polls?|polling (?:day|station)|election)\b/i;

const plain = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[^\p{L}\p{N}']+/gu, " ").replace(/(?<!\p{L})'|'(?!\p{L})/gu, "").trim();

export const hasSatireLabel = (text: string): boolean => SATIRE_LABEL.test(text);

/** `sourceTexts` are the story's headline and summary: words found there are a real report, not invented. */
export function checkImpersonation(text: string, opts: { sourceTexts?: readonly string[]; depiction?: Partial<MemeDepiction> | null } = {}): ImpersonationIssue[] {
  const issues: ImpersonationIssue[] = [];
  const labelled = hasSatireLabel(text);
  const real = (opts.sourceTexts ?? []).map((t) => ` ${plain(t)} `);
  const body = labelled ? text.replace(SATIRE_LABEL, "").replace(/^[\s\])}:–—-]+/, "") : text;
  const seen = new Set<string>();
  for (const { re, speaker, words } of PATTERNS)
    for (const m of body.matchAll(re)) {
      const who = m[speaker]!.trim();
      const said = plain(m[words]!);
      // "Smith's 'envelope'" and "Smith 'overwhelmed'" describe someone; they do not put a sentence in their mouth.
      if (/['’]s$/.test(who) || !said.includes(" ")) continue;
      if (seen.has(said) || NOT_A_PERSON.test(who) || real.some((t) => t.includes(` ${said} `))) continue;
      seen.add(said);
      // A label does not make a false voting notice safe.
      if (labelled && !VOTING.test(said)) continue;
      issues.push({ code: "INVENTED_QUOTE", message: labelled ? "Made-up words about voting are not allowed, even as satire." : `These words are not in the story, but the caption gives them to "${who}". Quote the story exactly, or start the caption with "Satire:".`, term: m[0].trim().slice(0, 120) });
    }
  if (!labelled)
    for (const re of POSED) {
      const m = re.exec(body);
      if (m && !real.some((t) => t.includes(` ${plain(m[0])} `))) issues.push({ code: "POSED_AS_OFFICIAL", message: 'The caption reads as a real statement or leak. Start it with "Satire:" or reword it.', term: m[0] });
    }
  const d = opts.depiction;
  if (d?.realPerson && (d.aiGenerated || d.altered)) issues.push({ code: "FAKE_LIKENESS", message: "A made or altered picture, video or voice of a real person is not allowed, even as satire." });
  return issues;
}

/** The label an exported meme must carry. */
export function memeDisclosure(caption: string, depiction?: Partial<MemeDepiction> | null): MemeDisclosure {
  const satire = hasSatireLabel(caption);
  const aiGenerated = Boolean(depiction?.aiGenerated);
  const parts = [satire ? "Satire. These words are made up." : "Meme. Not a news report.", ...(aiGenerated ? ["Made with AI."] : [])];
  return { version: IMPERSONATION_VERSION, satire, aiGenerated, label: parts.join(" ") };
}
