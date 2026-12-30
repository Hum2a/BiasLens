/** Everything reported about one person, place or organisation (PRJ-5987). */
import { Spectrum } from "./components";
import { formatClock, formatRelativeTime } from "./lib";
import { Waiting, useJson } from "./storyHistory";

export interface FollowedName {
  slug: string;
  name: string;
  /** Other ways it is written, such as "Trump". */
  also: string[];
}

const KEY = "biaslens_followed_names";

export function readFollowedNames(raw: string | null): FollowedName[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is FollowedName => typeof x?.slug === "string" && typeof x?.name === "string").map(({ slug, name, also }) => ({ slug, name, also: Array.isArray(also) ? also.filter((a) => typeof a === "string") : [] }));
  } catch {
    return [];
  }
}
export const saveFollowedNames = (names: FollowedName[], write: (key: string, value: string) => void) => write(KEY, JSON.stringify(names));
export const FOLLOWED_NAMES_KEY = KEY;

export const toggleName = (list: FollowedName[], n: FollowedName): FollowedName[] => (list.some((x) => x.slug === n.slug) ? list.filter((x) => x.slug !== n.slug) : [...list, n]);

const words = (t: string) => ` ${t.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/['’]s\b/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** Whether any of these headlines name someone followed. */
export function namesFollowed(headlines: string[], followed: FollowedName[]): boolean {
  const text = headlines.map(words);
  return followed.some((f) => [f.name, ...f.also].some((n) => words(n).trim() && text.some((t) => t.includes(words(n)))));
}

/** The name in the address, from "#name=donald-trump". */
export const nameFromHash = (hash: string): string | null => {
  const slug = new URLSearchParams(hash.slice(1)).get("name");
  return slug && /^[\p{L}\p{N}-]{1,80}$/u.test(slug) ? slug : null;
};

interface Lean {
  median: number;
  spread: number;
  basis: "words" | "outlet" | "none";
}
interface ToneCount {
  headlines: number;
  good: number;
  bad: number;
  neither: number;
}
interface Tone extends ToneCount {
  bySource: (ToneCount & { sourceId: string; sourceName: string })[];
  evidence: { light: "good" | "bad"; because: string; headline: string; url: string; sourceName: string; at: string }[];
  note: string;
}
interface Brief {
  slug: string;
  name: string;
  reports: number;
}
export type NameCoverage =
  | { status: "choose"; slug: string; choices: Brief[] }
  | {
      status: "found";
      slug: string;
      name: string;
      alsoWritten: string[];
      entity?: { status: "linked" | "provisional"; description: string | null; url: string | null };
      /** Only a shared surname is given. */
      mixed: boolean;
      reports: number;
      outlets: number;
      lean: Lean;
      days: { day: string; reports: number; outlets: number }[];
      tone?: Tone;
      groupTotal: number;
      groups: { clusterId: string; page: string; headline: string; url: string; sourceName: string; reports: number; outlets: number; newestAt: string; lean: Lean }[];
      related: { slug: string; name: string; together: number }[];
      notThese: Brief[];
      note: string;
    };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const leanText = (l: Lean) => (l.basis === "none" ? "No lean found, which is not the same as centre." : `${l.basis === "outlet" ? "From our estimates of the outlets, not from these headlines." : "From the wording of the headlines and our estimates of the outlets."} Middle ${l.median > 0 ? "+" : ""}${l.median}, spread ${l.spread} out of 100.`);
const NameLink = ({ n, detail }: { n: { slug: string; name: string }; detail: string }) => (
  <li>
    <a href={`#name=${encodeURIComponent(n.slug)}`}>{n.name}</a> <span className="panel__meta">{detail}</span>
  </li>
);

/** How headlines put the name. Nothing is shown when no headline leans either way. */
function NameToneView({ name, tone }: { name: string; tone: Tone }) {
  if (!tone.evidence.length) return null;
  const outlets = tone.bySource.filter((s) => s.good + s.bad > 0);
  return (
    <>
      <h3>How headlines describe {name}</h3>
      <p>
        Of {plural(tone.headlines, "headline")} with the name: {tone.good} in a good light, {tone.bad} in a bad light, {tone.neither} neither.
      </p>
      <ul className="name-links">
        {outlets.map((s) => (
          <li key={s.sourceId}>
            {s.sourceName}{" "}
            <span className="panel__meta">
              {s.good} good, {s.bad} bad, {s.neither} neither
            </span>
          </li>
        ))}
      </ul>
      <details>
        <summary>The headlines and the words that decided it</summary>
        <ul className="name-stories">
          {tone.evidence.map((e) => (
            <li key={e.url}>
              <a href={e.url} target="_blank" rel="noopener noreferrer">
                {e.headline}
              </a>
              <p className="panel__meta">
                {e.sourceName}. {e.light === "good" ? "Good" : "Bad"} light: “{e.because}”.
              </p>
            </li>
          ))}
        </ul>
      </details>
      <p className="panel__meta">{tone.note}</p>
    </>
  );
}

