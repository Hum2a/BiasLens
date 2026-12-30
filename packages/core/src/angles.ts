/** How varied the reports of one story are, so many outlets repeating one account do not look like wide agreement (PRJ-6195). */
import { CORROBORATION_VERSION } from "./corroboration";
import { singular } from "./eventMatch";
import { tokenize } from "./text";

export const ANGLES_VERSION = "story-angles-v1";

export interface AngleStory {
  id: string;
  sourceId: string;
  title: string;
  bias?: number | null;
}

export interface StoryAngles {
  version: string;
  /** 0 is one account repeated, 100 is separate newsrooms with different emphasis. Null for a single outlet. */
  score: number | null;
  level: "one_outlet" | "same_account" | "some_variety" | "varied";
  outlets: number;
  /** Outlets left after joining those that share an owner, a wire story or near-identical text. */
  separateOrigins: number;
  parts: { origins: number; wording: number; leanRange: number };
  /** Headlines that stress something the others do not, with the words only they use. */
  different: { storyId: string; onlyHere: string[] }[];
  settled: SettledPoint | null;
}

export interface SettledPoint {
  topic: string;
  statement: string;
  source: string;
  url: string;
}

/** Points where the evidence is not evenly split. Each page was opened and read on 30 December 2026. */
const SETTLED: (SettledPoint & { when: RegExp })[] = [
  { topic: "climate change", when: /\b(climate change|global warming|climate crisis|climate science|climate den(?:ial|iers?))\b/i, statement: "Climate scientists agree that people are warming the planet.", source: "NASA", url: "https://science.nasa.gov/climate-change/scientific-consensus/" },
  { topic: "vaccines and autism", when: /\bvaccin\w*\b.*\bautis\w*|\bautis\w*\b.*\bvaccin\w*/i, statement: "Vaccines do not cause autism.", source: "World Health Organization", url: "https://www.who.int/news/item/11-12-2025-who-expert-group-s-new-analysis-reaffirms-there-is-no-link-between-vaccines-and-autism" },
  { topic: "smoking", when: /\b(smok(?:ing|ers?)|tobacco|cigarettes?)\b.*\b(cancer|heart|lung|disease)\b|\b(cancer|heart|lung|disease)\b.*\b(smok(?:ing|ers?)|tobacco|cigarettes?)\b/i, statement: "Tobacco causes cancer, heart disease, stroke and lung disease.", source: "World Health Organization", url: "https://www.who.int/news-room/fact-sheets/detail/tobacco" },
  { topic: "HIV and AIDS", when: /\bHIV\b.*\b(hoax|myth|den(?:y|ies|ial|iers?)|cause[sd]?)\b/i, statement: "AIDS is the late stage of HIV infection.", source: "World Health Organization", url: "https://www.who.int/news-room/fact-sheets/detail/hiv-aids" },
  { topic: "evolution", when: /\b(creationis[mt]\w*|intelligent design|darwinism|theory of evolution|human evolution)\b/i, statement: "Evolution is supported by overwhelming evidence.", source: "National Academies of Sciences (US)", url: "https://www.nationalacademies.org/evolution" },
  { topic: "the Moon landings", when: /\bmoon landings?\b.*\b(fake\w*|hoax|staged|conspiracy|den(?:y|ies|iers?))\b|\b(fake\w*|hoax|staged|conspiracy)\b.*\bmoon landings?\b/i, statement: "Astronauts walked on the Moon in 1969.", source: "NASA", url: "https://www.nasa.gov/mission/apollo-11/" },
];

export function settledPoint(texts: readonly string[]): SettledPoint | null {
  const hit = SETTLED.find((s) => texts.some((t) => s.when.test(t)));
  if (!hit) return null;
  const { when: _, ...point } = hit;
  return point;
}

const content = (title: string) => new Map(tokenize(title).filter((w) => w.length > 2 && !/^\d+$/.test(w)).map((w) => [singular(w.replace(/'s?$/, "")), w.replace(/'s?$/, "")]));

/** `separateOrigins` comes from the ownership, wire and copied-text check already stored on the group. */
export function storyAngles(stories: readonly AngleStory[], separateOrigins?: number | null): StoryAngles {
  // One headline an outlet: five updates from one newsroom are not five accounts.
  const byOutlet = new Map<string, AngleStory>();
  for (const s of stories) if (!byOutlet.has(s.sourceId)) byOutlet.set(s.sourceId, s);
  const lead = [...byOutlet.values()];
  const outlets = lead.length;
  const origins = Math.min(outlets, Math.max(1, separateOrigins ?? outlets));
  const settled = settledPoint(stories.map((s) => s.title));
  const base = { version: ANGLES_VERSION, outlets, separateOrigins: origins, settled };
  if (outlets < 2) return { ...base, score: null, level: "one_outlet", parts: { origins: 0, wording: 0, leanRange: 0 }, different: [] };

  const words = lead.map((s) => content(s.title));
  const apart: number[] = [];
  for (let i = 0; i < words.length; i++)
    for (let j = i + 1; j < words.length; j++) {
      const a = words[i]!, b = words[j]!;
      let same = 0;
      for (const w of a.keys()) if (b.has(w)) same++;
      apart.push(1 - same / Math.max(1, Math.min(a.size, b.size)));
    }
  const wording = apart.reduce((x, y) => x + y, 0) / apart.length;
  const leans = lead.flatMap((s) => (typeof s.bias === "number" ? [s.bias] : []));
  const leanRange = leans.length > 1 ? Math.min(1, (Math.max(...leans) - Math.min(...leans)) / 60) : 0;
  // Four separate newsrooms are as good as ten.
  const originPart = Math.min(1, (origins - 1) / 3);
  // One origin is one account, whatever the headlines look like.
  const score = Math.round(100 * (origins === 1 ? 0.25 * wording : 0.4 * originPart + 0.4 * wording + 0.2 * leanRange));

  const uses = new Map<string, number>();
  for (const w of words) for (const k of w.keys()) uses.set(k, (uses.get(k) ?? 0) + 1);
  const different = outlets < 3 ? [] : lead
    .map((s, i) => ({ storyId: s.id, only: [...words[i]!].filter(([k]) => uses.get(k) === 1).map(([, w]) => w), size: words[i]!.size }))
    .filter((d) => d.only.length >= 3 && d.only.length / d.size >= 0.6)
    .sort((a, b) => b.only.length / b.size - a.only.length / a.size)
    .slice(0, 3)
    .map((d) => ({ storyId: d.storyId, onlyHere: d.only.slice(0, 5) }));

  const round = (n: number) => Math.round(n * 100) / 100;
  return { ...base, score, level: score < 30 ? "same_account" : score < 60 ? "some_variety" : "varied", parts: { origins: round(originPart), wording: round(wording), leanRange: round(leanRange) }, different };
}

/** What the origin count rests on. */
export const ANGLES_ORIGIN_RULE = CORROBORATION_VERSION;
