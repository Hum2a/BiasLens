import { Waiting, useJson } from "./storyHistory";

interface Side {
  storyId: string;
  sourceName: string;
  headline: string;
  url: string;
  tone: number;
  toneWords: string[];
}

export interface Contrast {
  clusterId: string;
  page: string;
  contrast: number;
  sharedWords: string[];
  warmer: Side;
  colder: Side;
  risk: { score: number; serious: boolean; terms: string[] };
  format: { name: string; panels: string[] } | null;
}

export const contrastSize = (n: number) => (n >= 40 ? "very different" : n >= 25 ? "clearly different" : "somewhat different");

/** What the tone reading rests on, so a reader can disagree with it. */
export const toneReason = (s: Pick<Side, "toneWords">) => (s.toneWords.length ? `Tone words: ${s.toneWords.join(", ")}` : "No strong tone words");

function Headline({ side }: { side: Side }) {
  return (
    <blockquote className="contrast__side" cite={side.url}>
      <strong>{side.sourceName}</strong>
      <p>
        <a href={side.url} target="_blank" rel="noopener noreferrer">
          {side.headline}
        </a>
      </p>
      <p className="panel__meta">{toneReason(side)}</p>
    </blockquote>
  );
}

export function ContrastCard({ item }: { item: Contrast }) {
  const id = `contrast-${item.clusterId}`;
  return (
    <li className="contrast">
      <div className="contrast__pair">
        <Headline side={item.warmer} />
        <Headline side={item.colder} />
      </div>
      <p className="contrast__meter">
        <label htmlFor={id}>Tone gap</label>
        <meter id={id} min={0} max={100} value={item.contrast} />
        <span>
          {item.contrast} of 100, {contrastSize(item.contrast)}
        </span>
      </p>
      {item.format ? (
        <p>
          <strong>Format idea:</strong> two panels, one headline in each, with the outlet named under it.
        </p>
      ) : (
        <p className="contrast__serious">
          <strong>Serious subject.</strong> A person must check this before anyone makes a meme from it
          {item.risk.terms.length > 0 && ` (it mentions: ${item.risk.terms.slice(0, 3).join(", ")})`}. No format is suggested.
        </p>
      )}
      <a className="btn btn--ghost" href={item.page} aria-label={`Compare all headlines: ${item.warmer.headline}`}>
        Compare all headlines
      </a>
    </li>
  );
}

export function HeadlineContrasts() {
  const { data, error, retry } = useJson<{ items: Contrast[]; note: string }>("/api/v1/contrasts?limit=12");
  return (
    <section className="viz-card" aria-labelledby="contrasts-title">
      <h3 id="contrasts-title">Same story, different tone</h3>
      <p className="viz-card__question">Which outlets describe one event most differently? Last three days.</p>
      {!data ? (
        <Waiting what="The headline pairs" error={error} retry={retry} />
      ) : data.items.length === 0 ? (
        <p className="state state--empty viz-empty">No clear differences in tone right now.</p>
      ) : (
        <ul className="contrasts">
          {data.items.map((i) => (
            <ContrastCard key={i.clusterId} item={i} />
          ))}
        </ul>
      )}
      {data && <p className="viz-caption">{data.note}</p>}
    </section>
  );
}