export function NameBody({ data, followed, onFollow }: { data: NameCoverage; followed: boolean; onFollow: (n: FollowedName) => void }) {
  if (data.status === "choose")
    return (
      <>
        <h3>Which one do you mean?</h3>
        <ul className="name-links">
          {data.choices.map((c) => (
            <NameLink key={c.slug} n={c} detail={plural(c.reports, "report")} />
          ))}
        </ul>
      </>
    );
  const most = Math.max(...data.days.map((d) => d.reports));
  return (
    <>
      {data.entity?.status === "linked" && data.entity.url && (
        <p>
          {data.entity.description}.{" "}
          <a href={data.entity.url} target="_blank" rel="noopener noreferrer">
            Wikidata record for {data.name}
          </a>
        </p>
      )}
      <p>
        {plural(data.reports, "report")} from {plural(data.outlets, "outlet")}.{data.alsoWritten.length > 0 && ` Also written: ${data.alsoWritten.join(", ")}.`}
      </p>
      {data.mixed && <p>Several people or places in the news share this name. These reports give no fuller name, so they may be about different ones.</p>}
      <p className="card__actions">
        <button type="button" className="btn" aria-pressed={followed} onClick={() => onFollow({ slug: data.slug, name: data.name, also: data.alsoWritten })}>
          {followed ? "Following" : "Follow"} {data.name}
        </button>
      </p>
      {data.notThese.length > 0 && (
        <>
          <h3>Not to be confused with</h3>
          <ul className="name-links">
            {data.notThese.map((c) => (
              <NameLink key={c.slug} n={c} detail={plural(c.reports, "report")} />
            ))}
          </ul>
        </>
      )}
      <h3>Spread of coverage</h3>
      <Spectrum bias={data.lean.median} spread={data.lean.spread} found={data.lean.basis !== "none"} ariaLabel={`Lean of the coverage of ${data.name}. ${leanText(data.lean)}`} />
      <p className="panel__meta">{leanText(data.lean)}</p>
      {data.tone && <NameToneView name={data.name} tone={data.tone} />}
      <h3>Reports by day</h3>
      <ol className="name-days">
        {data.days.map((d) => (
          <li key={d.day}>
            <time dateTime={d.day}>{new Date(`${d.day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</time>
            <span className="name-days__bar" aria-hidden="true">
              <span style={{ width: `${(d.reports / most) * 100}%` }} />
            </span>
            <span>
              {plural(d.reports, "report")}, {plural(d.outlets, "outlet")}
            </span>
          </li>
        ))}
      </ol>
      <h3>Stories</h3>
      {data.groupTotal > data.groups.length && <p className="panel__meta">The {data.groups.length} most widely covered of {data.groupTotal}.</p>}
      <ul className="name-stories">
        {data.groups.map((g) => (
          <li key={g.clusterId}>
            <a href={g.url} target="_blank" rel="noopener noreferrer">
              {g.headline}
            </a>
            <p className="panel__meta">
              {g.sourceName}, <time dateTime={g.newestAt} title={formatClock(g.newestAt)}>{formatRelativeTime(g.newestAt)}</time>.{" "}
              {g.outlets > 1 && (
                <a href={g.page} aria-label={`Compare ${g.outlets} outlets on: ${g.headline}`}>
                  Compare {g.outlets} outlets
                </a>
              )}
            </p>
            {g.outlets > 1 && g.lean.basis !== "none" && <Spectrum compact bias={g.lean.median} spread={g.lean.spread} ariaLabel={leanText(g.lean)} />}
          </li>
        ))}
      </ul>
      {data.related.length > 0 && (
        <>
          <h3>Often in the same reports</h3>
          <ul className="name-links">
            {data.related.map((r) => (
              <NameLink key={r.slug} n={r} detail={`${plural(r.together, "report")} together`} />
            ))}
          </ul>
        </>
      )}
      <p className="panel__note">{data.note}</p>
    </>
  );
}

export function NamePage({ slug, followed, onFollow, onBack }: { slug: string; followed: FollowedName[]; onFollow: (n: FollowedName) => void; onBack: () => void }) {
  const { data, error, retry } = useJson<NameCoverage>(`/api/v1/names/${encodeURIComponent(slug)}`);
  const missing = error?.code === "NOT_FOUND";
  return (
    <section className="panel" aria-labelledby="name-title">
      <div className="panel__head">
        <div>
          <p className="eyebrow">In the news</p>
          <h2 id="name-title" tabIndex={-1}>
            {data?.status === "found" ? data.name : slug.replace(/-/g, " ")}
          </h2>
        </div>
        <button type="button" className="btn btn--ghost" onClick={onBack}>
          Back to river
        </button>
      </div>
      {missing ? (
        <p>Too few reports about this name for a page. A name needs three reports from two outlets in the last few days.</p>
      ) : data ? (
        <NameBody data={data} followed={followed.some((f) => f.slug === data.slug)} onFollow={onFollow} />
      ) : (
        <Waiting what="This page" error={error} retry={retry} />
      )}
    </section>
  );
}
