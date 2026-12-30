/** First visit: a three-step feed setup and a tour of the comparison view (PRJ-6032, PRJ-6034). */
import { useContext, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { PRESETS, type FeedItem } from "./lib";
import { SourcePrefsContext } from "./sourcePrefs";

export interface FeedSetup {
  /** Empty means every topic. */
  topics: string[];
  preset: string;
  /** Show "Send to meme queue" on stories. */
  memes: boolean;
  followedOnly: boolean;
}

export const SETUP_KEY = "biaslens_feed_setup";
export const TOUR_KEY = "biaslens_compare_tour";
export const DEFAULT_SETUP: FeedSetup = { topics: [], preset: "balanced", memes: true, followedOnly: false };

export function readSetup(raw: string | null, topics: readonly string[]): FeedSetup {
  try {
    const s = JSON.parse(raw ?? "null");
    if (!s || typeof s !== "object") return DEFAULT_SETUP;
    return {
      topics: Array.isArray(s.topics) ? topics.filter((t) => s.topics.includes(t)) : [],
      preset: PRESETS.some((p) => p.id === s.preset) ? s.preset : DEFAULT_SETUP.preset,
      memes: s.memes !== false,
      followedOnly: s.followedOnly === true,
    };
  } catch {
    return DEFAULT_SETUP;
  }
}

/** Moves focus to the heading when the step changes, so keyboard and screen reader users land on the new step. */
function useStepFocus(step: number) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [step]);
  return heading;
}

const STEPS = ["Topics", "Outlets", "Order and memes"];

/** Every choice applies to the feed at once. The preview is that feed's own first stories, so it cannot differ from the result. */
export function FeedSetupPanel({ setup, topics, outlets, preview, loading, onChange, onDone, onSkip }: { setup: FeedSetup; topics: readonly string[]; outlets: { id: string; name: string }[]; preview: FeedItem[]; loading: boolean; onChange: (next: FeedSetup) => void; onDone: () => void; onSkip: () => void }) {
  const [step, setStep] = useState(0);
  const heading = useStepFocus(step);
  const sources = useContext(SourcePrefsContext);
  const last = step === STEPS.length - 1;
  return (
    <section className="onboarding setup" aria-labelledby="setup-title">
      <p className="eyebrow">
        Step {step + 1} of {STEPS.length}
      </p>
      <h2 id="setup-title" ref={heading} tabIndex={-1}>
        {STEPS[step]}
      </h2>
      {step === 0 && (
        <fieldset>
          <legend>What do you want to read about? Choose none for everything.</legend>
          <div className="setup__choices">
            {topics.map((t) => (
              <label className="check" key={t}>
                <input type="checkbox" checked={setup.topics.includes(t)} onChange={() => onChange({ ...setup, topics: topics.filter((x) => (x === t) !== setup.topics.includes(x)) })} /> {t}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {step === 1 && sources && (
        <fieldset>
          <legend>Follow outlets you like and mute ones you don't. Muted stories are folded away, not removed.</legend>
          <ul className="setup__outlets">
            {outlets.map((o) => {
              const followed = sources.prefs.followed.includes(o.name);
              const muted = sources.prefs.muted.includes(o.name);
              return (
                <li key={o.id}>
                  <span>{o.name}</span>
                  <button type="button" className="btn btn--ghost" aria-pressed={followed} aria-label={`Follow ${o.name}`} onClick={() => sources.onFollow(o.name)}>
                    {followed ? "Following" : "Follow"}
                  </button>
                  <button type="button" className="btn btn--ghost" aria-pressed={muted} aria-label={`Mute ${o.name}`} onClick={() => sources.onMute(o.name)}>
                    {muted ? "Muted" : "Mute"}
                  </button>
                </li>
              );
            })}
          </ul>
          <label className="check">
            <input type="checkbox" checked={setup.followedOnly} disabled={!setup.followedOnly && sources.prefs.followed.length === 0} onChange={(e) => onChange({ ...setup, followedOnly: e.target.checked })} /> Show only outlets I follow
          </label>
        </fieldset>
      )}
      {step === 2 && (
        <>
          <fieldset>
            <legend>Which stories should come first?</legend>
            <div className="setup__presets">
              {PRESETS.map((p) => (
                <label className="check" key={p.id}>
                  <input type="radio" name="setup-preset" checked={setup.preset === p.id} onChange={() => onChange({ ...setup, preset: p.id })} />{" "}
                  <span>
                    <strong>{p.label}</strong>
                    <br />
                    {p.description}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="check">
            <input type="checkbox" checked={setup.memes} onChange={(e) => onChange({ ...setup, memes: e.target.checked })} /> I make memes: show "Send to meme queue" on stories
          </label>
        </>
      )}
      <div className="setup__preview" aria-busy={loading}>
        <h3>Your feed starts with</h3>
        {preview.length === 0 ? (
          <p>{loading ? "Loading." : "No stories match. Try more topics or outlets."}</p>
        ) : (
          <ol>
            {preview.map((i) => (
              <li key={i.clusterId}>
                {i.headline} <small>{i.sourceName}</small>
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="card__actions">
        {step > 0 && (
          <button type="button" className="btn btn--ghost" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        <button type="button" className="btn btn--primary" onClick={() => (last ? onDone() : setStep(step + 1))}>
          {last ? "Save and finish" : "Next"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onSkip}>
          Skip and undo
        </button>
      </div>
      <p className="panel__note">Kept in this browser only. Change it any time with "Set up my feed" under Filters and sorting.</p>
    </section>
  );
}

export const TOUR_STEPS: { target: string; title: string; text: string }[] = [
  { target: "spectrum", title: "The wording scale", text: "The marker is the middle estimate of how left or right the headlines are worded. The band shows how far apart the outlets are. It describes wording, not whether a story is true." },
  { target: "headlines", title: "The same story, worded differently", text: "Rows run from left-worded to right-worded. Look for words that judge instead of report, such as “slams”, “forced” or “admits”, and for who is named as doing what." },
  { target: "omissions", title: "What some leave out", text: "These people and places are named by some outlets and not by others. Only headlines and short excerpts are compared, so the full article may still mention them." },
  { target: "blind", title: "Test yourself", text: "Blind mode hides outlet names and scores. Read the headlines, guess who wrote them, then reveal." },
];

/** Not a dialog: the page stays usable, and Escape or Close ends the tour. */
export function CompareTour({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const heading = useStepFocus(step);
  const { target, title, text } = TOUR_STEPS[step];
  const last = step === TOUR_STEPS.length - 1;
  useEffect(() => {
    const el = document.querySelector(`[data-tour="${target}"]`);
    if (!el) return;
    el.classList.add("is-toured");
    el.scrollIntoView({ block: "start" });
    return () => el.classList.remove("is-toured");
  }, [target]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    // Escape also closes the comparison itself, which should take a second press.
    e.stopPropagation();
    onClose();
  };
  return (
    <aside className="tour" aria-labelledby="tour-title" onKeyDown={onKeyDown}>
      <p className="eyebrow">
        Tour, {step + 1} of {TOUR_STEPS.length}
      </p>
      <h3 id="tour-title" ref={heading} tabIndex={-1} aria-describedby="tour-text">
        {title}
      </h3>
      <p id="tour-text">{text}</p>
      <div className="card__actions">
        {step > 0 && (
          <button type="button" className="btn btn--ghost" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        <button type="button" className="btn btn--primary" onClick={() => (last ? onClose() : setStep(step + 1))}>
          {last ? "Finish" : "Next"}
        </button>
        {!last && (
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Close tour
          </button>
        )}
      </div>
    </aside>
  );
}
