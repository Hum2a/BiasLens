/**
 * What outlets covering one story agree on, and where they differ (PRJ-5645).
 * Rules only. A difference is always shown with every value and who gave it, never averaged. Doubt keeps a point out of "agreed".
 */
import type { Story } from "@biaslens/shared";
import { canonicalClaims } from "./claimDedup";
import { buildIndependentCorroboration } from "./corroboration";
import type { SyndicationGroup } from "./syndication";

export const CONSENSUS_VERSION = "consensus-v1";

export type FigureMetric = "deaths" | "injured" | "missing" | "arrests" | "rescued" | "evacuated" | "jobs";

export interface Figure {
  metric: FigureMetric;
  value: number;
  /** "at least", "up to" and the like, as written. */
  qualifier: string | null;
  text: string;
}

export interface Voice {
  storyId: string;
  sourceId: string;
  sourceName: string;
  publishedAt: string | null;
  quote: string;
}

export interface StoryConsensus {
  version: typeof CONSENSUS_VERSION;
  outlets: number;
  /** Stated by two or more outlets that do not share copy or an owner, with nobody saying otherwise. */
  agreed: { statement: string; outlets: Voice[] }[];
  disputed: ({ kind: "figure"; about: FigureMetric; values: { value: number; qualifier: string | null; outlets: Voice[] }[]; latest: number } | { kind: "claim"; statement: string; saysSo: Voice[]; saysNot: (Voice & { deniedBy: string | null })[] })[];
  note: string;
}

const WORDS = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const N = `(?<n>\\d[\\d,]*|${WORDS.join("|")})`;
const Q = "(?:(?<q>at least|more than|over|up to|around|about|nearly|almost|as many as|some)\\s+)?";
/** Who was counted. Words between the number and the outcome may only be these, so "4 days after 9 killed" reads as 9. */
const WHO = "(?:\\s+(?:more|other|people|persons?|men|women|children|boys|girls|teenagers?|teens|passengers|civilians|soldiers|troops|workers|migrants|students|pupils|officers|protesters|others|victims|fishermen|crew|residents|homes))*";
const VERBS: Record<FigureMetric, { after: string; before?: string }> = {
  deaths: { after: "(?:are |were |have been |have |feared |confirmed )?(?:killed|dead|died|die|drowned)", before: "(?:kill(?:s|ed|ing)?|death toll (?:rises|climbs|reaches|hits|passes)(?: to)?)" },
  injured: { after: "(?:are |were |have been )?(?:injured|hurt|wounded)", before: "(?:injur(?:es|ed|ing)|wound(?:s|ed|ing))" },
  missing: { after: "(?:are |were |still |remain )*missing" },
  arrests: { after: "(?:are |were |have been )?(?:arrested|detained)", before: "(?:arrest(?:s|ed)?|detain(?:s|ed)?)" },
  rescued: { after: "(?:are |were |have been )?rescued", before: "rescu(?:es|ed)" },
  evacuated: { after: "(?:are |were |have been )?evacuated", before: "evacuat(?:es|ed)" },
  jobs: { after: "(?:\\w+ )?jobs?\\b" },
};
const PATTERNS = (Object.keys(VERBS) as FigureMetric[]).flatMap((metric) => {
  const { after, before } = VERBS[metric];
  const out: { metric: FigureMetric; rx: RegExp }[] = [{ metric, rx: new RegExp(`\\b${Q}${N}${WHO}\\s+${after}\\b`, "gi") }];
  if (before) out.push({ metric, rx: new RegExp(`\\b${before}\\s+${Q}${N}(?!\\s*(?:%|per cent|days?|hours?|weeks?|months?|years?|times|miles?|km|-))\\b`, "gi") });
  return out;
});

export function readFigures(text: string): Figure[] {
  const out: Figure[] = [];
  for (const { metric, rx } of PATTERNS) {
    for (const m of text.matchAll(rx)) {
      const n = m.groups!.n!.toLowerCase();
      const value = WORDS.includes(n) ? WORDS.indexOf(n) + 1 : Number(n.replace(/,/g, ""));
      if (!Number.isFinite(value) || value === 0 || out.some((f) => f.metric === metric && f.value === value)) continue;
      out.push({ metric, value, qualifier: m.groups!.q?.toLowerCase() ?? null, text: m[0].trim() });
    }
  }
  return out;
}

/** A statement that touches a disputed count is not listed as agreed, even without a number ("others injured"). */
const MENTIONS: Record<FigureMetric, RegExp> = {
  deaths: /\b(?:kill\w*|dead|deaths?|die[sd]?|toll)\b/i,
  injured: /\b(?:injur\w+|hurt|wound\w*)\b/i,
  missing: /\bmissing\b/i,
  arrests: /\b(?:arrest\w*|detain\w*)\b/i,
  rescued: /\brescu\w+\b/i,
  evacuated: /\bevacuat\w+\b/i,
  jobs: /\bjobs?\b/i,
};

