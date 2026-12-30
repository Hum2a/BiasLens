/**
 * Compare a statistic in a report with the official figure known when it was published (PRJ-5666).
 *
 * UK figures from the Office for National Statistics (Open Government Licence v3.0). A figure can be revised, so every
 * published value is kept with its date. Anything unclear is "unverified": a wrong "mismatch" would accuse a true report.
 */
import { extractNamedEntities } from "./ner";

export const OFFICIAL_DATA_VERSION = "official-data-v1";

export type OfficialSeriesId = "cpi" | "cpih" | "rpi" | "unemployment" | "pay_total" | "pay_regular" | "gdp_quarter";

/** One value for one period, as published on a date. A revision is another entry for the same period. */
export interface OfficialValue {
  /** Last month of the period: "2026-11". Quarters use their last month too. */
  period: string;
  value: number;
  published: string;
}
export interface OfficialSeries {
  id: OfficialSeriesId;
  values: OfficialValue[];
  /** Date of the next release, when known. After it, what is held may be out of date. */
  nextRelease: string | null;
  checkedAt: string;
  /** ONS overwrites a revised value, so for reports before this the first value may be missing. They are never called wrong. */
  completeFrom: string;
}
export interface OfficialData {
  series: Partial<Record<OfficialSeriesId, OfficialSeries>>;
}

const ONS = "https://www.ons.gov.uk/";
/** Where each figure comes from. GDP has two: the first estimate, and the fuller one that revises it. */
export const OFFICIAL_SERIES: Record<OfficialSeriesId, { name: string; paths: string[]; quarterly?: boolean; centred?: boolean }> = {
  cpi: { name: "CPI inflation, annual rate", paths: ["economy/inflationandpriceindices/timeseries/d7g7/mm23"] },
  cpih: { name: "CPIH inflation, annual rate", paths: ["economy/inflationandpriceindices/timeseries/l55o/mm23"] },
  rpi: { name: "RPI inflation, annual rate", paths: ["economy/inflationandpriceindices/timeseries/czbh/mm23"] },
  // Published for three months but filed under the middle one.
  unemployment: { name: "Unemployment rate, aged 16 and over", paths: ["employmentandlabourmarket/peoplenotinwork/unemployment/timeseries/mgsx/lms"], centred: true },
  pay_total: { name: "Annual growth in total pay, three-month average", paths: ["employmentandlabourmarket/peopleinwork/earningsandworkinghours/timeseries/kac3/lms"] },
  pay_regular: { name: "Annual growth in regular pay, three-month average", paths: ["employmentandlabourmarket/peopleinwork/earningsandworkinghours/timeseries/kai9/lms"] },
  gdp_quarter: { name: "GDP growth on the previous quarter", paths: ["economy/grossdomesticproductgdp/timeseries/ihyq/pn2", "economy/grossdomesticproductgdp/timeseries/ihyq/qna"], quarterly: true },
};
export const officialSeriesUrl = (path: string) => `${ONS}${path}`;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthOf = (name: string) => MONTHS.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3)));
const periodOf = (year: number, month: number) => `${year + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`;
const KEEP = 20;

/** Read one ONS time series file. Throws when it is not in the expected form, so nothing doubtful is stored. */
export function parseOnsSeries(id: OfficialSeriesId, json: unknown): { values: OfficialValue[]; nextRelease: string | null } {
  const spec = OFFICIAL_SERIES[id];
  const j = json as { description?: { nextRelease?: string }; months?: unknown; quarters?: unknown } | null;
  const rows = spec.quarterly ? j?.quarters : j?.months;
  if (!Array.isArray(rows) || !rows.length) throw new Error(`ONS ${id}: no values`);
  const values = rows.slice(-KEEP).map((r: { date?: string; value?: string; updateDate?: string }) => {
    const m = /^(\d{4}) (?:Q([1-4])|([A-Z]{3}))$/.exec(String(r.date ?? "").trim());
    const month = m?.[2] ? Number(m[2]) * 3 - 1 : m?.[3] ? monthOf(m[3]) : -1;
    const value = Number(r.value);
    if (!m || month < 0 || String(r.value ?? "").trim() === "" || !Number.isFinite(value) || Number.isNaN(Date.parse(String(r.updateDate)))) throw new Error(`ONS ${id}: unexpected value`);
    return { period: periodOf(Number(m[1]), month + (spec.centred ? 1 : 0)), value, published: new Date(String(r.updateDate)).toISOString() };
  });
  const next = Date.parse(`${j?.description?.nextRelease ?? ""} UTC`);
  return { values, nextRelease: Number.isNaN(next) ? null : new Date(next).toISOString() };
}

