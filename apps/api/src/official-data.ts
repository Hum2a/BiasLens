/** Reads official statistics after an update, and only when a new release is due (PRJ-5666). */
import { OFFICIAL_SERIES, checkOfficialFigures, mergeOfficialSeries, officialSeriesUrl, parseOnsSeries, type OfficialCheckInput, type OfficialData, type OfficialSeriesId } from "@biaslens/core";
import { RobotsManager, type SafeFetcher } from "@biaslens/ingestion";
import type { Store } from "./store";

export const OFFICIAL_DATA_KEY = "official_data";
/** The 06:00 update runs before the 07:00 release, so the 13:00 one must be free to look again. */
const RETRY_MS = 5 * 3_600_000;
const MAX_AGE_MS = 31 * 86_400_000;

export async function heldOfficialData(store: Store): Promise<OfficialData> {
  const v = (await store.getRuntimeSetting(OFFICIAL_DATA_KEY)) as OfficialData | null | undefined;
  return v && typeof v === "object" && v.series ? v : { series: {} };
}

/** Checks reports against what is held. The figures are only loaded when a report has something to compare. */
export async function checkReports<T extends OfficialCheckInput>(store: Store, reports: T[]) {
  const some = reports.filter((r) => checkOfficialFigures(r, { series: {} }).length);
  if (!some.length) return [];
  const data = await heldOfficialData(store);
  return some.flatMap((r) => checkOfficialFigures(r, data).map((check) => ({ report: r, check })));
}

/** One series failing leaves what was held and does not stop the others. */
export async function refreshOfficialData(opts: { store: Store; fetcher: SafeFetcher; now?: Date }): Promise<{ read: OfficialSeriesId[]; failed: { id: OfficialSeriesId; error: string }[] }> {
  const now = opts.now ?? new Date();
  const data = await heldOfficialData(opts.store);
  const robots = new RobotsManager(opts.fetcher);
  const read: OfficialSeriesId[] = [];
  const failed: { id: OfficialSeriesId; error: string }[] = [];
  for (const id of Object.keys(OFFICIAL_SERIES) as OfficialSeriesId[]) {
    const held = data.series[id];
    const age = held ? now.getTime() - Date.parse(held.checkedAt) : Infinity;
    if (held && (age < RETRY_MS || (held.nextRelease && Date.parse(held.nextRelease) > now.getTime() && age < MAX_AGE_MS))) continue;
    try {
      const files = [];
      for (const path of OFFICIAL_SERIES[id].paths) {
        const url = `${officialSeriesUrl(path)}/data`;
        const ok = await robots.check(url);
        if (!ok.allowed) throw new Error(ok.reason ?? "not allowed by robots file");
        files.push(parseOnsSeries(id, JSON.parse((await opts.fetcher.fetchText(url, { accept: "application/json" })).body)));
      }
      data.series[id] = mergeOfficialSeries(held, id, files, now.toISOString());
      read.push(id);
    } catch (err) {
      failed.push({ id, error: String((err as Error)?.message ?? err).slice(0, 200) });
    }
  }
  if (read.length) await opts.store.saveRuntimeSetting(OFFICIAL_DATA_KEY, data, "ingestion", now.toISOString());
  return { read, failed };
}