const PHRASE: Record<FigureMetric, (n: string, one: boolean) => string> = {
  deaths: (n, one) => `${n} ${one ? "person" : "people"} killed`,
  injured: (n, one) => `${n} ${one ? "person" : "people"} injured`,
  missing: (n, one) => `${n} ${one ? "person" : "people"} missing`,
  arrests: (n, one) => `${n} ${one ? "person" : "people"} arrested`,
  rescued: (n, one) => `${n} ${one ? "person" : "people"} rescued`,
  evacuated: (n, one) => `${n} ${one ? "person" : "people"} evacuated`,
  jobs: (n, one) => `${n} ${one ? "job" : "jobs"}`,
};

export function storyConsensus(input: { stories: Story[]; syndicationGroups?: SyndicationGroup[]; sourceNameBySource?: Record<string, string> }): StoryConsensus {
  const nameOf = (id: string) => input.sourceNameBySource?.[id] ?? id;
  const byId = new Map(input.stories.map((s) => [s.id, s]));
  const stories = [...byId.values()].sort((a, b) => (a.publishedAt ?? "").localeCompare(b.publishedAt ?? "") || a.id.localeCompare(b.id));
  const voice = (s: Story, quote: string): Voice => ({ storyId: s.id, sourceId: s.sourceId, sourceName: nameOf(s.sourceId), publishedAt: s.publishedAt ?? null, quote });
  const separate = (ids: string[]) =>
    new Set(ids.map((id) => byId.get(id)!.sourceId)).size < 2
      ? 1
      : buildIndependentCorroboration(ids.map((id) => byId.get(id)!), input.syndicationGroups ?? [], { sourceNameBySource: input.sourceNameBySource }).origins.length;

  const agreed: StoryConsensus["agreed"] = [];
  const disputed: StoryConsensus["disputed"] = [];
  const unsettled = new Set<number>();

  for (const metric of Object.keys(VERBS) as FigureMetric[]) {
    // An outlet that updates its figure has only its newest one counted.
    const latest = new Map<string, { story: Story; figure: Figure }>();
    for (const s of stories) {
      const found = [...readFigures(s.title), ...readFigures(s.excerpt ?? "")].filter((f) => f.metric === metric);
      // Two different figures in one report describe two different things, so neither can be compared.
      if (new Set(found.map((f) => f.value)).size === 1) latest.set(s.sourceId, { story: s, figure: found[0]! });
    }
    const values = new Map<number, { qualifier: string | null; outlets: Voice[]; at: string }>();
    for (const { story, figure } of latest.values()) {
      const entry = values.get(figure.value) ?? { qualifier: figure.qualifier, outlets: [], at: "" };
      if (entry.qualifier !== figure.qualifier) entry.qualifier = entry.qualifier ?? figure.qualifier;
      entry.outlets.push(voice(story, figure.text));
      if ((story.publishedAt ?? "") > entry.at) entry.at = story.publishedAt ?? "";
      values.set(figure.value, entry);
    }
    if (values.size > 1) {
      for (const v of values.keys()) unsettled.add(v);
      const newest = [...values].reduce((a, b) => (b[1].at > a[1].at ? b : a))[0];
      disputed.push({ kind: "figure", about: metric, values: [...values].sort((a, b) => a[0] - b[0]).map(([value, v]) => ({ value, qualifier: v.qualifier, outlets: v.outlets })), latest: newest });
    } else {
      for (const [value, v] of values) {
        if (separate(v.outlets.map((o) => o.storyId)) < 2) continue;
        const phrase = PHRASE[metric](`${v.qualifier ? `${v.qualifier} ` : ""}${value.toLocaleString("en-GB")}`, value === 1);
        agreed.push({ statement: phrase[0]!.toUpperCase() + phrase.slice(1), outlets: v.outlets });
      }
    }
  }

  const contested = new Set(disputed.map((d) => (d.kind === "figure" ? d.about : null)));
  const holdsUnsettled = (text: string) =>
    [...contested].some((m) => m && MENTIONS[m].test(text)) || [...unsettled].some((n) => new RegExp(`\\b(?:${n}${WORDS[n - 1] ? `|${WORDS[n - 1]}` : ""})\\b`, "i").test(text));
  for (const c of canonicalClaims(input).claims) {
    const voices = (stance: (s: string) => boolean) => c.mentions.filter((m) => stance(m.stance)).filter((m, i, all) => all.findIndex((x) => x.sourceId === m.sourceId) === i).map((m) => voice(byId.get(m.storyId)!, m.text));
    if (c.disputed) {
      disputed.push({ kind: "claim", statement: c.text, saysSo: voices(() => true), saysNot: c.denials.map((d) => ({ ...voice(byId.get(d.storyId)!, d.text), deniedBy: d.deniedBy })) });
    } else if (c.independentSupport >= 2 && !holdsUnsettled(c.text)) {
      agreed.push({ statement: c.text, outlets: voices((s) => s === "supports") });
    }
  }
  return {
    version: CONSENSUS_VERSION,
    outlets: new Set(stories.map((s) => s.sourceId)).size,
    agreed,
    disputed,
    note: "Worked out by rule from headlines and short summaries. Agreed means separate outlets say the same, not that it is proven. A different figure can be a newer one.",
  };
}
