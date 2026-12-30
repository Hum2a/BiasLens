/**
 * Links names in headlines to one record each, by rule and without AI (PRJ-5689). Known names get their Wikidata ID.
 * A name that several things share is linked only when the story's own words settle it. Everything else keeps a
 * provisional ID of ours, so nothing is forced onto the wrong person.
 */
import { ENTITY_TABLE, type EntityRow } from "./entityTable";

export const ENTITY_LINKS_VERSION = "entity-links-v1";

export type EntityRule = "full_name" | "context" | "same_story" | "short_form" | "job_title" | "unknown";

export interface EntityLink {
  /** A Wikidata ID such as "Q269909", or "bl:ruth-jones" for a name we have no record of. */
  id: string;
  status: "linked" | "provisional";
  name: string;
  type: EntityRow[2] | null;
  description: string | null;
  url: string | null;
  /** Two-letter code, for people and places tied to one country. */
  country: string | null;
  confidence: number;
  rule: EntityRule;
}

/** Said of a club or a match, and rarely of the city it is named after. */
const FOOTBALL =
  "premier league; champions league; fa cup; carabao cup; transfer; striker; midfielder; defender; goalkeeper; goal; goals; xi; fans; kick-off; manager; head coach; injury; lineup; matchday; penalty; var; football; fixture; clash; beat; draw; defeat; win; vs; v; arteta; iraola; maresca; alonso; de zerbi; pochettino; thomas frank".split("; ");

const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’']s?(?= |$)/g, "").replace(/[.’']/g, "").replace(/\s+/g, " ").trim();

interface Known {
  row: EntityRow;
  link: Omit<EntityLink, "confidence" | "rule">;
  context: string[];
}
const slugOf = (name: string) => plain(name).replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");

/** What we call it. Wikidata writes "Arsenal F.C.". */
const shownName = (name: string) => name.replace(/ (A\.)?F\.C\.$/, " $1FC").replace("A.FC", "AFC");

let tables: { exact: Map<string, Known>; shared: Map<string, Known[]> } | null = null;
function known() {
  if (tables) return tables;
  const exact = new Map<string, Known>();
  const shared = new Map<string, Known[]>();
  for (const row of ENTITY_TABLE) {
    const [id, name, type, description, also, sharedForms, context, country] = row;
    const k: Known = {
      row,
      link: { id, status: "linked", name: shownName(name), type, description, url: `https://www.wikidata.org/wiki/${id}`, country },
      context: context.flatMap((c) => (c === "@football" ? FOOTBALL : [c.toLowerCase()])),
    };
    for (const form of sharedForms) shared.set(plain(form), [...(shared.get(plain(form)) ?? []), k]);
    for (const form of [name, shownName(name), ...also]) if (!sharedForms.some((s) => plain(s) === plain(form))) exact.set(plain(form), k);
  }
  return (tables = { exact, shared });
}

/** Every known thing this name could mean. */
export function entitiesCalled(form: string): Omit<EntityLink, "confidence" | "rule">[] {
  const { exact, shared } = known();
  const one = exact.get(plain(form));
  return [...(one ? [one] : []), ...(shared.get(plain(form)) ?? [])].map((k) => k.link);
}

/** Whether several things go by this name, so its spelling alone says too little. */
export const isSharedName = (form: string): boolean => known().shared.has(plain(form));

export const provisionalEntity = (form: string): EntityLink => ({
  id: `bl:${slugOf(form)}`, status: "provisional", name: form, type: null, description: null, url: null, country: null, confidence: 0, rule: "unknown",
});

function contextHits(k: Known, form: string, text: string, lower: string): number {
  const own = plain(form).split(" ");
  let hits = 0;
  for (const word of k.context) {
    if (own.includes(word)) continue;
    // "us" is usually not the country.
    const found = word === "us" ? /(?<!\p{L})U\.?S\b/u.test(text) : new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(lower);
    if (found) hits++;
  }
  return hits;
}

/**
 * Links one name as written in one story. `names` are the other names in that story: "Harry" next to "Prince Harry" is the prince.
 */
export function linkEntity(form: string, text: string, names: readonly string[] = []): EntityLink {
  const { exact, shared } = known();
  const key = plain(form);
  const one = exact.get(key);
  if (one) return { ...one.link, confidence: 0.95, rule: "full_name" };

  const claims = shared.get(key);
  if (claims) {
    // A longer name with this word in it: ours if we know it, somebody else if we do not ("Harry Kane").
    const longer = names.filter((n) => plain(n) !== key && ` ${plain(n)} `.includes(` ${key} `));
    if (longer.length) {
      const owners = new Set(longer.map((n) => exact.get(plain(n))));
      const [owner] = owners;
      if (owners.size === 1 && owner && claims.includes(owner)) return { ...owner.link, confidence: 0.9, rule: "same_story" };
      return provisionalEntity(form);
    }
    const lower = text.toLowerCase();
    const scored = claims.map((k) => ({ k, hits: contextHits(k, form, text, lower) })).sort((a, b) => b.hits - a.hits);
    const [best, next] = scored;
    if (best!.hits > (next?.hits ?? 0)) return { ...best!.k.link, confidence: best!.hits > 1 ? 0.85 : 0.7, rule: "context" };
    return provisionalEntity(form);
  }

  // "Finance Minister Nirmala Sitharaman". Only for people, and only with both names.
  const words = key.split(" ");
  for (let i = 1; i <= words.length - 2; i++) {
    const tail = exact.get(words.slice(i).join(" "));
    if (tail?.row[2] === "person") return { ...tail.link, confidence: 0.9, rule: "full_name" };
  }
  return provisionalEntity(form);
}

