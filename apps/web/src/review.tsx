/** Review inbox: a person confirms, corrects or overturns automatic calls, from the keyboard (PRJ-6001). */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { REVIEW_LEAN_LABELS, type ReviewDecisionType, type ReviewEvidence, type ReviewInboxItem, type ReviewKind, type ScorerAccuracy } from "@biaslens/shared";
import { formatRelativeTime } from "./lib";
import { SuggestionReview } from "./suggestSource";
import { MemeWatchPanel } from "./memeWatch";

export const KIND_NAMES: Record<ReviewKind, string> = { safety: "Safety", grouping: "Grouping", merge: "Possible merge", lean: "Lean" };
const AGE_NAMES: Record<ReviewInboxItem["age"], string> = { ok: "On time", due_soon: "Due soon", late: "Late" };
const QUICK_REASONS: Record<ReviewKind, string[]> = {
  safety: ["The words are used in another sense", "The story is not about harm", "Too sensitive to joke about"],
  grouping: ["Different event", "Same topic, different event", "Follow-up story, not the same event"],
  merge: ["Same event", "Same announcement, two headlines", "Updated version of the same story"],
  lean: ["The headline quotes someone", "The wording is neutral", "Leans the other way"],
};
/** What each choice does, said before it is done. */
const EFFECTS: Record<ReviewKind, Record<Exclude<ReviewDecisionType, "approve">, string>> = {
  safety: { correct: "Hides the story from readers.", overturn: "Records the flag as wrong and keeps the story visible. Its risk score stays, so at 85 or more it is still kept out of memes." },
  grouping: { correct: "Moves the ticked stories into their own group.", overturn: "Moves the weakest match into its own group." },
  merge: { correct: "", overturn: "Joins the two groups into one." },
  lean: { correct: "Replaces the lean label readers see.", overturn: "Changes the lean label to “unclear”." },
};

export type InboxKey = { type: "move"; by: 1 | -1 } | { type: "decide"; decision: ReviewDecisionType } | { type: "undo" } | null;

/** Keys only work while the list itself has focus, so typing in a box or using a browser shortcut never decides anything. */
export function inboxKey(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): InboxKey {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (e.key.toLowerCase()) {
    case "j":
    case "arrowdown":
      return { type: "move", by: 1 };
    case "k":
    case "arrowup":
      return { type: "move", by: -1 };
    case "a":
      return { type: "decide", decision: "approve" };
    case "c":
      return { type: "decide", decision: "correct" };
    case "o":
      return { type: "decide", decision: "overturn" };
    case "u":
      return { type: "undo" };
    default:
      return null;
  }
}

/** After an item leaves, the next one takes its place, or the last one if it was at the end. */
export function indexAfterRemoval(index: number, lengthBefore: number): number {
  return Math.max(0, Math.min(index, lengthBefore - 2));
}

export function accuracyText(a: ScorerAccuracy): string {
  if (a.accuracy === null) return "No calls reviewed yet";
  return `${Math.round(a.accuracy * 100)}% left unchanged, from ${a.decided} reviewed${a.early ? " (early figure)" : ""}`;
}

