/** Source role registry + authority weights: primary / wire / aggregator / outlet / satire (PRJ-5790). */
import { SATIRE_SOURCES } from "./satire";

export const SOURCE_ROLES_VERSION = "source-roles-v1";
export type SourceRole = "primary" | "wire" | "aggregator" | "outlet" | "satire";

export const SOURCE_ROLE_WEIGHTS: Record<SourceRole, number> = {
  primary: 1.0,
  outlet: 0.75,
  wire: 0.6,
  aggregator: 0.35,
  satire: 0.1,
};

interface RoleDef {
  role: SourceRole;
  name: string;
  ids: string[];
  domains: string[];
  aliases: string[];
}

export const SOURCE_ROLE_REGISTRY: RoleDef[] = [
  // Primary / official sources
  { role: "primary", name: "GOV.UK", ids: ["gov-uk", "govuk"], domains: ["gov.uk"], aliases: ["gov.uk", "government uk"] },
  { role: "primary", name: "ONS", ids: ["ons"], domains: ["ons.gov.uk"], aliases: ["office for national statistics", "ons"] },
  { role: "primary", name: "UK Parliament", ids: ["parliament", "uk-parliament"], domains: ["parliament.uk"], aliases: ["parliament"] },
  { role: "primary", name: "WHO", ids: ["who"], domains: ["who.int"], aliases: ["world health organization", "who"] },
  { role: "primary", name: "UN", ids: ["un", "united-nations"], domains: ["un.org", "news.un.org"], aliases: ["united nations", "un news"] },
  { role: "primary", name: "NASA", ids: ["nasa"], domains: ["nasa.gov"], aliases: ["nasa"] },
  { role: "primary", name: "CDC", ids: ["cdc"], domains: ["cdc.gov"], aliases: ["cdc"] },
  { role: "primary", name: "ECDC", ids: ["ecdc"], domains: ["ecdc.europa.eu"], aliases: ["ecdc"] },
  { role: "primary", name: "USGS", ids: ["usgs"], domains: ["usgs.gov"], aliases: ["usgs"] },
  { role: "primary", name: "Met Office", ids: ["met-office"], domains: ["metoffice.gov.uk"], aliases: ["met office"] },
  { role: "primary", name: "NHS", ids: ["nhs"], domains: ["nhs.uk", "england.nhs.uk"], aliases: ["nhs england", "nhs uk"] },
  { role: "primary", name: "Bank of England", ids: ["bank-of-england"], domains: ["bankofengland.co.uk"], aliases: ["bank of england"] },
  { role: "primary", name: "European Commission", ids: ["european-commission"], domains: ["ec.europa.eu", "ec.europa.eu"], aliases: ["european commission"] },
  // Wire agencies
  { role: "wire", name: "Reuters", ids: ["reuters"], domains: ["reuters.com"], aliases: ["reuters", "thomson reuters"] },
  { role: "wire", name: "Associated Press", ids: ["ap", "associated-press"], domains: ["apnews.com"], aliases: ["associated press", "ap news", "ap"] },
  { role: "wire", name: "AFP", ids: ["afp"], domains: ["afp.com"], aliases: ["afp", "agence france-presse"] },
  { role: "wire", name: "PA Media", ids: ["pa-media", "pa"], domains: ["pamedia.com"], aliases: ["pa media", "press association"] },
  { role: "wire", name: "Bloomberg", ids: ["bloomberg"], domains: ["bloomberg.com"], aliases: ["bloomberg"] },
  { role: "wire", name: "DPA", ids: ["dpa"], domains: ["dpa.com"], aliases: ["dpa", "deutsche presse-agentur"] },
  // Aggregators
  { role: "aggregator", name: "GDELT", ids: ["gdelt"], domains: ["gdeltproject.org"], aliases: ["gdelt"] },
  { role: "aggregator", name: "Google News", ids: ["google-news"], domains: ["news.google.com"], aliases: ["google news"] },
  { role: "aggregator", name: "NewsAPI", ids: ["newsapi"], domains: ["newsapi.org"], aliases: ["newsapi"] },
  { role: "aggregator", name: "Currents", ids: ["currents"], domains: ["currentsapi.services"], aliases: ["currents api"] },
  { role: "aggregator", name: "Mediastack", ids: ["mediastack"], domains: ["mediastack.com"], aliases: ["mediastack"] },
];

export interface InferredSourceRole {
  version: string;
  sourceId: string;
  role: SourceRole;
  roleName: string;
  weight: number;
  matched: string | null;
}

/** Infer a source's role and authority weight from registry ids/names/domains. Deterministic. */
export function inferSourceRole(input: { sourceId?: string | null; sourceName?: string | null; url?: string | null }): InferredSourceRole {
  const sourceId = (input.sourceId ?? "").toLowerCase();
  let host = "";
  try {
    if (input.url) host = new URL(input.url).hostname.toLowerCase();
  } catch {
    host = "";
  }
  const name = (input.sourceName ?? "").toLowerCase();
  const hay = `${sourceId} ${name} ${host}`;
  // Satire registry first (so satire is never treated as a straight outlet/wire).
  for (const s of SATIRE_SOURCES) {
    if (s.domains.some((d) => host === d || host.endsWith(`.${d}`)) || s.aliases.some((a) => sourceId === a.replace(/\s+/g, "-") || name === a || hay.includes(a))) {
      return { version: SOURCE_ROLES_VERSION, sourceId: sourceId || s.id, role: "satire", roleName: s.name, weight: SOURCE_ROLE_WEIGHTS.satire, matched: s.name };
    }
  }
  for (const def of SOURCE_ROLE_REGISTRY) {
    if (
      def.ids.some((id) => sourceId === id || sourceId.startsWith(`${id}-`)) ||
      def.domains.some((d) => host === d || host.endsWith(`.${d}`)) ||
      def.aliases.some((a) => name === a)
    ) {
      return { version: SOURCE_ROLES_VERSION, sourceId, role: def.role, roleName: def.name, weight: SOURCE_ROLE_WEIGHTS[def.role], matched: def.name };
    }
  }
  return { version: SOURCE_ROLES_VERSION, sourceId, role: "outlet", roleName: input.sourceName ?? input.sourceId ?? "outlet", weight: SOURCE_ROLE_WEIGHTS.outlet, matched: null };
}