/** Add what was just read to what is held. A changed value is added beside the old one, never over it. */
export function mergeOfficialSeries(held: OfficialSeries | undefined, id: OfficialSeriesId, read: { values: OfficialValue[]; nextRelease: string | null }[], checkedAt: string): OfficialSeries {
  const all = [...(held?.values ?? [])];
  for (const v of read.flatMap((r) => r.values).sort((a, b) => a.published.localeCompare(b.published))) {
    const then = all.filter((x) => x.period === v.period && x.published <= v.published).sort((a, b) => a.published.localeCompare(b.published)).at(-1);
    if (then?.value !== v.value) all.push({ ...v });
  }
  const periods = [...new Set(all.map((v) => v.period))].sort().slice(-KEEP);
  const next = read.map((r) => r.nextRelease).filter((d): d is string => !!d && d > checkedAt).sort()[0] ?? null;
  return { id, values: all.filter((v) => periods.includes(v.period)).sort((a, b) => a.period.localeCompare(b.period) || a.published.localeCompare(b.published)), nextRelease: next, checkedAt, completeFrom: held?.completeFrom ?? all.map((v) => v.published).sort().at(-1)! };
}

/** The value for each period as it stood at a moment, oldest first. */
function knownAt(series: OfficialSeries, at: string): OfficialValue[] {
  const last = new Map<string, OfficialValue>();
  for (const v of series.values) if (v.published <= at && (last.get(v.period)?.published ?? "") <= v.published) last.set(v.period, v);
  return [...last.values()].sort((a, b) => a.period.localeCompare(b.period));
}

export type OfficialCheckStatus = "match" | "earlier_figure" | "mismatch" | "unverified";
export interface OfficialCheck {
  /** The words the figure was read from. */
  text: string;
  claimed: number;
  series: OfficialSeriesId;
  measure: string;
  /** earlier_figure: right for the period before the latest one. unverified: could not be compared, which says nothing about whether it is true. */
  status: OfficialCheckStatus;
  reason: string;
  official: (OfficialValue & { url: string }) | null;
}

export interface OfficialCheckInput {
  title: string;
  excerpt?: string | null;
  publishedAt: string;
  /** Region of the outlet. A British outlet that names no place means the UK. */
  region?: string | null;
}