function Evidence({ evidence }: { evidence: ReviewEvidence }) {
  const sure = (n: number) => `${Math.round(n * 100)}% sure`;
  return (
    <>
      <div className="review__pair" data-testid="review-evidence">
        {evidence.groups.map((g, x) => (
          <section key={g.clusterId} aria-label={evidence.groups.length > 1 ? `Group ${x + 1}` : "Stories"}>
            {evidence.groups.length > 1 && <h4>{g.headline}</h4>}
            <ul className="review__stories">
              {g.stories.map((s) => (
                <li key={s.storyId}>
                  <p>
                    {s.url ? (
                      <a href={s.url} target="_blank" rel="noopener noreferrer">
                        {s.title}
                      </a>
                    ) : (
                      s.title
                    )}
                    {s.suspect && <strong> (weakest match)</strong>}
                  </p>
                  <p className="panel__meta">
                    {s.source}
                    {s.publishedAt && ` · ${formatRelativeTime(s.publishedAt)}`}
                  </p>
                  {s.excerpt && <p>{s.excerpt}</p>}
                  {s.lean && (
                    <p className="panel__meta">
                      Lean: {s.lean.band} ({s.lean.score > 0 ? "+" : ""}
                      {s.lean.score}), {sure(s.lean.confidence)}. {s.lean.cues.length ? `Why: ${s.lean.cues.join("; ")}` : "No wording cues found."}
                    </p>
                  )}
                  {s.risk && (
                    <p className="panel__meta">
                      Risk: {s.risk.score} of 100, {sure(s.risk.confidence)}. {s.risk.cues.length ? `Why: ${s.risk.cues.join("; ")}` : "No risk words found."}
                    </p>
                  )}
                  {s.claims.length > 0 && (
                    <>
                      <p className="panel__meta">What it claims:</p>
                      <ul className="review__evidence">
                        {s.claims.map((c, n) => (
                          <li key={n}>
                            {c.text}
                            {c.speaker && ` (said by ${c.speaker})`}
                            {c.alleged && " (alleged)"}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {g.storyCount > g.stories.length && (
              <p className="panel__meta">
                Showing {g.stories.length} of {g.storyCount} stories.
              </p>
            )}
          </section>
        ))}
      </div>
      {evidence.corrections.length > 0 && (
        <>
          <p className="panel__meta">Corrections from the publisher:</p>
          <ul className="review__evidence">
            {evidence.corrections.map((c, n) => (
              <li key={n}>{c.text}</li>
            ))}
          </ul>
        </>
      )}
      <p className="panel__meta">
        Rules: {Object.entries(evidence.versions)
          .map(([k, v]) => `${k} ${v}`)
          .join(", ")}
      </p>
    </>
  );
}

interface Inbox {
  total: number;
  late: number;
  byKind: Record<ReviewKind, number>;
  items: ReviewInboxItem[];
  accuracy: ScorerAccuracy[];
}

export function ReviewInbox({ onBack }: { onBack: () => void }) {
  const [apiKey, setApiKey] = useState("");
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [kind, setKind] = useState<ReviewKind | "">("");
  const [active, setActive] = useState(0);
  const [form, setForm] = useState<Exclude<ReviewDecisionType, "approve"> | null>(null);
  const [reason, setReason] = useState("");
  const [label, setLabel] = useState<string>("centre");
  const [safetyAction, setSafetyAction] = useState("quarantine");
  const [moving, setMoving] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [done, setDone] = useState<{ id: string; headline: string }[]>([]);
  /** Raised after loading or deciding, to put the keyboard back on the list once it has been redrawn. */
  const [focusList, setFocusList] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const reasonRef = useRef<HTMLInputElement>(null);
  const item = inbox?.items[active];
  /** Per call, so a changed call never shows old evidence. A string is why it failed to load. */
  const [evidence, setEvidence] = useState<Record<string, ReviewEvidence | string>>({});
  const found = item && evidence[item.callKey];
  const shown = typeof found === "object" ? found : null;
  const evidenceError = typeof found === "string" ? found : null;
  const asked = useRef(new Set<string>());

  /** Set when the server wants a code from an authenticator app, or wants one set up (PRJ-6201). */
  const [secondStep, setSecondStep] = useState<"code" | { secret: string; uri: string } | null>(null);
  const [session, setSession] = useState("");
  const [code, setCode] = useState("");
  const signedIn: Record<string, string> = { Authorization: `Bearer ${apiKey.trim()}`, ...(session ? { "X-BiasLens-Session": session } : {}) };

  const post = async (path: string, body: unknown) => {
    const r = await fetch(`/api/v1/admin${path}`, { method: "POST", headers: { Authorization: signedIn.Authorization!, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.detail ?? `The server answered ${r.status}`);
    return j;
  };
  const startSession = async () => {
    setBusy(true);
    setError(null);
    try {
      setSession((await post("/session", { code })).session);
      setSecondStep(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCode("");
      setBusy(false);
    }
  };
  const setUp = async () => {
    setBusy(true);
    setError(null);
    try {
      setSecondStep(await post("/mfa/enrol", {}));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const call = async (path: string, body?: unknown) => {
    const r = await fetch(`/api/v1/admin/review${path}`, {
      method: body ? "POST" : "GET",
      headers: { ...signedIn, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const j = await r.json().catch(() => null);
    if (j?.code === "SECOND_STEP_REQUIRED") {
      if (/set up/.test(j.detail)) await setUp();
      else setSecondStep("code");
      // The form below says what to do, so this is only an error when it interrupts someone.
      throw new Error(session || body ? "Enter a new code to carry on. Nothing was saved." : "");
    }
    if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? "This key cannot review. Use a key with the moderate or admin scope." : (j?.detail ?? j?.title ?? `The server answered ${r.status}`));
    return j;
  };

  const fetchEvidence = async (i: ReviewInboxItem) => {
    asked.current.add(i.callKey);
    setEvidence(({ [i.callKey]: _, ...rest }) => rest);
    let result: ReviewEvidence | string;
    try {
      result = await call(`/inbox/${encodeURIComponent(i.itemId)}`);
      if ((result as ReviewEvidence).callKey !== i.callKey) result = "The scorer changed this call. Load the inbox again.";
    } catch (err) {
      result = (err as Error).message;
    }
    setEvidence((e) => ({ ...e, [i.callKey]: result }));
  };

  const load = async (k: ReviewKind | "" = kind) => {
    setBusy(true);
    setError(null);
    try {
      setInbox(await call(`/inbox?limit=50${k ? `&kind=${k}` : ""}`));
      setActive(0);
      setForm(null);
      setFocusList((n) => n + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Once the code is accepted, carry on with what the reader asked for.
  useEffect(() => {
    if (session) void load();
  }, [session]);
  useEffect(() => {
    if (focusList) listRef.current?.focus({ preventScroll: true });
  }, [focusList]);
  // The next call's evidence is fetched early, so clearing the list by keyboard does not wait.
  useEffect(() => {
    for (const i of inbox?.items.slice(active, active + 2) ?? []) if (!asked.current.has(i.callKey)) void fetchEvidence(i);
  }, [inbox?.items, active]);
  useEffect(() => {
    if (form) reasonRef.current?.focus();
  }, [form]);
  useEffect(() => {
    document.getElementById(`review-${item?.itemId}`)?.scrollIntoView({ block: "nearest" });
  }, [item?.itemId]);

  /** The item leaves at once so the keyboard never waits for the server, and comes back if saving fails. */
  const decide = async (decision: ReviewDecisionType) => {
    if (!item || !inbox) return;
    const position = active;
    const correction = decision !== "correct" ? undefined : item.kind === "lean" ? { label } : item.kind === "safety" ? { action: safetyAction } : { storyIds: moving };
    const body = { decision, callKey: item.callKey, reason: form ? reason.trim() : undefined, correction };
    const count = (box: Inbox, by: 1 | -1, items: ReviewInboxItem[]): Inbox => ({ ...box, total: box.total + by, late: box.late + (item.age === "late" ? by : 0), byKind: { ...box.byKind, [item.kind]: box.byKind[item.kind] + by }, items });
    setInbox((box) => box && count(box, -1, box.items.filter((i) => i.itemId !== item.itemId)));
    setActive(indexAfterRemoval(position, inbox.items.length));
    setError(null);
    setForm(null);
    setReason("");
    setMoving([]);
    setFocusList((n) => n + 1);
    try {
      const saved = await call(`/inbox/${encodeURIComponent(item.itemId)}`, body);
      setInbox((box) => box && { ...box, accuracy: saved.accuracy });
      setDone((d) => [...d, { id: saved.decisionId, headline: item.headline }]);
      setSaid(`${decision === "approve" ? "Agreed" : decision === "correct" ? "Changed" : "Overturned"}: ${item.headline}`);
    } catch (err) {
      setInbox((box) => box && count(box, 1, [...box.items.slice(0, position), item, ...box.items.slice(position)]));
      setError(`Not saved, so it is back in the list: ${item.headline}. ${(err as Error).message}`);
    }
  };

  const undo = async () => {
    const last = done[done.length - 1];
    if (!last || busy) return;
    setBusy(true);
    try {
      await call(`/decisions/${encodeURIComponent(last.id)}/undo`, {});
      setDone((d) => d.filter((x) => x.id !== last.id));
      await load();
      setSaid(`Undone: ${last.headline}`);
    } catch (err) {
      setError(`Could not undo: ${last.headline}. ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const open = (decision: ReviewDecisionType) => {
    // Nobody decides a call before seeing what is behind it (PRJ-5719).
    if (!shown) return setSaid(evidenceError ? "The evidence did not load, so this cannot be decided yet." : "Wait for the evidence to load.");
    if (decision === "approve") return void decide("approve");
    setReason("");
    setMoving(item?.stories?.filter((s) => s.suspect).map((s) => s.storyId) ?? []);
    setForm(decision);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== listRef.current || !inbox?.items.length) return;
    const k = inboxKey(e);
    if (!k) return;
    e.preventDefault();
    // Holding a key down must not decide calls nobody has read.
    if (e.repeat && k.type !== "move") return;
    if (k.type === "move") {
      setForm(null);
      setActive((i) => Math.min(inbox.items.length - 1, Math.max(0, i + k.by)));
    } else if (k.type === "undo") void undo();
    else if (!busy && !(k.decision === "correct" && item?.kind === "merge")) open(k.decision);
  };
  const cancel = () => {
    setForm(null);
    listRef.current?.focus({ preventScroll: true });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (form) void decide(form);
  };

  return (
    <section className="panel review" aria-labelledby="review-title">
      <div className="panel__head">
        <div>
          <p className="eyebrow">For reviewers</p>
          <h2 id="review-title">Review inbox</h2>
        </div>
        <button type="button" className="btn btn--ghost" onClick={onBack}>
          Back to river
        </button>
      </div>
      <p>Check what the automatic scorers decided. The calls where a mistake would matter most, and the scorer was least sure, come first.</p>
      <form
        className="review__key"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label className="field">
          <span>Reviewer key (kept until you leave this page, never stored)</span>
          <input
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value);
              setSession("");
              setSecondStep(null);
            }}
          />
        </label>
        <button type="submit" className="btn" disabled={!apiKey.trim() || busy}>
          {inbox ? "Load again" : "Open inbox"}
        </button>
      </form>
      {secondStep && (
        <form
          className="review__key review__code"
          onSubmit={(e) => {
            e.preventDefault();
            void startSession();
          }}
        >
          {typeof secondStep === "object" && (
            <p>
              Add this key to an authenticator app: <a href={secondStep.uri}>open the app on this device</a>, or type in <code>{secondStep.secret}</code>. It is shown once.
            </p>
          )}
          <label className="field">
            <span>Six-digit code from your authenticator app</span>
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={!/^\d{3}\s?\d{3}$/.test(code.trim()) || busy}>
            Check code
          </button>
        </form>
      )}
      {error && (
        <div className="state state--error" role="alert">
          {error}
        </div>
      )}
      <p className="sr-only" role="status">
        {said}
      </p>
      {inbox && (
        <>
          <div className="corrections-feed__filters">
            <label className="field">
              <span>Show</span>
              <select
                value={kind}
                onChange={(e) => {
                  const k = e.target.value as ReviewKind | "";
                  setKind(k);
                  void load(k);
                }}
              >
                <option value="">Everything</option>
                {(Object.keys(KIND_NAMES) as ReviewKind[]).map((k) => (
                  <option key={k} value={k}>
                    {KIND_NAMES[k]} ({inbox.byKind[k]})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="panel__meta" data-testid="review-count">
            {inbox.total} waiting · {inbox.late} late · {done.length} done this visit
          </p>
          <p className="panel__meta" id="review-keys">
            With the list focused: <kbd>J</kbd> next, <kbd>K</kbd> previous, <kbd>A</kbd> agree, <kbd>C</kbd> change, <kbd>O</kbd> overturn, <kbd>U</kbd> undo. In a form, <kbd>Enter</kbd> sends and <kbd>Esc</kbd> cancels.
          </p>
          {done.length > 0 && (
            <p>
              <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void undo()}>
                Undo last: {done[done.length - 1]!.headline}
              </button>
            </p>
          )}
          {inbox.items.length === 0 ? (
            <p role="status">{inbox.total > 0 ? "That page is clear. Load again for more." : "Nothing is waiting for review."}</p>
          ) : (
            <ul className="review__list" ref={listRef} tabIndex={0} aria-label="Calls to review" aria-describedby="review-keys" onKeyDown={onKey}>
              {inbox.items.map((i, n) => (
                <li key={i.itemId} id={`review-${i.itemId}`} className={`review__item ${n === active ? "is-active" : ""}`} aria-current={n === active ? "true" : undefined} onClick={() => n !== active && (setActive(n), setForm(null))}>
                  <p className="review__meta">
                    <span className="badge">{KIND_NAMES[i.kind]}</span> <span className={`review__age review__age--${i.age}`}>{AGE_NAMES[i.age]}</span> · waiting since {formatRelativeTime(i.queuedAt)} · scorer {Math.round(i.confidence * 100)}% sure · impact {i.impact}
                  </p>
                  <p className="review__headline">{i.headline}</p>
                  <p>
                    <strong>{i.call}</strong>
                  </p>
                  {n === active && (
                    <>
                      {i.evidence.length > 0 && (
                        <ul className="review__evidence">
                          {i.evidence.map((e, x) => (
                            <li key={x}>{e}</li>
                          ))}
                        </ul>
                      )}
                      {shown ? (
                        <Evidence evidence={shown} />
                      ) : evidenceError ? (
                        <p role="alert">
                          The evidence did not load, so this cannot be decided yet. {evidenceError}{" "}
                          <button type="button" className="btn btn--ghost" onClick={() => void fetchEvidence(i)}>
                            Try again
                          </button>
                        </p>
                      ) : (
                        <p className="panel__meta">Loading the evidence…</p>
                      )}
                      {form ? (
                        <form className="review__form" onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && cancel()}>
                          <p>{EFFECTS[i.kind][form]}</p>
                          {form === "correct" && i.kind === "lean" && (
                            <label className="field">
                              <span>Correct lean</span>
                              <select value={label} onChange={(e) => setLabel(e.target.value)}>
                                {REVIEW_LEAN_LABELS.map((l) => (
                                  <option key={l}>{l}</option>
                                ))}
                              </select>
                            </label>
                          )}
                          {form === "correct" && i.kind === "safety" && (
                            <label className="field">
                              <span>What to do</span>
                              <select value={safetyAction} onChange={(e) => setSafetyAction(e.target.value)}>
                                <option value="quarantine">Hide for now</option>
                                <option value="takedown">Remove from the site</option>
                              </select>
                            </label>
                          )}
                          {form === "correct" && i.stories && (
                            <fieldset>
                              <legend>Stories to move out</legend>
                              {i.stories.map((s) => (
                                <label key={s.storyId} className="review__pick">
                                  <input type="checkbox" checked={moving.includes(s.storyId)} onChange={(e) => setMoving((m) => (e.target.checked ? [...m, s.storyId] : m.filter((x) => x !== s.storyId)))} /> {s.source}: {s.title}
                                </label>
                              ))}
                            </fieldset>
                          )}
                          <label className="field">
                            <span>Reason (required)</span>
                            <input ref={reasonRef} type="text" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
                          </label>
                          <div className="card__actions" role="group" aria-label="Common reasons">
                            {QUICK_REASONS[i.kind].map((q) => (
                              <button
                                key={q}
                                type="button"
                                className="btn btn--ghost"
                                onClick={() => {
                                  setReason(q);
                                  reasonRef.current?.focus();
                                }}
                              >
                                {q}
                              </button>
                            ))}
                          </div>
                          <div className="card__actions">
                            <button type="submit" className="btn" disabled={busy || (form === "correct" && i.kind === "grouping" && (moving.length === 0 || moving.length === i.stories?.length))}>
                              {form === "correct" ? "Change" : i.kind === "merge" ? "Merge" : "Overturn"}
                            </button>
                            <button type="button" className="btn btn--ghost" onClick={cancel}>
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div className="card__actions">
                          <button type="button" className="btn" disabled={busy || !shown} onClick={() => open("approve")}>
                            {i.kind === "merge" ? "Keep apart" : "Agree"}
                          </button>
                          {i.kind !== "merge" && (
                            <button type="button" className="btn btn--ghost" disabled={busy || !shown} onClick={() => open("correct")}>
                              Change
                            </button>
                          )}
                          <button type="button" className="btn btn--ghost" disabled={busy || !shown} onClick={() => open("overturn")}>
                            {i.kind === "merge" ? "Merge" : "Overturn"}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          <MemeWatchPanel signedIn={signedIn} />
          <SuggestionReview signedIn={signedIn} />
          <h3>Scorer accuracy</h3>
          <p className="panel__meta">Reviewers see the most doubtful calls first, so these figures are lower than accuracy across all stories.</p>
          <ul className="review__evidence">
            {inbox.accuracy.map((a) => (
              <li key={a.kind}>
                {KIND_NAMES[a.kind]}: {accuracyText(a)}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
