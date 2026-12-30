/**
 * One id for each topic, subtopic, region and language, with the other names people use for them (PRJ-6061).
 *
 * A story keeps the labels its classifier gave it. An id is looked up when a filter is read, so merging or renaming a
 * term never means rewriting stories: the old id points at the new one, and stories stored under either still match.
 */
import { TOPIC_DEFINITIONS, TOPIC_SUBTOPICS, TOPIC_TAXONOMY_VERSION } from "./taxonomy";

export const TAXONOMY_IDS_VERSION = "taxonomy-ids-v1";

export type TaxonomyKind = "topic" | "region" | "language";

export interface TaxonomyTerm {
  /** topic:sport, topic:sport.football, region:GB, language:cy. Never reused for something else. */
  id: string;
  kind: TaxonomyKind;
  parentId: string | null;
  /** Names by language code. */
  names: Record<string, string>;
  aliases: string[];
  /** Set when this term was folded into another one. Its id keeps working. */
  mergedInto: string | null;
}

const TOPIC_NAMES: Record<string, { cy: string; fr: string; es: string }> = {
  politics: { cy: "Gwleidyddiaeth", fr: "Politique", es: "Política" },
  world: { cy: "Y Byd", fr: "Monde", es: "Mundo" },
  business: { cy: "Busnes", fr: "Économie", es: "Economía" },
  tech: { cy: "Technoleg", fr: "Technologie", es: "Tecnología" },
  science: { cy: "Gwyddoniaeth", fr: "Sciences", es: "Ciencia" },
  health: { cy: "Iechyd", fr: "Santé", es: "Salud" },
  sport: { cy: "Chwaraeon", fr: "Sport", es: "Deportes" },
  culture: { cy: "Diwylliant", fr: "Culture", es: "Cultura" },
  weird: { cy: "Rhyfedd", fr: "Insolite", es: "Curiosidades" },
  crime: { cy: "Troseddu", fr: "Justice", es: "Sucesos" },
  emergencies: { cy: "Argyfyngau", fr: "Catastrophes", es: "Emergencias" },
  general: { cy: "Cyffredinol", fr: "Général", es: "General" },
};

/** Other names for a topic. Each belongs to one term only; a test checks that. */
const TOPIC_ALIASES: Record<string, string[]> = {
  politics: ["government", "westminster", "uk politics"],
  world: ["international", "foreign", "world news", "global"],
  business: ["finance", "money", "companies"],
  tech: ["technology", "software"],
  science: ["environment", "nature"],
  health: ["medicine", "medical"],
  sport: ["sports"],
  culture: ["entertainment", "arts", "showbiz", "lifestyle"],
  weird: ["offbeat", "odd", "quirky", "viral"],
  crime: ["law and order", "justice"],
  emergencies: ["disasters", "severe weather"],
  general: ["unclassified", "other"],
  "politics.elections": ["election"],
  "politics.local_government": ["councils"],
  "world.asia_pacific": ["asia"],
  "world.americas": ["us news"],
  "business.economy": ["economics"],
  "business.cost_of_living": ["bills"],
  "tech.ai": ["artificial intelligence"],
  "tech.cybersecurity": ["cyber"],
  "tech.consumer_tech": ["gadgets"],
  "science.climate": ["climate change"],
  "sport.football": ["soccer"],
  "sport.motorsport": ["formula 1", "f1"],
  "culture.film_tv": ["film", "tv", "movies", "television"],
  "culture.gaming": ["games", "video games"],
  "culture.books_arts": ["books"],
};

/** Terms folded into another one: old id → the id to use now. Entries are only ever added. */
export const TAXONOMY_MERGES: Record<string, string> = {
  "topic:general.general": "topic:general",
  // Two names for one subject, so a filter for either finds stories filed under both.
  "topic:science.health_science": "topic:health.research",
};

/** Countries the story-location rules can recognise, plus those outlets are based in (ISO 3166-1). */
const REGIONS = "AF AR AU BD BE BR CA CH CL CN CO CU CZ DE DK DZ EG ES ET FI FR GB GH GR HK HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KP KR KW LB LK LY MA MM MN MX MY MZ NG NL NO NP NZ PE PH PK PL PS PT QA RO RS RU SA SD SE SG SY TH TR TW UA UG US VE VN YE ZA ZW".split(" ");
const REGION_ALIASES: Record<string, string[]> = { GB: ["uk", "britain", "great britain"], US: ["usa", "america"], AE: ["uae"], KR: ["south korea"], KP: ["north korea"], TR: ["turkey"] };
/** Languages headlines can be recognised in (ISO 639-1). */
const LANGUAGES = "en cy ga gd fr es de it pt nl pl ro sv da no fi cs hu tr ru uk ar he fa hi ur bn ta te mr gu pa ja ko zh vi id".split(" ");

function displayName(type: "region" | "language", code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type }).of(code) ?? code;
  } catch {
    return code;
  }
}

const words = (s: string) => s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[_\s-]+/g, " ").trim();
const title = (key: string) => (key.length <= 3 ? key.toUpperCase() : key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));

function build(): TaxonomyTerm[] {
  const terms: TaxonomyTerm[] = [];
  const add = (kind: TaxonomyKind, key: string, parentId: string | null, names: Record<string, string>, aliases: string[] = []) => {
    const id = `${kind}:${key}`;
    terms.push({ id, kind, parentId, names, aliases, mergedInto: TAXONOMY_MERGES[id] ?? null });
  };
  for (const [topic, def] of Object.entries(TOPIC_DEFINITIONS)) {
    add("topic", topic, null, { en: def.name, ...TOPIC_NAMES[topic] }, TOPIC_ALIASES[topic]);
    for (const sub of Object.keys(TOPIC_SUBTOPICS[topic] ?? {})) add("topic", `${topic}.${sub}`, `topic:${topic}`, { en: title(sub) }, TOPIC_ALIASES[`${topic}.${sub}`]);
  }
  for (const code of [...new Set([...REGIONS, ...Object.keys(REGION_ALIASES)])].sort()) add("region", code, null, { en: displayName("region", code, "en-GB") }, REGION_ALIASES[code]);
  for (const code of LANGUAGES) add("language", code, null, { en: displayName("language", code, "en-GB") });
  return terms;
}