const UK = /\b(?:UK|U\.K\.|United Kingdom|Britain|British|Office for National Statistics|ONS|Bank of England|RPI|CPIH)(?!\w)/;
const ELSEWHERE = /\b(?:US|U\.S\.|USA|American?|Fed|Federal Reserve|[Ee]uro ?[Zz]one|[Ee]uro [Aa]rea|EU|European?|Scotland|Scottish|Wales|Welsh|Northern Ireland|Irish|Ireland|London|German|French|Italian|Spanish|Turkish|Indian|Chinese|Japanese|Canadian|Australian|Russian|Argentin\w+|Nigerian|Pakistani|global|worldwide|OECD|G7|G20|RBA|RBI|ECB|states?)(?!\w)|\bworld['’]s\b/;
/** "in Turkey": some other place, whether or not we know its name. */
const IN_SOMEWHERE = new RegExp(`\\bin (?:the )?(?!UK\\b|U\\.K|United Kingdom|Britain|${MONTHS.map((m) => m[0]!.toUpperCase() + m.slice(1, 3)).join("|")}|Q[1-4]|Three|First|Second|Third|Fourth|Final|Last|Latest|Year|Line)\\p{Lu}`, "u");
const UK_PLACE = /^(?:uk|united kingdom|britain|great britain)$/i;
const PCT = /([-−]?\d+(?:\.\d+)?)\s?(?:%|per ?cent\b|pct?\b)/gi;
const NOT_YET = /\b(?:forecast\w*|expect\w*|predict\w*|project(?:ed|ion|ions|s)|could|may|might|will|would|should|target\w*|set to|likely|on track|fears?|if|estimate[sd]? (?:to|that)|aims?|goal|pledge\w*|promis\w*)\b/i;
const PAST = /\b(?:in|since|during|from|of) (?:19|20)\d\d\b|\b(?:peak\w*|last year|a year (?:ago|earlier)|years? ago|decade|under (?:the )?(?:Tories|Labour|Conservatives)|average of|averaged|cumulative|in total)\b/i;
const NARROW = /\b(?:core|food|grocery|groceries|shop|services?|goods|house|housing|rent(?:al)?|energy|fuel|producer|factory|wholesale|medical|grade|shrink\w*|youth|young\w*|graduates?|women|men|female|male|long-term|public[- ]sector|private[- ]sector|real|minimum|living|per (?:head|capita|person)|annuali[sz]ed|above|beat\w*)[- ](?:\w+ )?(?:inflation|unemployment|joblessness|wages?|pay|earnings|GDP|growth)\b|\b(?:inflation|unemployment)[- ](?:busting|linked|beating|among|for)\b/i;
const MEASURES: { re: RegExp; ids: OfficialSeriesId[]; growth?: boolean }[] = [
  { re: /\bCPIH\b/, ids: ["cpih"] },
  { re: /\bRPI\b|\bretail prices? index\b/i, ids: ["rpi"] },
  { re: /\binflation\b|\bCPI\b|\bconsumer prices? index\b/i, ids: ["cpi"] },
  { re: /\bunemployment\b|\bjobless(?:ness)? rate\b/i, ids: ["unemployment"] },
  { re: /\b(?:regular (?:pay|wages?|earnings)|(?:pay|wages?|earnings) (?:growth )?excluding bonuses)\b/i, ids: ["pay_regular"], growth: true },
  { re: /\b(?:total (?:pay|earnings)|(?:pay|wages?|earnings) (?:growth )?including bonuses)\b/i, ids: ["pay_total"], growth: true },
  { re: /\b(?:wage|pay|earnings) growth\b|\b(?:average )?(?:wages|earnings|pay) (?:grew|rose|increased|up)\b/i, ids: ["pay_regular", "pay_total"], growth: true },
  { re: /\bGDP\b|\beconom(?:y|ic) (?:growth|grew|grows|expand\w*|shr[aiu]nk\w*|contract\w*)\b/i, ids: ["gdp_quarter"], growth: true },
];

const label = (id: OfficialSeriesId, period: string) => {
  const [y, m] = period.split("-").map(Number) as [number, number];
  const name = (i: number) => MONTHS[(i + 12) % 12]!.replace(/^./, (c) => c.toUpperCase());
  const span = id === "cpi" || id === "cpih" || id === "rpi" ? name(m - 1) : `${name(m - 3)} to ${name(m - 1)}`;
  return `${span} ${y}`;
};

/** The period a clause names, as its last month. "none" when it names none, null when it names one we cannot place. */
function namedPeriod(clause: string, id: OfficialSeriesId, at: string): string | "none" | null {
  const now = new Date(at);
  const latest = (month: number, year?: string) => {
    const y = year ? Number(year) : now.getUTCFullYear() - (month > now.getUTCMonth() ? 1 : 0);
    return periodOf(y, month);
  };
  const name = `(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")}|sept)`;
  const to = new RegExp(`\\b(?:to|until|and|[-–]) ?${name}\\b(?: ((?:19|20)\\d\\d))?`, "i").exec(clause);
  const quarter = /\b(?:(first|second|third|fourth|final|last) quarter|Q([1-4]))\b(?: (?:of )?((?:19|20)\d\d))?/i.exec(clause);
  if (id === "gdp_quarter") {
    if (quarter) {
      const word = quarter[1]?.toLowerCase();
      if (word === "last") return "none";
      const q = quarter[2] ? Number(quarter[2]) : { first: 1, second: 2, third: 3, fourth: 4, final: 4 }[word!]!;
      return latest(q * 3 - 1, quarter[3]);
    }
    const month = to && /\b(?:three|3) months\b|\bbetween\b|\bfrom\b/i.test(clause) ? monthOf(to[1]!) : -1;
    // A bare "GDP grew 0.2%" may be the monthly figure, which is not held.
    return month >= 0 && month % 3 === 2 ? latest(month, to![2]) : null;
  }
  if (quarter) return null;
  const single = to ?? new RegExp(`\\b(?:in|for|during|of) (?:the (?:year|12 months|month|three months) (?:to|of) )?${name}\\b(?: ((?:19|20)\\d\\d))?`, "i").exec(clause);
  // "May" is also a verb, but only "in May" and "to May" get this far.
  return single ? latest(monthOf(single[1]!), single[2]) : "none";
}

interface Claim { text: string; value: number; decimals: number; about: "exact" | "about" | "over" | "under" | "nearly"; ids: OfficialSeriesId[]; problem: string | null }

function claimsIn(text: string): Claim[] {
  const out: Claim[] = [];
  for (const clause of text.split(/(?<=[.!?;:|])\s+|,\s+|\s[-–—]\s|\s(?:as|while|but|whereas|despite|after|before|although)\s/)) {
    // The first list entry that fits wins, so "CPIH inflation" is not also read as CPI.
    const measure = MEASURES.find((m) => m.re.test(clause));
    if (!measure) continue;
    const found = [...clause.matchAll(PCT)].flatMap((m) => {
      const before = clause.slice(0, m.index).trimEnd();
      if (/\bfrom$/i.test(before)) return [];
      if (/\bby$/i.test(before) && !measure.growth) return [];
      const decimals = m[1]!.split(".")[1]?.length ?? 0;
      const about = /\b(?:nearly|almost|just under|just below|close to|approaching)$/i.test(before) ? "nearly" : /\b(?:over|above|more than|exceed\w*|topp\w*)$/i.test(before) ? "over" : /\b(?:under|below|less than)$/i.test(before) ? "under" : /\b(?:about|around|roughly|some)$/i.test(before) ? "about" : "exact";
      const down = measure.growth && /\b(?:shr[aiu]nk\w*|contract\w*|fell|falls?|declin\w*|down)\b/i.test(before) && !/\bto$/i.test(before);
      const value = Number(m[1]!.replace("−", "-"));
      return [{ value: down ? -Math.abs(value) : value, decimals, about: about as Claim["about"] }];
    });
    if (!found.length) continue;
    const problem = NARROW.test(clause) ? "It is about a narrower measure than the one held." : NOT_YET.test(clause) ? "It reads as a forecast, a target or a possibility." : PAST.test(clause) ? "It is about an earlier year or a longer period." : found.length > 1 ? "The sentence gives more than one percentage." : null;
    out.push({ text: clause.trim().slice(0, 200), ...found[0]!, ids: measure.ids, problem });
  }
  return out;
}

const agrees = (c: Claim, actual: number) => {
  const same = Number(actual.toFixed(c.decimals)) === c.value;
  if (c.about === "exact" || same) return same;
  const gap = actual - c.value;
  return c.about === "over" ? gap > 0 : c.about === "under" ? gap < 0 : c.about === "nearly" ? gap < 0 && gap >= -0.3 - 1e-9 : Math.abs(gap) <= 0.3 + 1e-9;
};

/** Compare every UK statistic we hold a series for. Reports with none give an empty list. */
export function checkOfficialFigures(report: OfficialCheckInput, data: OfficialData): OfficialCheck[] {
  const whole = `${report.title} ${report.excerpt ?? ""}`;
  const claims = [...claimsIn(report.title), ...claimsIn(report.excerpt ?? "")];
  if (!claims.length) return [];
  const uk = UK.test(whole);
  const other = ELSEWHERE.test(whole) || IN_SOMEWHERE.test(whole) || extractNamedEntities(whole).entities.some((e) => e.type === "place" && !UK_PLACE.test(e.name));
  if (!uk && (other || report.region !== "GB")) return [];
  const at = new Date(report.publishedAt).toISOString();
  const checks = claims.map((c): OfficialCheck => {
    const first = c.ids[0]!;
    const base = { text: c.text, claimed: c.value, series: first, measure: OFFICIAL_SERIES[first].name, official: null };
    const unsure = (reason: string): OfficialCheck => ({ ...base, status: "unverified", reason });
    if (c.problem) return unsure(c.problem);
    if (uk && other) return unsure("The report also names another place, so the figure may not be for the UK.");
    let result: OfficialCheck | null = null;
    for (const id of c.ids) {
      const series = data.series[id];
      const known = series ? knownAt(series, at) : [];
      if (!series || !known.length) return result?.status === "match" ? result : unsure("No official figure is held for when this was published.");
      const wanted = namedPeriod(c.text, id, at);
      if (wanted === null) return unsure("The period it covers is not clear, or is not one we hold.");
      const now = wanted === "none" ? known.at(-1)! : known.find((v) => v.period === wanted);
      if (!now) return unsure("The figure for that period is not held, or was not out when this was published.");
      const of = (v: OfficialValue) => ({ ...v, url: officialSeriesUrl(OFFICIAL_SERIES[id].paths.at(-1)!) });
      const say = (v: OfficialValue) => `${v.value}% for ${label(id, v.period)}, published ${v.published.slice(0, 10)}`;
      const mine = { ...base, series: id, measure: OFFICIAL_SERIES[id].name };
      if (agrees(c, now.value)) return { ...mine, status: "match", reason: `The official figure was ${say(now)}.`, official: of(now) };
      if (at < series.completeFrom) {
        result ??= unsure("The figure first published then may have been revised since, and the first value is not held.");
        continue;
      }
      const prior = known.at(-2);
      if (wanted === "none" && prior && agrees(c, prior.value)) result ??= { ...mine, status: "earlier_figure", reason: `This was the figure before the latest one: ${say(prior)}. The latest was ${say(now)}.`, official: of(prior) };
      // Past the next release date with nothing newer read, the report may be right and we may be behind.
      else if (wanted === "none" && (!series.nextRelease || series.nextRelease <= at)) result ??= unsure("A newer official figure was due by then and has not been read yet.");
      else if (!uk) result ??= unsure("The report does not say it is about the UK.");
      else result ??= { ...mine, status: "mismatch", reason: `The official figure was ${say(now)}.`, official: of(now) };
    }
    return result!;
  });
  // A headline and its excerpt often repeat one figure.
  return checks.filter((c, i) => checks.findIndex((x) => x.series === c.series && x.claimed === c.claimed && x.status === c.status) === i);
}
