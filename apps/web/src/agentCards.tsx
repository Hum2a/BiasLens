/** Who works on BiasLens and how often a person overturned them (PRJ-6000). */
import type { AgentProfileCard } from "@biaslens/shared";
import { formatClock, formatRelativeTime } from "./lib";
import { Waiting, useJson } from "./storyHistory";

export function overturnText(c: Pick<AgentProfileCard, "review" | "kind">): string {
  const r = c.review;
  if (!r) return c.kind === "agent" ? "No accuracy figure: people do not review its picks one by one." : "No accuracy figure: it makes no judgements.";
  if (r.overturnRate === null) return "No person has reviewed its calls yet, so there is no accuracy figure.";
  return `A person overturned ${r.overturned} of the ${r.reviewed} calls they reviewed (${Math.round(r.overturnRate * 100)}%)${r.corrected ? ` and corrected ${r.corrected}` : ""}.${r.early ? " Too few to rely on yet." : ""}`;
}

export function AgentCard({ card, onShow }: { card: AgentProfileCard; onShow: () => void }) {
  const show = card.kind === "agent" ? "Show its actions" : "Show BiasLens actions";
  return (
    <li>
      <p>
        <strong>{card.name}</strong> <span className="badge">{card.kind === "agent" ? "Agent" : "Automatic"}</span>{" "}
        <span className={`tag ${card.status === "paused" ? "tag--caution" : "tag--safe"}`}>{card.status === "paused" ? "Paused" : "Active"}</span>
      </p>
      {card.pausedReason && <p className="panel__meta">{card.pausedReason}</p>}
      <p>{card.role}</p>
      <p className="panel__meta">Covers: {card.covers}.</p>
      {card.lastWork && (
        <p className="panel__meta">
          Last: {card.lastWork.text},{" "}
          <time dateTime={card.lastWork.at} title={formatClock(card.lastWork.at)}>
            {formatRelativeTime(card.lastWork.at)}
          </time>
          .
        </p>
      )}
      <p className="panel__meta">{overturnText(card)}</p>
      <button type="button" className="btn btn--ghost" onClick={onShow} aria-label={`${show} (${card.name})`}>
        {show}
      </button>
    </li>
  );
}

export function AgentCards({ onShow }: { onShow: (actor: string, automatic: boolean) => void }) {
  const { data, error, retry } = useJson<{ items: AgentProfileCard[]; note: string }>("/api/v1/agents");
  return (
    <section aria-labelledby="agents-title">
      <h3 id="agents-title">Who works on this</h3>
      {data ? (
        <>
          <ul className="agents">
            {data.items.map((c) => (
              <AgentCard key={c.id} card={c} onShow={() => onShow(c.actor, c.kind === "automatic")} />
            ))}
          </ul>
          <p className="panel__meta">{data.note}</p>
        </>
      ) : (
        <Waiting what="The list of agents" error={error} retry={retry} />
      )}
    </section>
  );
}
