/** Deterministic named entity extraction with spans, types and confidence (PRJ-5688). */
export const NER_VERSION = "ner-v1";

export type EntityType = "person" | "org" | "place" | "other";

export interface EntityMention {
  field: "headline" | "excerpt";
  start: number;
  end: number;
  text: string;
}

export interface NamedEntity {
  name: string;
  type: EntityType;
  confidence: number;
  mentions: EntityMention[];
}

export interface NerResult {
  version: string;
  entities: NamedEntity[];
}

const ORG_GAZETTEER: Record<string, string> = {
  "labour party": "Labour Party",
  labour: "Labour",
  "conservative party": "Conservative Party",
  conservatives: "Conservatives",
  tories: "Tories",
  "liberal democrats": "Liberal Democrats",
  "lib dems": "Lib Dems",
  snp: "SNP",
  "scottish national party": "Scottish National Party",
  "plaid cymru": "Plaid Cymru",
  "green party": "Green Party",
  "reform uk": "Reform UK",
  dup: "DUP",
  "sinn fein": "Sinn Fein",
  westminster: "Westminster",
  parliament: "Parliament",
  "house of commons": "House of Commons",
  "house of lords": "House of Lords",
  holyrood: "Holyrood",
  senedd: "Senedd",
  stormont: "Stormont",
  nhs: "NHS",
  bbc: "BBC",
  ofcom: "Ofcom",
  "bank of england": "Bank of England",
  hmrc: "HMRC",
  dwp: "DWP",
  "met office": "Met Office",
  "office for national statistics": "Office for National Statistics",
  ons: "ONS",
  un: "UN",
  "united nations": "United Nations",
  eu: "EU",
  "european union": "European Union",
  nato: "NATO",
  who: "WHO",
  cdc: "CDC",
  nasa: "NASA",
  fifa: "FIFA",
  uefa: "UEFA",
  "premier league": "Premier League",
  "the fa": "The FA",
  "football association": "Football Association",
  ofgem: "Ofgem",
  ofwat: "Ofwat",
  "post office": "Post Office",
  "royal mail": "Royal Mail",
  tfl: "TfL",
  "transport for london": "Transport for London",
  "supreme court": "Supreme Court",
  "high court": "High Court",
  "downing street": "Downing Street",
  "scottish government": "Scottish Government",
  "welsh government": "Welsh Government",
  "uk government": "UK Government",
  "irish government": "Irish Government",
  "white house": "White House",
  kremlin: "Kremlin",
  "european commission": "European Commission",
  "red cross": "Red Cross",
  "amnesty international": "Amnesty International",
  greenpeace: "Greenpeace",
  openai: "OpenAI",
  apple: "Apple",
  google: "Google",
  microsoft: "Microsoft",
  meta: "Meta",
  amazon: "Amazon",
  tesla: "Tesla",
  "manchester united": "Manchester United",
  "manchester city": "Manchester City",
  liverpool: "Liverpool",
  arsenal: "Arsenal",
  chelsea: "Chelsea",
  tottenham: "Tottenham",
  "newcastle united": "Newcastle United",
  "real madrid": "Real Madrid",
  barcelona: "Barcelona",
  celtic: "Celtic",
  rangers: "Rangers",
};

const PLACE_GAZETTEER: Record<string, string> = {
  "united kingdom": "United Kingdom",
  uk: "UK",
  britain: "Britain",
  "great britain": "Great Britain",
  england: "England",
  scotland: "Scotland",
  wales: "Wales",
  "northern ireland": "Northern Ireland",
  london: "London",
  manchester: "Manchester",
  birmingham: "Birmingham",
  liverpool: "Liverpool",
  leeds: "Leeds",
  bristol: "Bristol",
  sheffield: "Sheffield",
  newcastle: "Newcastle",
  glasgow: "Glasgow",
  edinburgh: "Edinburgh",
  cardiff: "Cardiff",
  belfast: "Belfast",
  dublin: "Dublin",
  ireland: "Ireland",
  "united states": "United States",
  usa: "USA",
  "new york": "New York",
  washington: "Washington",
  california: "California",
  texas: "Texas",
  ukraine: "Ukraine",
  kyiv: "Kyiv",
  russia: "Russia",
  moscow: "Moscow",
  china: "China",
  beijing: "Beijing",
  japan: "Japan",
  tokyo: "Tokyo",
  india: "India",
  delhi: "Delhi",
  australia: "Australia",
  sydney: "Sydney",
  canada: "Canada",
  toronto: "Toronto",
  france: "France",
  paris: "Paris",
  germany: "Germany",
  berlin: "Berlin",
  spain: "Spain",
  madrid: "Madrid",
  italy: "Italy",
  rome: "Rome",
  israel: "Israel",
  gaza: "Gaza",
  palestine: "Palestine",
  qatar: "Qatar",
  doha: "Doha",
  nigeria: "Nigeria",
  kenya: "Kenya",
  "south africa": "South Africa",
  ghana: "Ghana",
  singapore: "Singapore",
};

const ORG_SUFFIXES =
  /\b(?:city council|county council|borough council|district council|council|police|university|hospital|school|college|party|bank|fc|united|city|association|commission|authority|agency|ministry|department|office|group|foundation|institute|committee)\b/i;

const ROLE_WORDS = [
  "prime minister", "president", "chancellor", "mayor", "first minister", "minister", "secretary", "senator",
  "governor", "judge", "professor", "dr", "mr", "mrs", "ms", "sir", "dame", "king", "queen", "prince", "princess", "pope",
];
const ROLE_TITLE = new RegExp(
  `\\b(?:${ROLE_WORDS.map((w) => w.split(" ").map((p) => `[${p[0].toUpperCase()}${p[0]}]${p.slice(1)}`).join(" ")).join("|")})\\.?\\s+([A-Z][a-z]+(?:\\s+[A-Z][a-z]+){0,2})\\b`,
  "g",
);