/** Jobs one person holds in a country. A chief minister runs a state, so the country alone does not say who it is. */
const JOBS: [job: string, pattern: string][] = [
  ["prime minister", "[Pp]rime [Mm]inister|PM"],
  ["foreign secretary", "[Ff]oreign [Ss]ecretary"],
  ["home secretary", "[Hh]ome [Ss]ecretary"],
  ["defence secretary", "[Dd]efence [Ss]ecretary"],
  ["health secretary", "[Hh]ealth [Ss]ecretary"],
  ["chancellor", "[Cc]hancellor"],
  ["president", "[Pp]resident"],
];
const ANY_JOB = new RegExp(`(?<![\\p{L}])(?:${JOBS.map(([, p]) => p).join("|")})(?![\\p{L}])`, "u");
const PAST = /(?:former|ex|then|late|deposed|ousted|ex-|vice|deputy|shadow|council|club|board|union)[ -](?:the )?(?:\p{Lu}\p{L}+ |us |uk )?$/iu;

export interface JobStory {
  id: string;
  text: string;
  /** Country of the outlet: "the PM" in a British paper is the British one. */
  country?: string | null;
}

/** Who holds each job, from reports that give the job and the name together. Clear only when nobody else is named. */
export function currentHolders(stories: readonly JobStory[]): Map<string, { link: EntityLink; reports: number }> {
  const seen = new Map<string, Map<string, { link: EntityLink; reports: number }>>();
  for (const s of stories) {
    if (!ANY_JOB.test(s.text)) continue;
    for (const [job, pattern] of JOBS) {
      const counted = new Set<string>();
      for (const m of s.text.matchAll(new RegExp(`(?<![\\p{L}])(?:${pattern})(?:,? |: )((?:\\p{Lu}[\\p{L}.’'-]+ ?){1,4})`, "gu"))) {
        if (PAST.test(s.text.slice(0, m.index))) continue;
        const parts = m[1]!.trim().split(" ");
        for (let n = parts.length; n > 0; n--) {
          const link = linkEntity(parts.slice(0, n).join(" "), s.text);
          if (link.status !== "linked" || link.type !== "person" || !link.country) continue;
          const key = `${job}|${link.country}`;
          if (!counted.has(key + link.id)) {
            counted.add(key + link.id);
            const people = seen.get(key) ?? new Map();
            people.set(link.id, { link, reports: (people.get(link.id)?.reports ?? 0) + 1 });
            seen.set(key, people);
          }
          break;
        }
      }
    }
  }
  const out = new Map<string, { link: EntityLink; reports: number }>();
  for (const [key, people] of seen) {
    const all = [...people.values()].sort((a, b) => b.reports - a.reports);
    if (all.length === 1 || all[0]!.reports >= 4 * all[1]!.reports) out.set(key, all[0]!);
  }
  return out;
}

/** People meant by a job title alone: "the PM", "the prime minister". */
export function linkJobTitles(s: JobStory, holders: ReturnType<typeof currentHolders>): (EntityLink & { written: string })[] {
  const out: (EntityLink & { written: string })[] = [];
  if (!ANY_JOB.test(s.text)) return out;
  for (const [job, pattern] of JOBS) {
    // Followed by a name, the name itself is linked instead.
    const m = [...s.text.matchAll(new RegExp(`(?<![\\p{L}-])(?:${pattern})(?![\\p{L}-])(?!,? \\p{Lu})`, "gu"))].find((x) => !PAST.test(s.text.slice(0, x.index)));
    if (!m) continue;
    // "Trump's attack... the president": somebody who holds this job is already named, so the title may well be theirs.
    if ([...holders].some(([key, h]) => key.startsWith(`${job}|`) && plain(s.text).includes(plain(h.link.name).split(" ").pop()!))) continue;
    // Which country's: the one the story names, else the outlet's own. Two countries leave it open.
    const named = new Set([...s.text.matchAll(/(?<!\p{L})\p{Lu}[\p{L}.]*(?: \p{Lu}[\p{L}.]*){0,2}/gu)].flatMap((x) => {
      const words = x[0].split(" ");
      return words.flatMap((_, i) => { const k = known().exact.get(plain(words.slice(i).join(" "))) ?? known().exact.get(plain(words[i]!)); return k?.row[2] === "place" && k.row[7] ? [k.row[7]] : []; });
    }));
    const country = named.size === 1 ? [...named][0]! : named.size === 0 ? s.country : null;
    const holder = country ? holders.get(`${job}|${country}`) : undefined;
    if (holder && holder.reports >= 2) out.push({ ...holder.link, confidence: 0.7, rule: "job_title", written: m[0] });
  }
  return out;
}
