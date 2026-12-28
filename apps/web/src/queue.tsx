import { useEffect, useMemo, useState } from "react";
import {
  QUEUE_COLUMNS,
  addToCollection,
  assignQueueCard,
  collectionShareUrl,
  collectionSpectrum,
  createCollection,
  decodeCollectionShare,
  moveQueueCard,
  normalizeQueueBoard,
  queueBoardStats,
  queueCardAgeTint,
  removeFromCollection,
  setCollectionVisibility,
  updateCollectionNote,
  type Collection,
  type FeedItem,
  type QueueAssignee,
  type QueueBoard,
  type QueueCard,
  type QueueColumn,
} from "./lib";
import { Icon } from "./icons";
import { AttributionBadge } from "./badges";

function lsGet<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function lsSet(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage disabled */
  }
}

function cls(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** Convert a batch dossier item into a minimal FeedItem-like shape for collection spectrum maths. */
function batchToFeedLike(it: any, id: string): FeedItem | null {
  if (!it?.ok || !it.story || !it.cluster) return null;
  const st = it.story;
  const cl = it.cluster;
  const sourceCount = Math.max(1, cl.sourceIds?.length ?? cl.memberCount ?? 1);
  const median = cls(cl.bias?.median);
  const spread = cls(cl.bias?.spread);
  return {
    rank: 0,
    clusterId: cl.id ?? id,
    storyId: st.id,
    headline: st.title,
    sourceName: st.sourceName ?? st.sourceId,
    url: st.url,
    publishedAt: st.publishedAt ?? null,
    preset: "balanced",
    composite: 0,
    scores: { bias: cls(st.scores?.bias), biasConfidence: cls(st.scores?.biasConfidence), biasSpread: spread, virality: cls(st.scores?.virality), memeability: cls(st.scores?.memeability), freshness: cls(st.scores?.freshness), risk: cls(st.scores?.risk), diversity: 0 },
    explanation: "",
    contributions: [],
    riskAdjustment: { included: true, multiplier: 1 },
    computedAt: st.fetchedAt ?? "",
    presetVersion: "presets-v1",
    weights: {},
    memberCount: cl.memberCount ?? sourceCount,
    lifecycle: "active",
    topics: cl.topics ?? st.topics ?? [],
    summary: cl.summary ?? "",
    confidence: cls(cl.confidence),
    bias: { median, min: median, max: median, spread, bySource: {} },
    otherHeadlines: Array.from({ length: Math.max(0, sourceCount - 1) }, (_, i) => ({ storyId: `m${i}`, sourceId: `m${i}`, sourceName: `member ${i + 1}`, headline: "", url: "", publishedAt: null, bias: null })),
    storyScores: null,
    rights: st.rights ?? null,
    attribution: st.attribution ?? st.sourceName ?? st.sourceId ?? "",
  } as unknown as FeedItem;
}

/** Kanban board for saved clusters: candidate / drafting / posted / dropped (PRJ-5994). */
export function MemeQueueBoard({ items, savedIds }: { items: any[]; savedIds: string[] }) {
  const scoreMap = useMemo(() => {
    const m: Record<string, { memeability?: number; risk?: number }> = {};
    savedIds.forEach((id, i) => {
      const it = items[i];
      if (it?.ok && it.story) m[id] = { memeability: cls(it.story.scores?.memeability), risk: cls(it.story.scores?.risk) };
    });
    return m;
  }, [items, savedIds]);
  const [board, setBoard] = useState<QueueBoard>(() => lsGet<QueueBoard>("biaslens_queue_board", {}));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ id: string; column: "posted" | "dropped" } | null>(null);
  const [reasonDraft, setReasonDraft] = useState<Record<string, string>>({});
  const [urlDraft, setUrlDraft] = useState<Record<string, string>>({});
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>(() => lsGet<Record<string, string>>("biaslens_queue_notes", {}));

  useEffect(() => {
    setBoard((prev) => normalizeQueueBoard(savedIds, prev, scoreMap, new Date()));
  }, [savedIds, scoreMap]);

  useEffect(() => {
    lsSet("biaslens_queue_board", board);
  }, [board]);

  const itemById = useMemo(() => {
    const m = new Map<string, any>();
    savedIds.forEach((id, i) => m.set(id, items[i]));
    return m;
  }, [items, savedIds]);
  const stats = queueBoardStats(board);
  const now = new Date();

  const applyMove = (id: string, column: QueueColumn, extra: { reason?: string; postedUrl?: string } = {}) => {
    const res = moveQueueCard(board, id, column, { reason: extra.reason ?? reasonDraft[id], postedUrl: extra.postedUrl ?? urlDraft[id] ?? board[id]?.postedUrl ?? undefined, now: new Date() });
    if (res.error) {
      setError(res.error);
      return false;
    }
    setBoard(res.board);
    setError(null);
    setPending(null);
    return true;
  };

  const requestMove = (id: string, column: QueueColumn) => {
    if (column === "dropped" || column === "posted") {
      setPending({ id, column });
      setError(null);
    } else {
      applyMove(id, column);
    }
  };

  const renderCard = (card: QueueCard) => {
    const id = card.clusterId;
    const it = itemById.get(id);
    const st = it?.ok ? it.story : null;
    const cl = it?.ok ? it.cluster : null;
    const age = queueCardAgeTint(card, now);
    const title = st?.title ?? `${id} (unavailable)`;
    const risk = card.risk ?? cls(st?.scores?.risk);
    const meme = card.memeability ?? cls(st?.scores?.memeability);
    const isPending = pending?.id === id;
    return (
      <article
        key={id}
        className={`qcard qcard--${age.level} ${risk >= 60 ? "qcard--risk" : ""}`}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", id);
          e.dataTransfer.effectAllowed = "move";
        }}
        aria-label={`Queue card: ${title}, ${card.column}, ${card.assignee}`}
      >
        <div className="qcard__top">
          <span className={`qcard__age qcard__age--${age.level}`} title="Age since last board update">
            <Icon name="pulse" size={12} /> {age.label}
          </span>
          {(risk >= 60 || cl?.scores?.risk >= 60) && (
            <span className="qcard__risk" role="note">
              <Icon name="alert" size={13} /> Risk {risk} — review needed
            </span>
          )}
        </div>
        <h4 className="qcard__title">
          {st?.url ? (
            <a href={st.url} target="_blank" rel="noopener noreferrer">
              {title}
            </a>
          ) : (
            title
          )}
        </h4>
        <p className="qcard__meta">
          {st?.sourceName ?? st?.sourceId ?? "unknown source"} · meme {meme} · risk {risk} {cl?.confidence != null ? `· conf ${cl.confidence}` : ""}
        </p>
        <div className="qcard__assign">
          <label className="field field--inline">
            <span>Assignee</span>
            <select
              value={card.assignee}
              onChange={(e) => setBoard(assignQueueCard(board, id, e.target.value as QueueAssignee, new Date()))}
              aria-label={`Assignee for ${title}`}
            >
              <option value="unassigned">Unassigned</option>
              <option value="agent">Agent</option>
              <option value="human">Human</option>
            </select>
          </label>
          <span className={`assign-pill assign-pill--${card.assignee}`}>
            {card.assignee === "unassigned" ? "Unassigned" : card.assignee === "agent" ? "Assigned: Agent" : "Assigned: Human"}
          </span>
        </div>
        <details className="qcard__context">
          <summary>Context packet</summary>
          <ul>
            <li>Lean estimate: {cl?.bias?.median ?? "?"} · spread {cl?.bias?.spread ?? "?"} · confidence {cl?.confidence ?? "?"}</li>
            <li>Topics: {(cl?.topics ?? []).join(", ") || "general"}</li>
            <li>Attribution: {st?.attribution ?? st?.sourceName ?? "n/a"}</li>
            <li>Rights: {st?.rights ? `${st.rights.licenceStatus} · excerpt ≤ ${st.rights.excerptLimit} · images ${st.rights.imageRights}${st.rights.paywall ? " · paywalled" : ""}` : "unavailable"}</li>
            {st?.id && (
              <li>
                <a href={`/api/v1/stories/${encodeURIComponent(st.id)}/brief?preset=meme-hunt&mode=full`} target="_blank" rel="noopener noreferrer">
                  Open brief JSON
                </a>{" "}
                · <a href={st.url} target="_blank" rel="noopener noreferrer">Original headline</a>
              </li>
            )}
          </ul>
          <label className="field">
            <span>Queue note (private, this browser)</span>
            <input
              type="text"
              value={noteDraft[id] ?? ""}
              onChange={(e) => {
                const next = { ...noteDraft, [id]: e.target.value };
                setNoteDraft(next);
                lsSet("biaslens_queue_notes", next);
              }}
              placeholder="Angle idea, owner, reminder…"
            />
          </label>
        </details>
        {card.column === "posted" && card.postedUrl && (
          <p className="qcard__posted">
            <Icon name="external" size={14} />{" "}
            <a href={card.postedUrl} target="_blank" rel="noopener noreferrer">
              View posted meme
            </a>
          </p>
        )}
        {card.column === "dropped" && card.dropReason && (
          <p className="qcard__dropped">
            <strong>Dropped:</strong> {card.dropReason}
          </p>
        )}
        {isPending && pending!.column === "posted" && (
          <div className="qcard__prompt" role="group" aria-label={`Mark ${title} posted`}>
            <label className="field">
              <span>Posted link (required)</span>
              <input
                type="url"
                value={urlDraft[id] ?? card.postedUrl ?? ""}
                onChange={(e) => setUrlDraft({ ...urlDraft, [id]: e.target.value })}
                placeholder="https://…"
              />
            </label>
            <div className="card__actions">
              <button type="button" className="btn btn--primary" onClick={() => applyMove(id, "posted", { postedUrl: urlDraft[id] ?? card.postedUrl ?? "" })}>
                Confirm posted
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setPending(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {isPending && pending!.column === "dropped" && (
          <div className="qcard__prompt" role="group" aria-label={`Drop ${title}`}>
            <label className="field">
              <span>Reason for dropping (required)</span>
              <input
                type="text"
                value={reasonDraft[id] ?? ""}
                onChange={(e) => setReasonDraft({ ...reasonDraft, [id]: e.target.value })}
                placeholder="e.g. stale, not funny, too sensitive, duplicate"
              />
            </label>
            <div className="card__actions">
              <button type="button" className="btn btn--primary" onClick={() => applyMove(id, "dropped", { reason: reasonDraft[id] })}>
                Confirm drop
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setPending(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        <div className="qcard__actions">
          <label className="field field--inline">
            <span>Move to</span>
            <select value={card.column} onChange={(e) => requestMove(id, e.target.value as QueueColumn)} aria-label={`Move ${title} to column`}>
              {QUEUE_COLUMNS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </article>
    );
  };

  return (
    <section className="queue-board-wrap" aria-labelledby="queue-board-title">
      <h3 id="queue-board-title">Meme queue board</h3>
      <p className="panel__meta">
        Drag cards or use the keyboard-accessible "Move to" select. Dropped needs a reason; Posted needs a link. Ageing tint: fresh &lt;2h, aging 2–12h, stale 12–24h, cold ≥24h. Board {stats.total} card{stats.total === 1 ? "" : "s"} · {stats.postedRate !== null ? `${Math.round(stats.postedRate * 100)}% of decided posted` : "no decided cards yet"}.
      </p>
      {error && (
        <div className="state state--error" role="alert">
          {error}
        </div>
      )}
      <div className="queue-board">
        {QUEUE_COLUMNS.map((col) => (
          <section
            key={col.id}
            className={`queue-col queue-col--${col.id}`}
            aria-label={`${col.label} column`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const id = e.dataTransfer.getData("text/plain");
              if (id && board[id]) requestMove(id, col.id);
            }}
          >
            <h4 className="queue-col__head">
              {col.label} <span className="group-count">{stats.counts[col.id]}</span>
            </h4>
            <div className="queue-col__cards">
              {Object.values(board)
                .filter((c) => c.column === col.id)
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.clusterId.localeCompare(b.clusterId))
                .map(renderCard)}
              {stats.counts[col.id] === 0 && <p className="queue-col__empty">Drop a saved card here.</p>}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}

/** Curated collections of saved clusters with notes, explicit private/public toggle, spectrum summary + public snapshot link (PRJ-5995). */
export function CollectionsPanel({ items, savedIds }: { items: any[]; savedIds: string[] }) {
  const [collections, setCollections] = useState<Collection[]>(() => lsGet<Collection[]>("biaslens_collections", []));
  const [activeId, setActiveId] = useState<string | null>(() => lsGet<Collection[]>("biaslens_collections", [])[0]?.id ?? null);
  const [newTitle, setNewTitle] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [shared, setShared] = useState<Collection | null>(null);
  const [sharedRaw, setSharedRaw] = useState<any[]>([]);

  useEffect(() => {
    lsSet("biaslens_collections", collections);
  }, [collections]);

  useEffect(() => {
    try {
      const token = new URLSearchParams(window.location.search).get("collection");
      if (token) {
        const decoded = decodeCollectionShare(token);
        setShared(decoded);
        if (decoded && decoded.items.length > 0) {
          fetch("/api/v1/stories/batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: decoded.items.map((i) => i.clusterId).slice(0, 100), mode: "compact" }) })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => j?.items && setSharedRaw(j.items))
            .catch(() => undefined);
        }
      }
    } catch {
      /* ignore */
    }
  }, []);

  const itemById = useMemo(() => {
    const m = new Map<string, any>();
    savedIds.forEach((id, i) => m.set(id, items[i]));
    return m;
  }, [items, savedIds]);
  const labelFor = (id: string, map: Map<string, any>) => {
    const it = map.get(id);
    return it?.ok && it.story ? it.story.title : id;
  };
  const feedLikes = useMemo(() => {
    const out: FeedItem[] = [];
    savedIds.forEach((id, i) => {
      const f = batchToFeedLike(items[i], id);
      if (f) out.push(f);
    });
    return out;
  }, [items, savedIds]);

  const active = collections.find((c) => c.id === activeId) ?? collections[0] ?? null;

  const updateActive = (fn: (c: Collection) => Collection) => {
    if (!active) return;
    setCollections((prev) => prev.map((c) => (c.id === active.id ? fn(c) : c)));
  };
  const createNew = () => {
    const title = newTitle.trim();
    if (!title) return;
    const col = createCollection(title, savedIds.slice(0, 50));
    setCollections((prev) => [...prev, col]);
    setActiveId(col.id);
    setNewTitle("");
    setStatus(`Created collection “${col.title}” (private by default) with ${col.items.length} saved item(s).`);
  };
  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setStatus("Public collection link copied.");
    } catch {
      setStatus("Copy failed — select the link text to copy.");
    }
  };

  const sharedFeedLikes = useMemo(() => {
    const out: FeedItem[] = [];
    (shared?.items ?? []).forEach((item, i) => {
      const f = batchToFeedLike(sharedRaw[i], item.clusterId);
      if (f) out.push(f);
    });
    return out;
  }, [shared, sharedRaw]);

  return (
    <section className="collections-wrap" aria-labelledby="collections-title">
      <h3 id="collections-title">Collections</h3>
      <p className="panel__meta">Curated cluster sets for teachers/creators. Private by default; toggling Public generates a read-only snapshot link.</p>
      {shared && (
        <div className="collection-shared" role="region" aria-label="Shared collection (read only)">
          <p className="eyebrow">
            Shared collection · read-only <AttributionBadge kind="human" label="Shared by a human" />
          </p>
          <h4>{shared.title}</h4>
          {shared.description && <p>{shared.description}</p>}
          <p className="panel__meta">{collectionSpectrum(shared, sharedFeedLikes).label}</p>
          <ol className="collection-items">
            {shared.items.map((i) => (
              <li key={i.clusterId}>
                <strong>{labelFor(i.clusterId, new Map(shared.items.map((x, idx) => [x.clusterId, sharedRaw[idx]])))}</strong>
                {i.note && <p>{i.note}</p>}
              </li>
            ))}
          </ol>
        </div>
      )}
      <div className="collections__new">
        <label className="field">
          <span>New collection title</span>
          <input type="text" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="e.g. Local elections explainer" maxLength={80} />
        </label>
        <button type="button" className="btn btn--primary" onClick={createNew} disabled={!newTitle.trim()}>
          <Icon name="plus" size={14} /> Create collection (private)
        </button>
      </div>
      {collections.length > 0 && (
        <div className="collections__tabs" role="tablist" aria-label="Collections">
          {collections.map((c) => (
            <button key={c.id} type="button" role="tab" aria-selected={active?.id === c.id} className={`beat-btn ${active?.id === c.id ? "is-active" : ""}`} onClick={() => setActiveId(c.id)}>
              {c.title} <span className="group-count">{c.items.length}</span> · {c.visibility === "public" ? "Public" : "Private"}
            </button>
          ))}
        </div>
      )}
      {status && (
        <p className="panel__meta" role="status">
          {status}
        </p>
      )}
      {active && (
        <div className="collection-editor">
          <label className="field">
            <span>Title</span>
            <input type="text" value={active.title} onChange={(e) => updateActive((c) => ({ ...c, title: e.target.value.slice(0, 80), updatedAt: new Date().toISOString() }))} />
          </label>
          <label className="field">
            <span>Description (optional)</span>
            <input type="text" value={active.description} onChange={(e) => updateActive((c) => ({ ...c, description: e.target.value.slice(0, 280), updatedAt: new Date().toISOString() }))} placeholder="What is this collection for?" />
          </label>
          <div className="collection-visibility" role="group" aria-label="Collection visibility">
            <button type="button" className={`btn ${active.visibility === "private" ? "btn--primary" : "btn--ghost"}`} aria-pressed={active.visibility === "private"} onClick={() => updateActive((c) => setCollectionVisibility(c, "private"))}>
              Private (default)
            </button>
            <button type="button" className={`btn ${active.visibility === "public" ? "btn--primary" : "btn--ghost"}`} aria-pressed={active.visibility === "public"} onClick={() => updateActive((c) => setCollectionVisibility(c, "public"))}>
              Public read-only link
            </button>
            <span className="panel__meta">
              {active.visibility === "public" ? "Public: anyone with the snapshot link can read it (no private data included)." : "Private: only visible in this browser; no link generated."}
            </span>
          </div>
          {active.visibility === "public" &&
            (() => {
              const url = collectionShareUrl(active);
              return url ? (
                <div className="collection-link">
                  <label className="field field--grow">
                    <span>Public read-only link</span>
                    <input type="text" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
                  </label>
                  <button type="button" className="btn btn--ghost" onClick={() => void copyLink(url)}>
                    Copy link
                  </button>
                </div>
              ) : null;
            })()}
          <p className="collection-spectrum" aria-label="Collection spectrum summary">
            <strong>Collection spectrum:</strong> {collectionSpectrum(active, feedLikes).label}
          </p>
          <div className="card__actions">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => updateActive((c) => savedIds.filter((id) => !c.items.some((i) => i.clusterId === id)).reduce((acc, id) => addToCollection(acc, id), c))}
              disabled={savedIds.length === 0}
            >
              Add all saved items
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                setCollections((prev) => prev.filter((c) => c.id !== active.id));
                setActiveId(collections.find((c) => c.id !== active.id)?.id ?? null);
                setStatus(`Deleted collection “${active.title}”.`);
              }}
            >
              <Icon name="trash" size={14} /> Delete collection
            </button>
          </div>
          {active.items.length === 0 ? (
            <p className="state state--empty">No clusters in this collection yet. Use "Add all saved items" or save clusters from the river first.</p>
          ) : (
            <ul className="collection-items">
              {active.items.map((entry) => {
                const it = itemById.get(entry.clusterId);
                const st = it?.ok ? it.story : null;
                return (
                  <li key={entry.clusterId} className="collection-item">
                    <div className="collection-item__head">
                      <strong>
                        {st?.url ? (
                          <a href={st.url} target="_blank" rel="noopener noreferrer">
                            {st.title}
                          </a>
                        ) : (
                          labelFor(entry.clusterId, itemById)
                        )}
                      </strong>
                      <button type="button" className="btn btn--ghost" onClick={() => updateActive((c) => removeFromCollection(c, entry.clusterId))} aria-label={`Remove ${labelFor(entry.clusterId, itemById)} from collection`}>
                        Remove
                      </button>
                    </div>
                    <label className="field">
                      <span>Note for this cluster</span>
                      <textarea
                        rows={2}
                        value={entry.note}
                        maxLength={400}
                        onChange={(e) => updateActive((c) => updateCollectionNote(c, entry.clusterId, e.target.value))}
                        placeholder="Why this story matters / teaching note…"
                      />
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
