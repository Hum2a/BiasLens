/**
 * Finds the official publication behind a news report: the statistics release, court filing or statement itself, not another
 * outlet's report of it (PRJ-5663). It only looks through official items BiasLens has already read from their feeds.
 */
import { singular } from "./eventMatch";
import { tokenize } from "./text";

const stem = (w: string) => singular(w).replace(/(?:ing|ed)$/, "");

export const PRIMARY_SOURCE_VERSION = "primary-source-v2";
export const PRIMARY_SOURCE = { minScore: 0.6, maxFound: 2, daysBefore: 7, daysAfter: 3 } as const;

/** Bodies whose own feeds are read, with the names a report uses for them. Capitals matter for short names: WHO, not who. */
export const OFFICIAL_BODIES: Record<string, { name: string; site: string; named: RegExp }> = {
  ons: { name: "Office for National Statistics", site: "https://www.ons.gov.uk/", named: /\bONS\b|\bOffice for National Statistics\b/ },
  govuk: { name: "UK government", site: "https://www.gov.uk/", named: /\bGOV\.UK\b|\b(?:UK|British) [Gg]overnment\b|\bHome Office\b|\bDWP\b|\bDefra\b|\bMinistry of (?:Justice|Defence)\b|\bDepartment (?:for|of) [A-Z]\w+/ },
  "nhs-england": { name: "NHS England", site: "https://www.england.nhs.uk/", named: /\bNHS\b/ },
  who: { name: "World Health Organization", site: "https://www.who.int/", named: /\bWHO\b|\bWorld Health Organi[sz]ation\b/ },
  ecdc: { name: "European Centre for Disease Prevention and Control", site: "https://www.ecdc.europa.eu/", named: /\bECDC\b|\bEuropean Centre for Disease\b/ },
  "european-commission": { name: "European Commission", site: "https://commission.europa.eu/", named: /\bEuropean Commission\b|\bBrussels\b|\b[Vv]on der Leyen\b|\bEU\b/ },
  "white-house": { name: "White House", site: "https://www.whitehouse.gov/", named: /\bWhite House\b|\b(?:Donald (?:J\. )?)?Trump\b/ },
  bls: { name: "US Bureau of Labor Statistics", site: "https://www.bls.gov/", named: /\bBLS\b|\bBureau of Labor Statistics\b|\bLabor Department\b/ },
  "federal-reserve": { name: "Federal Reserve", site: "https://www.federalreserve.gov/", named: /\bFederal Reserve\b|\bthe Fed\b|\bFed\b/ },
  sec: { name: "US Securities and Exchange Commission", site: "https://www.sec.gov/", named: /\bSEC\b|\bSecurities and Exchange Commission\b/ },
  nasa: { name: "NASA", site: "https://www.nasa.gov/", named: /\bN(?:ASA|asa)\b/ },
  cdc: { name: "US Centers for Disease Control and Prevention", site: "https://www.cdc.gov/", named: /\bCDC\b|\bCenters for Disease Control\b/ },
  fda: { name: "US Food and Drug Administration", site: "https://www.fda.gov/", named: /\bFDA\b|\bFood and Drug Administration\b/ },
  "pew-research": { name: "Pew Research Center", site: "https://www.pewresearch.org/", named: /\bPew(?: Research(?: Cent(?:er|re))?)?\b/ },
};

/** Too common in official titles to show that two pieces are about the same thing. */
const COMMON = new Set(
  "new first major report plan people thousand million billion government uk us america american trump president say said announce announces release statement year day week month today set more than over national public state country world million major minister service million number change annual update december january november october september week key find result latest result early late part time work make take call support need help high low large most agency commission department federal house white office european europe britain england english british united health care sign bill law".split(" ").map(stem),
);

interface Piece {
  title: string;
  excerpt?: string | null;
  publishedAt?: string | null;
  fetchedAt?: string;
}
export interface OfficialItem extends Piece {
  id: string;
  sourceId: string;
  url: string;
}
export interface PrimarySourceMatch {
  storyId: string;
  sourceId: string;
  body: string;
  title: string;
  url: string;
  publishedAt: string | null;
  /** 0 to 1. How much of the two texts agree, whether the report names the body, and whether a figure matches. */
  relevance: number;
  because: { words: string[]; names: boolean; figures: string[] };
}
export interface PrimarySources {
  version: string;
  found: PrimarySourceMatch[];
  /** Bodies the report names whose own publication was not found, with their site, so someone can look there. */
  namedButNotFound: { body: string; site: string }[];
  /** True when the story is itself from an official body, so there is nothing further back to find. */
  isPrimary: boolean;
  /** How many official items were compared. With none, "not found" means nothing. */
  compared: number;
}

