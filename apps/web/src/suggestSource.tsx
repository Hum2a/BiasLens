/** Suggest an outlet and see what was decided (PRJ-5981). The list of your own suggestions stays in this browser. */
import { useEffect, useState, type FormEvent } from "react";
import { SUGGESTION_REJECTIONS, type SourceSuggestionRecord, type SourceSuggestionView } from "@biaslens/shared";
import { asLoadError, getJson } from "./load";
import { useJson, Waiting } from "./storyHistory";

const KEY = "biaslens_suggested_sources";

export function parseSuggested(raw: string | null): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
  } catch {
    return [];
  }
}
const read = () => {
  try {
    return parseSuggested(localStorage.getItem(KEY));
  } catch {
    return [];
  }
};

export function suggestionText(s: SourceSuggestionView): string {
  const more = s.comment ? ` ${s.comment}` : "";
  if (s.status === "added") return "Added. BiasLens reads this outlet.";
  if (s.status === "rejected") return `Not added. ${s.reason}.${more}`;
  if (s.status === "reviewing") return `Being reviewed.${more}`;
  return "Waiting for review.";
}

const COUNTRIES = "AU BD BR CA CN DE EG ES FR GB GH IE IL IN IT JP KE KR LK MX NG NL NO NZ PK PL QA SE SG TR UA US ZA".split(" ");
const countryName = (code: string) => new Intl.DisplayNames(["en-GB"], { type: "region" }).of(code) ?? code;

function Mine({ domain, onForget }: { domain: string; onForget: () => void }) {
  const { data, error, retry } = useJson<{ suggestion: SourceSuggestionView }>(`/api/v1/source-suggestions/${encodeURIComponent(domain)}`);
  return (
    <li>
      <strong>{domain}</strong>
      {data ? <p>{suggestionText(data.suggestion)}</p> : <Waiting what="The status" error={error} retry={retry} />}
      <button type="button" className="link-btn" onClick={onForget} aria-label={`Remove ${domain} from this list`}>
        Remove from list
      </button>
    </li>
  );
}

