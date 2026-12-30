/** Follow, mute and personal trust for each outlet (PRJ-5979). Kept in this browser only; ranking is never changed. */
import { createContext, useContext } from "react";

export type SourceTrust = "more" | "less";
export interface SourcePrefs {
  muted: string[];
  followed: string[];
  trust: Record<string, SourceTrust>;
}

const KEYS = { muted: "biaslens_hidden_sources", followed: "biaslens_followed_sources", trust: "biaslens_source_trust" } as const;

function parse(raw: string | null): unknown {
  try {
    return JSON.parse(raw ?? "null");
  } catch {
    return null;
  }
}

const names = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string"))] : []);

export function readSourcePrefs(read: (key: string) => string | null): SourcePrefs {
  const trust = parse(read(KEYS.trust));
  return {
    muted: names(parse(read(KEYS.muted))),
    followed: names(parse(read(KEYS.followed))),
    trust: trust && typeof trust === "object" && !Array.isArray(trust) ? Object.fromEntries(Object.entries(trust).filter((e): e is [string, SourceTrust] => e[1] === "more" || e[1] === "less")) : {},
  };
}

export function writeSourcePrefs(prefs: SourcePrefs, write: (key: string, value: string) => void): void {
  write(KEYS.muted, JSON.stringify(prefs.muted));
  write(KEYS.followed, JSON.stringify(prefs.followed));
  write(KEYS.trust, JSON.stringify(prefs.trust));
}

const without = (list: string[], name: string) => list.filter((n) => n !== name);

/** Muting an outlet stops following it, and following it unmutes it. */
export function toggleMuted(prefs: SourcePrefs, name: string): SourcePrefs {
  return prefs.muted.includes(name) ? { ...prefs, muted: without(prefs.muted, name) } : { ...prefs, muted: [...prefs.muted, name], followed: without(prefs.followed, name) };
}

export function toggleFollowed(prefs: SourcePrefs, name: string): SourcePrefs {
  return prefs.followed.includes(name) ? { ...prefs, followed: without(prefs.followed, name) } : { ...prefs, followed: [...prefs.followed, name], muted: without(prefs.muted, name) };
}

export function setTrust(prefs: SourcePrefs, name: string, value: SourceTrust | null): SourcePrefs {
  const { [name]: _old, ...rest } = prefs.trust;
  return { ...prefs, trust: value ? { ...rest, [name]: value } : rest };
}

export interface SourcePrefsApi {
  prefs: SourcePrefs;
  /** Outlet id by name, for the link to its profile page. */
  idByName: Record<string, string>;
  onMute: (name: string) => void;
  onFollow: (name: string) => void;
  onTrust: (name: string, value: SourceTrust | null) => void;
}

export const SourcePrefsContext = createContext<SourcePrefsApi | null>(null);

/** The same controls on every surface. Renders nothing outside the main app, for example on a shared queue page. */
export function SourceControls({ name }: { name: string }) {
  const api = useContext(SourcePrefsContext);
  if (!api) return null;
  const followed = api.prefs.followed.includes(name);
  const muted = api.prefs.muted.includes(name);
  return (
    <span className="source-controls" role="group" aria-label={`Your settings for ${name}`}>
      <button type="button" className="btn btn--ghost" aria-pressed={followed} aria-label={`${followed ? "Following" : "Follow"} ${name}`} onClick={() => api.onFollow(name)}>
        {followed ? "Following" : "Follow"}
      </button>
      <button type="button" className="btn btn--ghost" aria-pressed={muted} aria-label={`${muted ? "Muted" : "Mute"} ${name}`} onClick={() => api.onMute(name)}>
        {muted ? "Muted" : "Mute"}
      </button>
      <select aria-label={`Your trust in ${name}`} title="Your own label. It does not change scores or ranking." value={api.prefs.trust[name] ?? ""} onChange={(e) => api.onTrust(name, (e.target.value || null) as SourceTrust | null)}>
        <option value="">Trust: not set</option>
        <option value="more">I trust this more</option>
        <option value="less">I trust this less</option>
      </select>
      {api.idByName[name] && (
        <a href={`/sources/${encodeURIComponent(api.idByName[name])}`} aria-label={`About ${name}: ownership, lean and corrections`}>
          About
        </a>
      )}
    </span>
  );
}