const text = (p: Piece) => `${p.title} ${p.excerpt ?? ""}`;
const wordsOf = (t: string) => new Set(tokenize(t).map(stem).filter((w) => w.length > 2 && !/^\d/.test(w)));
const figuresOf = (t: string) =>
  new Set([...t.matchAll(/\d[\d,]*(?:\.\d+)?(?:\s?(?:%|m\b|bn\b|million|billion))?/g)].map((m) => m[0].replace(/,/g, "").replace(/\s?million|m$/, "m").replace(/\s?billion|bn$/, "bn")).filter((f) => !/^(?:\d|20\d\d|1[0-2]|3[01]|[12]\d)$/.test(f)));
const weight = (w: string) => (COMMON.has(w) ? 0.25 : 1);
const total = (ws: Iterable<string>) => [...ws].reduce((n, w) => n + weight(w), 0);

/** Round-ups and call-outs cover many things at once, so no one document is their source. */
const ROUND_UP = /\bbriefing\b|\bnews (?:brief|wrap|round-?up)\b|^first thing\b|\btell us\b|\bphotos of\b/i;

/** "Minutes" names the document itself, so a report about a body's minutes is about these minutes. */
const MINUTES = /\bminutes\b/i;
const ITS_MINUTES = /^minutes of\b/i;

export function findPrimarySources(report: Piece & { sourceId?: string }, official: OfficialItem[]): PrimarySources {
  if (report.sourceId && OFFICIAL_BODIES[report.sourceId]) return { version: PRIMARY_SOURCE_VERSION, found: [], namedButNotFound: [], isPrimary: true, compared: 0 };
  const t = text(report);
  const figures = figuresOf(t);
  const at = Date.parse(report.publishedAt ?? report.fetchedAt ?? "");
  const found: PrimarySourceMatch[] = [];
  for (const item of ROUND_UP.test(report.title) ? [] : official) {
    const body = OFFICIAL_BODIES[item.sourceId];
    if (!body) continue;
    const when = Date.parse(item.publishedAt ?? item.fetchedAt ?? "");
    const days = (at - when) / 86_400_000;
    if (!(days <= PRIMARY_SOURCE.daysBefore && days >= -PRIMARY_SOURCE.daysAfter)) continue;
    // The body's own name says who is speaking, not what about.
    const unnamed = (s: string) => s.replace(new RegExp(body.named.source, "g"), " ");
    const words = wordsOf(unnamed(t));
    const theirs = wordsOf(unnamed(text(item)));
    const shared = [...words].filter((w) => theirs.has(w));
    const strong = shared.filter((w) => weight(w) === 1);
    const names = body.named.test(t);
    const same = [...figuresOf(text(item))].filter((f) => figures.has(f));
    // The report has to name the body, or repeat one of its figures. Sharing a subject is not enough: a statement about
    // Cuba from Brussels is not the source of every report about Cuba.
    const minutes = names && MINUTES.test(report.title) && ITS_MINUTES.test(item.title);
    if (minutes) {
      // The title of a set of minutes says little else, so the words cannot agree.
    } else if (names ? strong.length + same.length < 2 : !same.length || strong.length < 3) continue;
    // The headlines must be about the same thing too. The White House needs more, because "Trump" counts as naming it and
    // two texts about one president share many words by chance.
    const headline = wordsOf(unnamed(report.title));
    const title = wordsOf(unnamed(item.title));
    const inBoth = [...headline].filter((w) => title.has(w) && weight(w) === 1);
    const sameSubject = item.sourceId === "white-house" ? inBoth.length >= 2 : inBoth.length >= 1 || strong.length >= 4;
    if (!same.length && !sameSubject && !minutes) continue;
    const agree = total(shared) / Math.max(3, Math.min(total(headline), total(title)));
    const relevance = minutes ? 0.8 : Math.min(1, 0.65 * Math.min(1, agree) + (names ? 0.2 : 0) + (same.length ? 0.15 : 0));
    if (relevance < PRIMARY_SOURCE.minScore) continue;
    found.push({ storyId: item.id, sourceId: item.sourceId, body: body.name, title: item.title, url: item.url, publishedAt: item.publishedAt ?? null, relevance: Math.round(relevance * 100) / 100, because: { words: strong.slice(0, 8), names, figures: same.slice(0, 4) } });
  }
  found.sort((a, b) => b.relevance - a.relevance || a.storyId.localeCompare(b.storyId));
  const best = found.slice(0, PRIMARY_SOURCE.maxFound);
  const have = new Set(best.map((f) => f.sourceId));
  return {
    version: PRIMARY_SOURCE_VERSION,
    found: best,
    namedButNotFound: Object.entries(OFFICIAL_BODIES).flatMap(([id, b]) => (!have.has(id) && (id === "white-house" ? /\bWhite House\b/ : b.named).test(t) ? [{ body: b.name, site: b.site }] : [])).slice(0, 3),
    isPrimary: false,
    compared: official.length,
  };
}