export const TAXONOMY_TERMS: readonly TaxonomyTerm[] = build();

const byId = new Map(TAXONOMY_TERMS.map((t) => [t.id.toLowerCase(), t]));
const byName = new Map<string, TaxonomyTerm>();
/** Exact keys first, then names, then aliases, and then in topic order: "research" is science before health. */
for (const pick of [
  (t: TaxonomyTerm) => (t.parentId ? [] : [t.id.slice(t.kind.length + 1)]),
  (t: TaxonomyTerm) => Object.values(t.names),
  (t: TaxonomyTerm) => t.aliases,
]) {
  for (const t of TAXONOMY_TERMS) for (const n of pick(t)) if (!byName.has(`${t.kind}:${words(n)}`)) byName.set(`${t.kind}:${words(n)}`, t);
}

/** Follow merges to the term in use today. */
export function currentTerm(term: TaxonomyTerm, merges: Record<string, string> = TAXONOMY_MERGES): TaxonomyTerm {
  let t = term;
  for (let i = 0; i < 10 && merges[t.id]; i++) t = byId.get(merges[t.id].toLowerCase()) ?? t;
  return t;
}

/** The term for an id, a short key ("sport"), a name in any language held, or another name. Null when we have none. */
export function findTerm(kind: TaxonomyKind, input: string): TaxonomyTerm | null {
  const raw = input.trim().toLowerCase();
  if (!raw) return null;
  const t = byId.get(raw.startsWith(`${kind}:`) ? raw : `${kind}:${raw}`) ?? byName.get(`${kind}:${words(raw)}`);
  return t ? currentTerm(t) : null;
}

/** Every id whose stories belong to this term: itself, whatever was folded into it, and the subtopics of all of those. */
export function idsUnder(id: string, merges: Record<string, string> = TAXONOMY_MERGES): Set<string> {
  const ids = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const t of TAXONOMY_TERMS) {
      if (ids.has(t.id)) continue;
      // A subtopic that moved to another topic no longer counts under its old one.
      const home = merges[t.id] ?? t.parentId;
      if (home && ids.has(home)) grew = Boolean(ids.add(t.id));
    }
  }
  return ids;
}

export interface TopicAssignments {
  topics: readonly string[];
  /** Subtopics by topic, from the member stories. */
  labels?: readonly { topic: string; subtopics?: readonly string[] }[];
}

/** Does a story have this topic? Compares ids; a word we have no term for is compared as written. */
export function hasTopic(assigned: TopicAssignments, wanted: string, merges: Record<string, string> = TAXONOMY_MERGES): boolean {
  const term = findTerm("topic", wanted);
  if (!term) return assigned.topics.some((t) => t.toLowerCase() === wanted.trim().toLowerCase());
  const ids = idsUnder(currentTerm(term, merges).id, merges);
  return (
    assigned.topics.some((t) => ids.has(`topic:${t.toLowerCase()}`)) ||
    (assigned.labels ?? []).some((l) => (l.subtopics ?? []).some((s) => ids.has(`topic:${l.topic}.${s}`)))
  );
}

/** How many stories got no topic, overall and by outlet. */
export function topicCoverage(stories: readonly { sourceId: string; topics: readonly string[] }[]) {
  const none = (s: { topics: readonly string[] }) => s.topics.every((t) => t === "general");
  const share = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 1000 : null);
  const outlets = new Map<string, { stories: number; unclassified: number }>();
  const counts = new Map<string, number>();
  for (const s of stories) {
    const o = outlets.get(s.sourceId) ?? { stories: 0, unclassified: 0 };
    outlets.set(s.sourceId, { stories: o.stories + 1, unclassified: o.unclassified + (none(s) ? 1 : 0) });
    for (const t of new Set(s.topics)) counts.set(`topic:${t}`, (counts.get(`topic:${t}`) ?? 0) + 1);
  }
  const unclassified = stories.filter(none).length;
  return {
    stories: stories.length,
    unclassified,
    unclassifiedRate: share(unclassified, stories.length),
    byTopic: [...counts].map(([id, n]) => ({ id, stories: n })).sort((a, b) => b.stories - a.stories || a.id.localeCompare(b.id)),
    bySource: [...outlets].map(([sourceId, o]) => ({ sourceId, ...o, unclassifiedRate: share(o.unclassified, o.stories) })).sort((a, b) => b.unclassified - a.unclassified || a.sourceId.localeCompare(b.sourceId)),
  };
}

export function taxonomyDocument(kind?: TaxonomyKind) {
  return {
    version: TAXONOMY_IDS_VERSION,
    topicVersion: TOPIC_TAXONOMY_VERSION,
    terms: TAXONOMY_TERMS.filter((t) => !kind || t.kind === kind),
    rules: {
      assignment: "Each story keeps the topics, confidence and method its classifier gave it (topicLabels), its location (geo) and its language. People, places and organisations use Wikidata ids (GET /api/v1/names).",
      merging: "A merged term keeps its id and points at the one to use. Stories are not rewritten.",
      sourceSections: "An outlet's own section or tag is a hint with a confidence, not the last word.",
    },
  };
}
