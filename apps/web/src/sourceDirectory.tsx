/** Every outlet with search, filters and a lean map (PRJ-5978). Follow and mute are the same settings the headlines use. */
import { useContext, useEffect, useMemo, useState } from "react";
import { asLoadError, Failure, getJson, type LoadError } from "./load";
import { SourceControls, SourcePrefsContext } from "./sourcePrefs";

export interface DirectoryOutlet {
  id: string;
  name: string;
  active: boolean;
  /** BiasLens's own estimate, -100 (left) to +100 (right). Null when there is none. */
  lean: number | null;
  ownership: string;
  ownershipType: string;
  region: string;
  language: string;
  verticals: string[];
}

export interface DirectoryFilters {
  q: string;
  country: string;
  language: string;
  topic: string;
  type: string;
  show: "" | "followed" | "muted" | "off";
}

export const NO_FILTERS: DirectoryFilters = { q: "", country: "", language: "", topic: "", type: "", show: "" };
const KEYS = Object.keys(NO_FILTERS) as (keyof DirectoryFilters)[];
const SHOW = ["followed", "muted", "off"];

/** Filters live after "#sources?" so a filtered list can be bookmarked or shared. */
export function readFilters(hash: string): DirectoryFilters {
  const p = new URLSearchParams(hash.startsWith("#sources?") ? hash.slice("#sources?".length) : "");
  const out = Object.fromEntries(KEYS.map((k) => [k, p.get(k) ?? ""])) as unknown as DirectoryFilters;
  return SHOW.includes(out.show) ? out : { ...out, show: "" };
}

export function filtersHash(f: DirectoryFilters): string {
  const p = new URLSearchParams(KEYS.filter((k) => f[k].trim()).map((k) => [k, f[k]]));
  return p.size ? `#sources?${p}` : "#sources";
}