export function SuggestSource() {
  const [mine, setMine] = useState(read);
  const [url, setUrl] = useState("");
  const [country, setCountry] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [round, setRound] = useState(0);
  const list = useJson<{ waiting: number; items: SourceSuggestionView[] }>("/api/v1/source-suggestions");
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(mine));
    } catch {
      /* storage disabled */
    }
  }, [mine]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const { suggestion, merged } = await getJson<{ suggestion: SourceSuggestionView; merged: boolean }>("/api/v1/source-suggestions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, country, why }) });
      setMessage(`${suggestion.domain}: ${merged && suggestion.status !== "added" ? "Already suggested, so we joined yours to it. " : ""}${suggestionText(suggestion)}`);
      // An outlet we already read has nothing to follow.
      if (suggestion.status !== "added") setMine((m) => [suggestion.domain, ...m.filter((d) => d !== suggestion.domain)].slice(0, 50));
      setRound((n) => n + 1);
      setUrl("");
      setWhy("");
    } catch (err) {
      setMessage(`Not sent. ${asLoadError(err).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel suggest" aria-labelledby="suggest-title">
      <h2 id="suggest-title">Suggest an outlet</h2>
      <p>We check its terms, its feed and its record before adding it. We only read outlets that allow it.</p>
      <form onSubmit={submit}>
        <label className="field">
          <span>Website</span>
          <input type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} required maxLength={500} placeholder="example.com" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label className="field">
          <span>Country (optional)</span>
          <select value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">Not sure or not listed</option>
            {COUNTRIES.map((c) => ({ c, name: countryName(c) }))
              .sort((a, b) => a.name.localeCompare(b.name))
              .map(({ c, name }) => (
                <option key={c} value={c}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          <span>What would it add? (optional) Please leave out personal information.</span>
          <textarea rows={2} maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} />
        </label>
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "Sending…" : "Send suggestion"}
        </button>
      </form>
      <p role="status">{message}</p>
      {mine.length > 0 && (
        <>
          <h3>Your suggestions</h3>
          <ul className="suggest__list">
            {mine.map((d) => (
              <Mine key={`${d} ${round}`} domain={d} onForget={() => setMine((m) => m.filter((x) => x !== d))} />
            ))}
          </ul>
        </>
      )}
      {list.data && (list.data.items.length > 0 || list.data.waiting > 0) && (
        <details>
          <summary>What others suggested</summary>
          <p className="panel__meta">{list.data.waiting} waiting. Names appear here once a person has looked at them.</p>
          <ul className="suggest__list">
            {list.data.items.map((s) => (
              <li key={s.domain}>
                <strong>{s.domain}</strong>
                <p>{suggestionText(s)}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

type AdminItem = SourceSuggestionView & Pick<SourceSuggestionRecord, "notes">;

/** The reviewer's side, shown in the review inbox. */
export function SuggestionReview({ apiKey }: { apiKey: string }) {
  const [items, setItems] = useState<AdminItem[] | null>(null);
  const [message, setMessage] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const auth = { Authorization: `Bearer ${apiKey.trim()}` };
  const load = async () => {
    try {
      setItems((await getJson<{ items: AdminItem[] }>("/api/v1/admin/source-suggestions", { headers: auth })).items);
    } catch (err) {
      setMessage(asLoadError(err).message);
    }
  };
  const decide = async (domain: string, status: "reviewing" | "rejected") => {
    try {
      await getJson(`/api/v1/admin/source-suggestions/${encodeURIComponent(domain)}/decide`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ status, reason: reasons[domain], comment: comments[domain] }) });
      setMessage(`${domain}: ${status === "rejected" ? "rejected" : "marked as being reviewed"}`);
      await load();
    } catch (err) {
      setMessage(`${domain} was not changed. ${asLoadError(err).message}`);
    }
  };
  const open = items?.filter((i) => i.status === "pending" || i.status === "reviewing") ?? [];
  return (
    <details className="suggest" onToggle={(e) => e.currentTarget.open && !items && void load()}>
      <summary>Suggested outlets</summary>
      <p role="status">{message}</p>
      {items && open.length === 0 && <p>No suggestion is waiting.</p>}
      {open.length > 0 && <p className="panel__meta">To accept one, add it to the outlet list. It then shows as added by itself.</p>}
      <ul className="suggest__list">
        {open.map((i) => (
          <li key={i.domain}>
            <strong>{i.domain}</strong>
            <p className="panel__meta">
              {i.status === "reviewing" ? "Being reviewed" : "Waiting"}. Suggested {i.times} {i.times === 1 ? "time" : "times"}.
            </p>
            {i.notes.map((n, x) => (
              <p key={x}>
                {n.country && `${n.country}: `}
                {n.why || "No note"}
              </p>
            ))}
            <label className="field">
              <span>Reason, if rejected</span>
              <select value={reasons[i.domain] ?? ""} onChange={(e) => setReasons({ ...reasons, [i.domain]: e.target.value })}>
                <option value="">Choose a reason</option>
                {Object.entries(SUGGESTION_REJECTIONS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Public comment (optional)</span>
              <input type="text" maxLength={500} value={comments[i.domain] ?? ""} onChange={(e) => setComments({ ...comments, [i.domain]: e.target.value })} />
            </label>
            <div className="card__actions">
              {i.status === "pending" && (
                <button type="button" className="btn btn--ghost" onClick={() => void decide(i.domain, "reviewing")} aria-label={`Start review of ${i.domain}`}>
                  Start review
                </button>
              )}
              <button type="button" className="btn btn--ghost" disabled={!reasons[i.domain]} onClick={() => void decide(i.domain, "rejected")} aria-label={`Reject ${i.domain}`}>
                Reject
              </button>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
