/** Publisher-country vs story-location geo tagging (PRJ-5596). Deterministic, evidence-backed. */
import type { Feed, Publisher } from "@biaslens/shared";

export const GEO_VERSION = "geo-v1";

export interface GeoEvidence {
  term: string;
  country: string;
  where: "headline" | "excerpt";
}

export interface GeoTag {
  version: string;
  publisherCountry: string;
  publisherRegion: string;
  storyCountry: string | null;
  storyLocation: string | null;
  confidence: number;
  method: "explicit_place" | "unknown";
  evidence: GeoEvidence[];
}

const REGION_TO_COUNTRY: Record<string, string> = {
  GB: "GB",
  UK: "GB",
  US: "US",
  AU: "AU",
  IN: "IN",
  NZ: "NZ",
  QA: "QA",
  CA: "CA",
  IE: "IE",
  FR: "FR",
  DE: "DE",
  ES: "ES",
  IT: "IT",
  NL: "NL",
  SG: "SG",
  ZA: "ZA",
  NG: "NG",
  KE: "KE",
  GH: "GH",
  JP: "JP",
  CN: "CN",
  RU: "RU",
  UA: "UA",
  IL: "IL",
  TR: "TR",
  BR: "BR",
  MX: "MX",
  PK: "PK",
  BD: "BD",
  LK: "LK",
  AE: "AE",
  SA: "SA",
  EG: "EG",
  GLOBAL: "GLOBAL",
};

/** Normalise a registry region ("GB", "UK", "us", "GLOBAL") to an ISO-like publisher country code. */
export function publisherCountryFor(region: string | undefined | null): { country: string; region: string } {
  const raw = (region ?? "GLOBAL").toString().trim().toUpperCase();
  return { country: REGION_TO_COUNTRY[raw] ?? (raw.length === 2 ? raw : "GLOBAL"), region: raw || "GLOBAL" };
}

interface PlaceDef {
  terms: string[];
  country: string;
  location: string;
}