export function filterOutlets(outlets: DirectoryOutlet[], f: DirectoryFilters, prefs: { followed: string[]; muted: string[] }): DirectoryOutlet[] {
  const q = f.q.trim().toLowerCase();
  return outlets
    .filter(
      (o) =>
        (f.show === "off" ? !o.active : o.active) &&
        (!q || `${o.name} ${o.ownership}`.toLowerCase().includes(q)) &&
        (!f.country || o.region === f.country) &&
        (!f.language || o.language === f.language) &&
        (!f.topic || o.verticals.includes(f.topic)) &&
        (!f.type || o.ownershipType === f.type) &&
        (f.show !== "followed" || prefs.followed.includes(o.name)) &&
        (f.show !== "muted" || prefs.muted.includes(o.name)),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Places outlets on the map. Any that would overlap go one row up. */
export function placeOnMap(outlets: DirectoryOutlet[], minGap = 14): { outlet: DirectoryOutlet; x: number; row: number }[] {
  const rows: number[] = [];
  return outlets
    .filter((o) => o.lean !== null)
    .sort((a, b) => a.lean! - b.lean! || a.name.localeCompare(b.name))
    .map((outlet) => {
      const free = rows.findIndex((last) => outlet.lean! - last >= minGap);
      const row = free < 0 ? rows.length : free;
      rows[row] = outlet.lean!;
      return { outlet, x: (outlet.lean! + 100) / 2, row };
    });
}

const TYPES: Record<string, string> = { public: "Public broadcaster", commercial: "Commercial", nonprofit: "Non-profit", international_org: "International body", government: "Government", "state-funded": "State-funded", aggregator: "Collects from others", unknown: "Unknown" };
const typeName = (t: string) => TYPES[t] ?? t;
const nameOf = (kind: "region" | "language", code: string) => {
  if (code === "GLOBAL") return "Worldwide";
  try {
    return new Intl.DisplayNames(["en-GB"], { type: kind }).of(code) ?? code;
  } catch {
    return code;
  }
};
const country = (code: string) => nameOf("region", code);
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

export function SourceDirectory() {
  const [outlets, setOutlets] = useState<DirectoryOutlet[] | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  const [tries, setTries] = useState(0);
  const [filters, setFilters] = useState(() => readFilters(window.location.hash));
  const prefs = useContext(SourcePrefsContext)?.prefs ?? { followed: [], muted: [] };

  useEffect(() => {
    let cancelled = false;
    setError(null);
    getJson("/api/v1/sources").then(
      (j) => !cancelled && setOutlets(j.publishers),
      (e) => !cancelled && setError(asLoadError(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [tries]);

  useEffect(() => {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${filtersHash(filters)}`);
  }, [filters]);
  useEffect(() => {
    const onHash = () => window.location.hash.startsWith("#sources") && setFilters(readFilters(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => {
      window.removeEventListener("hashchange", onHash);
      if (window.location.hash.startsWith("#sources")) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    };
  }, []);

  const shown = useMemo(() => filterOutlets(outlets ?? [], filters, prefs), [outlets, filters, prefs]);
  const placed = useMemo(() => placeOnMap(shown), [shown]);
  const set = (k: keyof DirectoryFilters) => (e: { target: { value: string } }) => setFilters({ ...filters, [k]: e.target.value });
  const options = (pick: (o: DirectoryOutlet) => string[], label: (v: string) => string) =>
    [...new Set((outlets ?? []).flatMap(pick))].map((v) => ({ v, text: label(v) })).sort((a, b) => a.text.localeCompare(b.text)).map(({ v, text }) => (
      <option key={v} value={v}>
        {text}
      </option>
    ));

  return (
    <section className="panel" aria-labelledby="directory-title">
      <div className="panel__head">
        <h2 id="directory-title">Outlets</h2>
        <a className="btn btn--ghost" href="/sources/compare">
          Compare two outlets
        </a>
      </div>
      {error && <Failure what="The outlet list" error={error} onRetry={() => setTries(tries + 1)} />}
      {!outlets && !error && (
        <div className="skeleton-directory" role="status" aria-label="Loading outlets">
          <div className="skeleton skeleton--title" />
          <div className="skeleton skeleton--block" />
        </div>
      )}
      {outlets && (
        <>
          <div className="directory__filters">
            <label className="field">
              <span>Name or owner</span>
              <input type="search" value={filters.q} onChange={set("q")} />
            </label>
            <label className="field">
              <span>Country</span>
              <select value={filters.country} onChange={set("country")}>
                <option value="">All</option>
                {options((o) => [o.region], country)}
              </select>
            </label>
            <label className="field">
              <span>Language</span>
              <select value={filters.language} onChange={set("language")}>
                <option value="">All</option>
                {options((o) => [o.language], (v) => nameOf("language", v))}
              </select>
            </label>
            <label className="field">
              <span>Topic</span>
              <select value={filters.topic} onChange={set("topic")}>
                <option value="">All</option>
                {options((o) => o.verticals, (v) => v)}
              </select>
            </label>
            <label className="field">
              <span>Type of owner</span>
              <select value={filters.type} onChange={set("type")}>
                <option value="">All</option>
                {options((o) => [o.ownershipType], typeName)}
              </select>
            </label>
            <label className="field">
              <span>Show</span>
              <select value={filters.show} onChange={set("show")}>
                <option value="">In use</option>
                <option value="followed">Followed</option>
                <option value="muted">Muted</option>
                <option value="off">Not in use</option>
              </select>
            </label>
          </div>
          <p className="panel__meta" role="status">
            {shown.length} {shown.length === 1 ? "outlet" : "outlets"}
            {filtersHash(filters) !== "#sources" && (
              <>
                {" "}
                <button type="button" className="link-btn" onClick={() => setFilters(NO_FILTERS)}>
                  Clear filters
                </button>
              </>
            )}
          </p>
          {placed.length > 0 && (
            <figure className="directory__map">
              <div className="directory__plot" style={{ height: `${(Math.max(...placed.map((p) => p.row)) + 1) * 2.25 + 0.5}rem` }}>
                {placed.map(({ outlet, x, row }) => (
                  <a key={outlet.id} href={`/sources/${encodeURIComponent(outlet.id)}`} title={`${outlet.name} ${signed(outlet.lean!)}`} aria-label={`${outlet.name.replace(/^The /, "").slice(0, 2).toUpperCase()}: ${outlet.name}, estimated lean ${signed(outlet.lean!)}`} style={{ left: `clamp(1.1rem, ${x}%, calc(100% - 1.1rem))`, bottom: `${row * 2.25 + 0.25}rem` }}>
                    {outlet.name.replace(/^The /, "").slice(0, 2).toUpperCase()}
                  </a>
                ))}
              </div>
              <div className="directory__axis" aria-hidden="true">
                <span>Left</span>
                <span>Centre</span>
                <span>Right</span>
              </div>
              <figcaption className="panel__meta">
                Our own estimates of lean, not verdicts. {placed.length} of these {shown.length} outlets have one. The list below gives the same figures.
              </figcaption>
            </figure>
          )}
          {shown.length === 0 ? (
            <p>No outlet matches these filters.</p>
          ) : (
            <ul className="directory__list">
              {shown.map((o) => (
                <li key={o.id} className="health-card">
                  <strong>{o.name}</strong>
                  <div className="health-card__meta">
                    {typeName(o.ownershipType)}, {country(o.region)}. Lean: {o.lean === null ? "no estimate" : signed(o.lean)}
                  </div>
                  <div className="health-card__meta">{o.verticals.join(", ")}</div>
                  <SourceControls name={o.name} />
                  {o.active && (
                    <a className="source-link" href={`/sources/compare?a=${encodeURIComponent(o.id)}`} aria-label={`Compare ${o.name} with another outlet`}>
                      Compare
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