const CAP_SEQUENCE = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3}\b/g;

const NOT_PERSON_TOKENS = new Set([
  "the", "a", "an", "in", "on", "at", "after", "before", "new", "old", "this", "that", "these", "those",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "police", "council", "court", "government", "ministry", "department", "office", "prime", "deputy", "labour", "conservative",
  "scottish", "welsh", "irish", "british", "english",
]);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface RawMention extends EntityMention {
  name: string;
  type: EntityType;
  confidence: number;
}

function isTitleCased(text: string): boolean {
  const words = text.split(/\s+/).filter((w) => w.length > 2);
  if (words.length < 4) return false;
  const upper = words.filter((w) => /^[A-Z]/.test(w)).length;
  return upper / words.length > 0.7;
}

function overlaps(start: number, end: number, used: [number, number][]): boolean {
  return used.some(([s, e]) => start < e && end > s);
}

function findGazetteer(
  field: "headline" | "excerpt",
  text: string,
  gaz: Record<string, string>,
  type: EntityType,
  used: [number, number][],
  out: RawMention[],
) {
  const keys = Object.keys(gaz).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    const rx = new RegExp(`(?:^|[^A-Za-z0-9])${escapeRegex(key)}(?=$|[^A-Za-z0-9])`, "gi");
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      const prefix = m[0].length - key.length;
      const start = m.index + prefix;
      const end = start + key.length;
      if (overlaps(start, end, used)) continue;
      used.push([start, end]);
      out.push({
        field,
        start,
        end,
        text: text.slice(start, end),
        name: gaz[key],
        type,
        confidence: 0.92,
      });
    }
  }
}

export function extractNamedEntities(headline: string, excerpt?: string | null): NerResult {
  const out: RawMention[] = [];
  const fields: { field: "headline" | "excerpt"; text: string }[] = [{ field: "headline", text: headline ?? "" }];
  if (excerpt) fields.push({ field: "excerpt", text: excerpt });

  for (const { field, text } of fields) {
    if (!text) continue;
    const used: [number, number][] = [];
    // 1) Role + person name ("Prime Minister Keir Starmer" -> Keir Starmer)
    ROLE_TITLE.lastIndex = 0;
    let rm: RegExpExecArray | null;
    while ((rm = ROLE_TITLE.exec(text)) !== null) {
      const name = rm[1];
      const start = rm.index + rm[0].lastIndexOf(name);
      const end = start + name.length;
      if (overlaps(start, end, used)) continue;
      used.push([start, end]);
      out.push({ field, start, end, text: text.slice(start, end), name, type: "person", confidence: 0.9 });
    }
    // 2) Org suffix patterns first (so "Manchester City Council" wins over club/place "Manchester City"/"Manchester"),
    // then gazetteer orgs and places.
    const orgSuffixRx = new RegExp(
      `\\b([A-Z][a-z]+(?:\\s+[A-Z][a-z]+){0,2}\\s+(?:City Council|County Council|Borough Council|Council|Police|University|Hospital|School|College|Association|Commission|Authority|Agency|Ministry|Department))\\b`,
      "g",
    );
    let om: RegExpExecArray | null;
    while ((om = orgSuffixRx.exec(text)) !== null) {
      const name = om[1];
      const start = om.index;
      const end = start + name.length;
      if (overlaps(start, end, used)) continue;
      used.push([start, end]);
      out.push({ field, start, end, text: text.slice(start, end), name, type: "org", confidence: 0.8 });
    }
    findGazetteer(field, text, ORG_GAZETTEER, "org", used, out);
    findGazetteer(field, text, PLACE_GAZETTEER, "place", used, out);
    // 4) Person heuristic on multi-word capitalised sequences (skipped for title-cased text)
    if (!isTitleCased(text)) {
      CAP_SEQUENCE.lastIndex = 0;
      let cm: RegExpExecArray | null;
      while ((cm = CAP_SEQUENCE.exec(text)) !== null) {
        const name = cm[0];
        const start = cm.index;
        const end = start + name.length;
        if (overlaps(start, end, used)) continue;
        if (!ORG_SUFFIXES.test(name)) {
          const words = name.split(/\s+/).map((w) => w.toLowerCase());
          if (words.some((w) => NOT_PERSON_TOKENS.has(w))) continue;
          if (words.every((w) => PLACE_GAZETTEER[w] || ORG_GAZETTEER[w])) continue;
          used.push([start, end]);
          out.push({ field, start, end, text: text.slice(start, end), name, type: "person", confidence: 0.68 });
        }
      }
    }
  }

  // Merge mentions by type + lowercase name, preserving first-appearance order.
  const merged = new Map<string, NamedEntity>();
  for (const m of out) {
    const key = `${m.type}:${m.name.toLowerCase()}`;
    let ent = merged.get(key);
    if (!ent) {
      ent = { name: m.name, type: m.type, confidence: m.confidence, mentions: [] };
      merged.set(key, ent);
    } else {
      ent.confidence = Math.max(ent.confidence, m.confidence);
    }
    const dup = ent.mentions.some((x) => x.field === m.field && x.start === m.start && x.end === m.end);
    if (!dup) ent.mentions.push({ field: m.field, start: m.start, end: m.end, text: m.text });
  }
  const entities = [...merged.values()].map((e) => ({
    ...e,
    confidence: Math.round(e.confidence * 100) / 100,
    mentions: e.mentions.sort((a, b) => (a.field === b.field ? a.start - b.start : a.field === "headline" ? -1 : 1)),
  }));
  return { version: NER_VERSION, entities };
}
