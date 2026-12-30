/** Every shared component in every state, for checking looks by eye. Open `/#gallery` (PRJ-6007). */
import { useRef, useState } from "react";
import { AttributionBadge } from "./badges";
import { LifecycleBadge, ScoreChip, Spectrum } from "./components";
import { Icon } from "./icons";
import { Tabs, Tip } from "./ui";

export function Gallery({ onBack }: { onBack: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState("one");
  const [amount, setAmount] = useState(40);
  const [notice, setNotice] = useState(false);
  return (
    <section className="panel gallery" aria-labelledby="gallery-title">
      <div className="panel__head">
        <h2 id="gallery-title">Component gallery</h2>
        <button type="button" className="btn btn--ghost" onClick={onBack}>
          Back to river
        </button>
      </div>
      <p className="panel__note">Examples only. Use Tab to check that every control shows the same focus ring.</p>

      <h3>Button</h3>
      <div className="gallery__row">
        <button type="button" className="btn btn--primary">Primary</button>
        <button type="button" className="btn">Standard</button>
        <button type="button" className="btn btn--ghost">Quiet</button>
        <button type="button" className="btn btn--ghost" aria-pressed="true">Pressed</button>
        <button type="button" className="btn btn--ghost"><Icon name="search" size={14} /> With icon</button>
        <button type="button" className="btn btn--primary" disabled>Primary, disabled</button>
        <button type="button" className="btn" disabled>Standard, disabled</button>
        <button type="button" className="link-btn">Text link</button>
      </div>

      <h3>Badge and chip</h3>
      <div className="gallery__row">
        <LifecycleBadge lifecycle="breaking" />
        <LifecycleBadge lifecycle="developing" />
        <LifecycleBadge lifecycle="settled" />
        <LifecycleBadge lifecycle="archived" />
        <span className="badge badge--coverage">4 outlets</span>
        <AttributionBadge kind="agent" />
        <AttributionBadge kind="human" />
        <AttributionBadge kind="human-verified" />
        <AttributionBadge kind="imported" />
        <ScoreChip label="Meme" value={72} tone="accent" />
        <ScoreChip label="Risk" value={61} tone="warn" />
        <ScoreChip label="Fresh" value={88} />
      </div>

      <h3>Card</h3>
      <div className="gallery__cards">
        <article className="card">
          <h4 className="card__headline">Council approves new cycle lanes</h4>
          <p className="card__provenance"><span className="card__source">Example Gazette</span> · 2 hours ago</p>
          <Spectrum bias={-12} spread={8} ariaLabel="Example lean, slightly left" />
          <div className="card__actions"><button type="button" className="btn btn--primary">Brief</button><button type="button" className="btn btn--ghost">Save</button></div>
        </article>
        <article className="card card--focused">
          <h4 className="card__headline">The card chosen with the keyboard</h4>
          <p className="card__provenance"><span className="card__source">Example Gazette</span> · 3 hours ago</p>
        </article>
        <article className="card card--muted">
          <h4 className="card__headline">A muted card</h4>
          <p className="card__provenance"><span className="card__source">Example Gazette</span> · yesterday</p>
        </article>
      </div>

      <h3>Slider</h3>
      <div className="gallery__row">
        <label className="field">Minimum memeability: {amount}<input type="range" min={0} max={100} value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></label>
        <label className="field">Disabled<input type="range" disabled defaultValue={30} /></label>
      </div>

      <h3>Tabs</h3>
      <Tabs label="Example tabs" panelId="gallery-tab" active={tab} onChange={setTab} tabs={[{ id: "one", label: "First" }, { id: "two", label: "Second" }, { id: "three", label: "Third" }]} />
      <p id="gallery-tab" role="tabpanel">You are on the {tab === "one" ? "first" : tab === "two" ? "second" : "third"} tab. Arrow keys move between them.</p>

      <h3>Tooltip</h3>
      <Tip text="It opens on hover, tap or focus. Escape closes it.">What is this?</Tip>

      <h3>Dialog and notice</h3>
      <div className="gallery__row">
        <button type="button" className="btn" onClick={() => dialog.current?.showModal()}>Open dialog</button>
        <button type="button" className="btn" onClick={() => setNotice(true)}>Show notice</button>
      </div>
      <dialog ref={dialog} className="dialog" aria-labelledby="gallery-dialog">
        <h4 id="gallery-dialog">Example dialog</h4>
        <p>Escape or the button closes it.</p>
        <button type="button" className="btn btn--primary" onClick={() => dialog.current?.close()}>Close</button>
      </dialog>
      <div role="status">
        {notice && (
          <div className="banner banner--undo">
            Example notice.{" "}
            <button type="button" className="btn btn--ghost" onClick={() => setNotice(false)}>Dismiss</button>
          </div>
        )}
      </div>
      <div className="banner banner--stale">A warning banner</div>
      <div className="banner banner--warn">An error banner</div>
      <div className="banner banner--update">An update banner</div>

      <h3>Search list</h3>
      <p>Press <kbd>Ctrl</kbd> <kbd>K</kbd> on the river to open the real one.</p>
      <div className="gallery__hits" role="listbox" aria-label="Example results">
        <div className="palette-hit" aria-selected="true" role="option"><span className="palette-hit__title">Chosen result</span><span className="palette-hit__detail">Example Gazette</span></div>
        <div className="palette-hit" aria-selected="false" role="option"><span className="palette-hit__title">Other result</span><span className="palette-hit__detail">Example Gazette</span></div>
      </div>
    </section>
  );
}