// Broad but explicit place lexicon: only unambiguous place names/adjectives (no ambiguous party/city homonyms).
const PLACES: PlaceDef[] = [
  { terms: ["united kingdom", "uk", "britain", "british"], country: "GB", location: "United Kingdom" },
  { terms: ["england", "english"], country: "GB", location: "England" },
  { terms: ["london", "londoner", "londoners"], country: "GB", location: "London" },
  { terms: ["manchester", "birmingham", "liverpool", "leeds", "bristol", "newcastle", "sheffield"], country: "GB", location: "England" },
  { terms: ["scotland", "scottish", "edinburgh", "glasgow", "holyrood"], country: "GB", location: "Scotland" },
  { terms: ["wales", "welsh", "cardiff", "senedd"], country: "GB", location: "Wales" },
  { terms: ["northern ireland", "northern irish", "belfast", "stormont"], country: "GB", location: "Northern Ireland" },
  { terms: ["united states", "usa", "u.s.", "america", "american", "americans"], country: "US", location: "United States" },
  { terms: ["washington", "new york", "california", "texas", "florida", "chicago", "los angeles"], country: "US", location: "United States" },
  { terms: ["australia", "australian", "sydney", "melbourne", "canberra"], country: "AU", location: "Australia" },
  { terms: ["new zealand", "wellington", "auckland"], country: "NZ", location: "New Zealand" },
  { terms: ["india", "indian", "delhi", "mumbai", "kolkata", "chennai"], country: "IN", location: "India" },
  { terms: ["canada", "canadian", "toronto", "ottawa", "vancouver"], country: "CA", location: "Canada" },
  { terms: ["ireland", "irish", "dublin"], country: "IE", location: "Ireland" },
  { terms: ["france", "french", "paris"], country: "FR", location: "France" },
  { terms: ["germany", "german", "berlin"], country: "DE", location: "Germany" },
  { terms: ["spain", "spanish", "madrid"], country: "ES", location: "Spain" },
  { terms: ["italy", "italian", "rome"], country: "IT", location: "Italy" },
  { terms: ["ukraine", "ukrainian", "kyiv", "kiev"], country: "UA", location: "Ukraine" },
  { terms: ["russia", "russian", "moscow"], country: "RU", location: "Russia" },
  { terms: ["israel", "israeli", "jerusalem"], country: "IL", location: "Israel" },
  { terms: ["gaza", "palestine", "palestinian"], country: "PS", location: "Gaza / Palestine" },
  { terms: ["south africa", "johannesburg", "cape town"], country: "ZA", location: "South Africa" },
  { terms: ["nigeria", "nigerian", "lagos", "abuja"], country: "NG", location: "Nigeria" },
  { terms: ["kenya", "kenyan", "nairobi"], country: "KE", location: "Kenya" },
  { terms: ["ghana", "ghanaian", "accra"], country: "GH", location: "Ghana" },
  { terms: ["singapore"], country: "SG", location: "Singapore" },
  { terms: ["japan", "japanese", "tokyo"], country: "JP", location: "Japan" },
  { terms: ["china", "chinese", "beijing", "shanghai"], country: "CN", location: "China" },
  { terms: ["brazil", "brazilian", "brasilia"], country: "BR", location: "Brazil" },
  { terms: ["mexico", "mexican"], country: "MX", location: "Mexico" },
  { terms: ["pakistan", "pakistani"], country: "PK", location: "Pakistan" },
  { terms: ["bangladesh", "dhaka"], country: "BD", location: "Bangladesh" },
  { terms: ["qatar", "doha"], country: "QA", location: "Qatar" },
  { terms: ["saudi arabia", "riyadh"], country: "SA", location: "Saudi Arabia" },
  { terms: ["egypt", "cairo"], country: "EG", location: "Egypt" },
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-word/phrase matcher that tolerates punctuation but not partial words ("uk" won't match "duke"). */
function hasTerm(haystackLower: string, term: string): boolean {
  const t = term.toLowerCase();
  const rx = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(t)}(?:$|[^a-z0-9])`, "i");
  return rx.test(haystackLower);
}

export function geoTagFor(input: {
  title: string;
  excerpt?: string | null;
  publisher?: Publisher | null;
  feed?: Pick<Feed, "region"> | null;
}): GeoTag {
  const regionRaw = input.publisher?.region ?? input.feed?.region ?? "GLOBAL";
  const { country, region } = publisherCountryFor(regionRaw);
  const headline = (input.title ?? "").toLowerCase();
  const excerpt = (input.excerpt ?? "").toLowerCase();
  const evidence: GeoEvidence[] = [];
  const countryCounts = new Map<string, { n: number; firstIdx: number; location: string }>();
  let order = 0;
  for (const place of PLACES) {
    let matchedPlace = false;
    for (const term of place.terms) {
      const inHeadline = hasTerm(headline, term);
      const inExcerpt = !inHeadline && hasTerm(excerpt, term);
      if (inHeadline || inExcerpt) {
        evidence.push({ term, country: place.country, where: inHeadline ? "headline" : "excerpt" });
        matchedPlace = true;
        order++;
      }
    }
    if (matchedPlace) {
      const prev = countryCounts.get(place.country);
      if (prev) prev.n += 1;
      else countryCounts.set(place.country, { n: 1, firstIdx: order, location: place.location });
    }
  }
  const hits = evidence.length;
  if (hits === 0) {
    return {
      version: GEO_VERSION,
      publisherCountry: country,
      publisherRegion: region,
      storyCountry: null,
      storyLocation: null,
      confidence: 0.2,
      method: "unknown",
      evidence: [],
    };
  }
  // Pick most frequent story country; tie-break by first mention order.
  const ranked = [...countryCounts.entries()].sort((a, b) => b[1].n - a[1].n || a[1].firstIdx - b[1].firstIdx);
  const [storyCountry, info] = ranked[0];
  return {
    version: GEO_VERSION,
    publisherCountry: country,
    publisherRegion: region,
    storyCountry,
    storyLocation: info.location,
    confidence: Math.min(0.95, Math.round((0.5 + 0.1 * hits) * 100) / 100),
    method: "explicit_place",
    evidence: evidence.slice(0, 12),
  };
}
