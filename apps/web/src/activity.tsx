/** Who did what: agents, human editors and the pipeline (PRJ-5999). */
import { useEffect, useRef, useState } from "react";
import { ACTIVITY_ACTIONS, ACTIVITY_KINDS, type ActivityAction, type ActivityItem, type ActivityKind } from "@biaslens/shared";
import { asLoadError, Failure, getJson, type LoadError } from "./load";
import { AttributionBadge } from "./badges";
import { formatClock, formatRelativeTime } from "./lib";
import { AgentCards } from "./agentCards";
import { TaskBoard } from "./tasks";

const KIND_LABELS: Record<ActivityKind, string> = { agent: "Agent", human: "Human", system: "Automatic" };
const ACTION_LABELS: Record<ActivityAction, string> = {
  ingested: "Read feeds",
  clustered: "Grouped stories",
  meme_flagged: "Picked for a meme",
  feedback: "Gave feedback",
  corrected: "Corrected",
  edited: "Edited or reviewed",
  source_changed: "Changed a source",
  task: "Tasks",
};

export function ActivityRow({ item }: { item: ActivityItem }) {
  const { actor, target, confidence } = item;
  return (
    <li className={`activity activity--${actor.kind}`}>
      <span className="activity__avatar" aria-hidden="true">
        {actor.name.slice(0, 1).toUpperCase()}
      </span>
      <div>
        <p className="activity__head">
          <strong>{actor.name}</strong> {actor.kind === "system" ? <span className="badge">{KIND_LABELS.system}</span> : <AttributionBadge kind={actor.kind} />}{" "}
          <time dateTime={item.at} title={formatClock(item.at)}>
            {formatRelativeTime(item.at)}
          </time>
        </p>
        <p>
          {item.summary}:{" "}
          <a href={target.articleUrl ?? target.href} target="_blank" rel="noopener noreferrer">
            {target.label}
          </a>
          {target.articleUrl && (
            <>
              {" · "}
              <a href={target.href} target="_blank" rel="noopener noreferrer" aria-label={`BiasLens record for ${target.label}`}>
                BiasLens record
              </a>
            </>
          )}
        </p>
        {confidence && (
          <p className="panel__meta">
            {confidence.basis === "merge_score" ? "Similarity of the two groups" : "Confidence that these articles belong together"}: {Math.round(confidence.value * 100)}%
          </p>
        )}
      </div>
    </li>
  );
}

export function ActivityFeed({ onBack }: { onBack: () => void }) {
  const [kind, setKind] = useState("");
  const [action, setAction] = useState("");
  const [actor, setActor] = useState("");
  const [tick, setTick] = useState(0);
  const list = useRef<HTMLHeadingElement>(null);
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [agents, setAgents] = useState<string[]>([]);
  const [error, setError] = useState<LoadError | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    const params = new URLSearchParams();
    if (kind) params.set("kind", kind);
    if (action) params.set("action", action);
    if (actor) params.set("actor", actor);
    getJson(`/api/v1/activity?${params.toString()}`)
      .then((j) => {
        if (cancelled) return;
        setItems(j.items);
        // Keep earlier names, so narrowing by action does not empty the agent list.
        setAgents((prev) => [...new Set([...prev, ...j.actors.filter((a: ActivityItem["actor"]) => a.kind === "agent").map((a: ActivityItem["actor"]) => a.name)])].sort());
      })
      .catch((e) => {
        if (!cancelled) setError(asLoadError(e));
      });
    return () => {
      cancelled = true;
    };
  }, [kind, action, actor, tick]);

  return (
    <section className="panel" aria-labelledby="activity-title">
      <div className="panel__head">
        <div>
          <p className="eyebrow">Who did what</p>
          <h2 id="activity-title">Activity</h2>
        </div>
        <div className="card__actions">
          <button type="button" className="btn btn--ghost" onClick={() => setTick((t) => t + 1)}>
            Refresh
          </button>
          <button type="button" className="btn btn--ghost" onClick={onBack}>
            Back to river
          </button>
        </div>
      </div>
      <TaskBoard />
      <AgentCards
        onShow={(name, automatic) => {
          setKind(automatic ? "system" : "agent");
          setAction("");
          setActor(automatic ? "" : name);
          list.current?.focus();
        }}
      />
      <h3 ref={list} tabIndex={-1}>
        Recent actions
      </h3>
      <p className="panel__meta">Recent actions only. Actions about hidden or removed stories are left out.</p>
      <div className="corrections-feed__filters">
        <label className="field">
          <span>Who</span>
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Everyone</option>
            {ACTIVITY_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Action</span>
          <select value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">All actions</option>
            {ACTIVITY_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {ACTION_LABELS[a]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Agent</span>
          <select value={actor} onChange={(e) => setActor(e.target.value)}>
            <option value="">Any agent</option>
            {[...new Set([...agents, ...(actor ? [actor] : [])])].map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error ? (
        <Failure what="Activity" error={error} onRetry={() => setTick((t) => t + 1)} />
      ) : items === null ? (
        <div className="skeleton-lines" role="status" aria-label="Loading activity">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div className="skeleton skeleton--title" key={i} />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p role="status">No recent actions match these filters.</p>
      ) : (
        <ul className="activity-list">
          {items.map((i, n) => (
            <ActivityRow key={`${i.id}-${n}`} item={i} />
          ))}
        </ul>
      )}
    </section>
  );
}
