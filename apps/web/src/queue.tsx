import { useEffect, useMemo, useRef, useState } from "react";
import { PRESET_VERSION } from "@biaslens/shared";
import {
  QUEUE_COLUMNS,
  addToCollection,
  assignQueueCard,
  collectionShareUrl,
  collectionSpectrum,
  createCollection,
  decodeCollectionShare,
  describeQueueCard,
  mergeQueueBoards,
  moveQueueCard,
  normalizeQueueBoard,
  queueBoardStats,
  queueCardAgeTint,
  removeFromCollection,
  setCollectionVisibility,
  updateCollectionNote,
  type BoardConflict,
  type Collection,
  type FeedItem,
  type QueueAssignee,
  type QueueBoard,
  type QueueCard,
  type QueueColumn,
  pollWhileVisible
} from "./lib";
import { asLoadError, Failure, getJson, type LoadError } from "./load";
import { Tabs } from "./ui";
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
    presetVersion: PRESET_VERSION,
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

interface SharedQueueViewData {
  shareId: string;
  title: string;
  permission: "read_only" | "assignable";
  permissionsLabel: string;
  instructions: string;
  board: Record<string, any>;
  status: string;
  revokedAt: string | null;
  expiresAt: string | null;
  lastCompletionAt: string | null;
  completionCount: number;
  events: { id: string; type: string; clusterId: string | null; actor: string | null; payload: any; createdAt: string }[];
  allowedActions: string[];
}

/** Owner share panel inside the queue board: create read-only/assignable links, list/revoke, sync completions (PRJ-5996). */
function QueueSharePanel({
  board,
  noteDraft,
  itemById,
  onSync,
}: {
  board: QueueBoard;
  noteDraft: Record<string, string>;
  itemById: Map<string, any>;
  onSync: (sharedBoard: Record<string, any>) => void;
}) {
  const [apiKey, setApiKey] = useState("");
  const [title, setTitle] = useState("Meme queue handoff");
  const [permission, setPermission] = useState<"read_only" | "assignable">("read_only");
  const [instructions, setInstructions] = useState("Use the brief fields; captions must contain no personal names.");
  const [shares, setShares] = useState<any[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const authHeaders = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${apiKey.trim()}` });
  const loadShares = async () => {
    if (!apiKey.trim()) return;
    try {
      const r = await fetch("/api/v1/queues/shares", { headers: { Authorization: `Bearer ${apiKey.trim()}` } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? `HTTP ${r.status}`);
      setShares(j.items ?? []);
    } catch (e) {
      setMsg(`Could not load shares: ${(e as Error).message}`);
    }
  };
  useEffect(() => {
    if (!apiKey.trim() || shares.length === 0) return;
    return pollWhileVisible(() => void loadShares(), 5000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiKey, shares.length]);

  const createShare = async () => {
    if (!apiKey.trim()) {
      setMsg("Enter an agent API key (kept in memory only, not saved) to create a share link.");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const enriched: Record<string, any> = {};
      for (const [id, card] of Object.entries(board)) {
        const it = itemById.get(id);
        enriched[id] = {
          ...card,
          title: it?.ok ? it.story.title : id,
          sourceName: it?.ok ? it.story.sourceName ?? it.story.sourceId : undefined,
          note: noteDraft[id] ?? "",
        };
      }
      const r = await fetch("/api/v1/queues/share", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ title, permission, instructions, board: enriched }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? `HTTP ${r.status}`);
      setMsg(`Created ${j.permission === "read_only" ? "read-only" : "assignable"} link: ${j.url}`);
      await loadShares();
    } catch (e) {
      setMsg(`Share failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (shareId: string) => {
    try {
      const r = await fetch(`/api/v1/queues/shares/${encodeURIComponent(shareId)}/revoke`, { method: "POST", headers: authHeaders(), body: "{}" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? `HTTP ${r.status}`);
      setMsg(`Revoked share ${shareId}; link now returns 410 QUEUE_SHARE_REVOKED.`);
      await loadShares();
    } catch (e) {
      setMsg(`Revoke failed: ${(e as Error).message}`);
    }
  };

  const syncCompletions = async (shareId: string) => {
    try {
      const r = await fetch(`/api/v1/queues/shares/${encodeURIComponent(shareId)}`, { headers: { Authorization: `Bearer ${apiKey.trim()}` } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? `HTTP ${r.status}`);
      onSync(j.board ?? {});
      setMsg(`Synced completions from share ${shareId} (${j.completionCount} completion${j.completionCount === 1 ? "" : "s"}).`);
    } catch (e) {
      setMsg(`Sync failed: ${(e as Error).message}`);
    }
  };

  return (
    <section className="queue-share-panel" aria-labelledby="queue-share-title">
      <h3 id="queue-share-title">Share queue &amp; agent handoff view</h3>
      <p className="panel__meta">
        Create a link for another agent/human: <strong>read-only</strong> (packet + completion state only) or <strong>assignable</strong> (they can mark drafting/posted/dropped). Links can be revoked; completion callbacks update the board.
      </p>
      <div className="queue-share-form">
        <label className="field">
          <span>Agent API key (memory only, never stored)</span>
          <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="bl_live_…" aria-label="Agent API key for sharing" />
        </label>
        <button type="button" className="btn btn--ghost" onClick={() => void loadShares()} disabled={!apiKey.trim()}>
          Load my shares
        </button>
        <label className="field">
          <span>Share title</span>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value.slice(0, 100))} />
        </label>
        <label className="field">
          <span>Permissions</span>
          <select value={permission} onChange={(e) => setPermission(e.target.value as "read_only" | "assignable")}>
            <option value="read_only">Read-only — view packet + completion state</option>
            <option value="assignable">Assignable — can mark drafting/posted/dropped</option>
          </select>
        </label>
        <label className="field field--grow">
          <span>Instructions for the assigned agent/human</span>
          <input type="text" value={instructions} onChange={(e) => setInstructions(e.target.value.slice(0, 1000))} />
        </label>
        <button type="button" className="btn btn--primary" onClick={() => void createShare()} disabled={busy || !title.trim()}>
          <Icon name="share" size={14} /> Create share link
        </button>
      </div>
      {msg && (
        <p className="panel__meta" role="status">
          {msg}
        </p>
      )}
      {shares.length > 0 && (
        <ul className="share-list">
          {shares.map((s) => (
            <li key={s.shareId} className={`share-item share-item--${s.status}`}>
              <div>
                <strong>{s.title}</strong>{" "}
                <span className="assign-pill">{s.permission === "assignable" ? "Assignable" : "Read-only"}</span>{" "}
                <span className={`share-status share-status--${s.status}`}>{s.status}</span>
                <div className="health-card__meta">
                  {s.permissionsLabel} · {s.completionCount} completion{s.completionCount === 1 ? "" : "s"}
                  {s.lastCompletionAt ? ` · last ${new Date(s.lastCompletionAt).toLocaleString()}` : ""}
                </div>
                <input className="share-url" type="text" readOnly value={s.url} onFocus={(e) => e.currentTarget.select()} aria-label={`Share URL for ${s.title}`} />
              </div>
              <div className="card__actions">
                <button type="button" className="btn btn--ghost" onClick={() => void syncCompletions(s.shareId)} disabled={s.status !== "active" || !apiKey.trim()}>
                  <Icon name="refresh" size={14} /> Sync completions
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => void revoke(s.shareId)} disabled={s.status !== "active" || !apiKey.trim()}>
                  <Icon name="close" size={14} /> Revoke link
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Two versions of one card, for the person to choose between (PRJ-6031). */
function Conflict({ title, mine, theirs, mineLabel, theirsLabel, onMine, onTheirs }: { title: string; mine: Parameters<typeof describeQueueCard>[0]; theirs: Parameters<typeof describeQueueCard>[0]; mineLabel: string; theirsLabel: string; onMine: () => void; onTheirs: () => void }) {
  return (
    <div className="conflict" role="alert">
      <strong>{title}</strong>
      <dl>
        <dt>{mineLabel}</dt>
        <dd>{describeQueueCard(mine)}</dd>
        <dt>{theirsLabel}</dt>
        <dd>{describeQueueCard(theirs)}</dd>
      </dl>
      <div className="card__actions">
        <button type="button" className="btn btn--ghost" onClick={onMine}>
          Use “{mineLabel}”
        </button>
        <button type="button" className="btn btn--ghost" onClick={onTheirs}>
          Keep “{theirsLabel}”
        </button>
      </div>
    </div>
  );
}

/** Public shared-queue / agent handoff view opened via ?queue=<token> (PRJ-5996). */
export function SharedQueuePage({ token }: { token: string }) {
  const [data, setData] = useState<SharedQueueViewData | null>(null);
  const [error, setError] = useState<LoadError | null>(null);
  /** The card as it was when the person began filling in the form, so a later change by someone else is noticed (PRJ-6031). */
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ theirs: QueueCard; mine: Pick<QueueCard, "column" | "assignee" | "postedUrl" | "dropReason"> } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [cardId, setCardId] = useState("");
  const [completionStatus, setCompletionStatus] = useState<"drafting" | "posted" | "dropped">("drafting");
  const [postedUrl, setPostedUrl] = useState("");
  const [dropReason, setDropReason] = useState("");
  const [actorName, setActorName] = useState("");
  const [note, setNote] = useState("");

  const load = async () => {
    try {
      const j = await getJson(`/api/v1/queues/share/${encodeURIComponent(token)}`);
      setData(j);
      setError(null);
      const cards = Object.keys(j.board ?? {});
      setCardId((cur) => (cur && cards.includes(cur) ? cur : cards[0] ?? ""));
    } catch (e) {
      setError(asLoadError(e));
    }
  };
  useEffect(() => {
    void load();
    return pollWhileVisible(() => void load(), 5000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const clearForm = () => {
    setPostedUrl("");
    setDropReason("");
    setNote("");
    setOpenedAt(null);
    setConflict(null);
  };
  const cardVersion = (data?.board as Record<string, { updatedAt?: string }> | undefined)?.[cardId]?.updatedAt ?? null;
  const beginEdit = () => setOpenedAt((cur) => cur ?? cardVersion);

  const submitCompletion = async (expected = openedAt ?? cardVersion) => {
    setStatus(null);
    try {
      const j = await getJson(`/api/v1/queues/share/${encodeURIComponent(token)}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clusterId: cardId,
          status: completionStatus,
          ...(completionStatus === "posted" ? { postedUrl } : {}),
          ...(completionStatus === "dropped" ? { dropReason } : {}),
          actorName: actorName.trim() || undefined,
          note: note.trim() || undefined,
          expectedUpdatedAt: expected ?? undefined,
        }),
      });
      setData(j);
      setStatus("Completion saved — the owner board updates on next sync/poll.");
      clearForm();
    } catch (e) {
      const err = asLoadError(e);
      if (err.code === "CARD_CHANGED" && err.body.current) {
        setConflict({ theirs: err.body.current as QueueCard, mine: { column: completionStatus, assignee: "unassigned", postedUrl: postedUrl || null, dropReason: dropReason || null } });
        return;
      }
      setStatus(`Not saved. ${err.message} Error code: ${err.reference}`);
    }
  };

  if (error && !data) {
    return (
      <section className="panel shared-queue-page" aria-labelledby="shared-queue-title">
        <h2 id="shared-queue-title">Shared queue unavailable</h2>
        <Failure what="The shared queue" error={error} onRetry={() => void load()} />
        <p className="panel__meta">If the owner revoked or expired this link it cannot be reopened; ask them for a new link.</p>
      </section>
    );
  }
  if (!data) {
    return (
      <section className="panel shared-queue-page" aria-label="Loading shared queue">
        <div className="skeleton skeleton--line" />
        <div className="skeleton skeleton--title" />
      </section>
    );
  }
  const cards = Object.values(data.board ?? {});
  const columns: { id: string; label: string }[] = [
    { id: "candidate", label: "Candidate" },
    { id: "drafting", label: "Drafting" },
    { id: "posted", label: "Posted" },
    { id: "dropped", label: "Dropped" },
  ];
  return (
    <section className="panel shared-queue-page" aria-labelledby="shared-queue-title">
      <p className="eyebrow">
        Shared queue · agent handoff view · <AttributionBadge kind="agent" label={data.permission === "assignable" ? "Assignable link" : "Read-only link"} />
      </p>
      <h2 id="shared-queue-title">{data.title}</h2>
      <p>
        <strong>Permissions:</strong> {data.permissionsLabel}. Status: {data.status}.
        {data.expiresAt ? ` Expires ${new Date(data.expiresAt).toLocaleString()}.` : ""}
      </p>
      {data.instructions && (
        <p className="panel__meta">
          <strong>Instructions:</strong> {data.instructions}
        </p>
      )}
      <div className="queue-board">
        {columns.map((col) => (
          <section key={col.id} className={`queue-col queue-col--${col.id}`} aria-label={`${col.label} column`}>
            <h4 className="queue-col__head">
              {col.label} <span className="group-count">{cards.filter((c: any) => c.column === col.id).length}</span>
            </h4>
            <div className="queue-col__cards">
              {cards
                .filter((c: any) => c.column === col.id)
                .map((c: any) => (
                  <article key={c.clusterId} className="qcard">
                    <h4 className="qcard__title">{c.title ?? c.clusterId}</h4>
                    <p className="qcard__meta">
                      {c.sourceName ?? "unknown source"} · meme {c.memeability ?? "?"} · risk {c.risk ?? "?"} · {c.assignee ?? "unassigned"}
                    </p>
                    {c.note && <p className="panel__meta">Note: {c.note}</p>}
                    {c.column === "posted" && c.postedUrl && (
                      <p className="qcard__posted">
                        <a href={c.postedUrl} target="_blank" rel="noopener noreferrer">
                          Posted link
                        </a>
                      </p>
                    )}
                    {c.column === "dropped" && c.dropReason && (
                      <p className="qcard__dropped">
                        <strong>Dropped:</strong> {c.dropReason}
                      </p>
                    )}
                  </article>
                ))}
              {cards.filter((c: any) => c.column === col.id).length === 0 && <p className="queue-col__empty">Empty</p>}
            </div>
          </section>
        ))}
      </div>
      {data.permission === "assignable" ? (
        <section className="shared-completion" aria-labelledby="shared-completion-title">
          <h3 id="shared-completion-title">Agent completion callback</h3>
          <p className="panel__meta">Update a card on this assignable link. Posted requires a link; dropped requires a reason. Changes appear in the completion state below and on the owner board.</p>
          {error && <p role="status">Updates are not arriving. {error.message} Showing the last copy.</p>}
          <div className="queue-share-form" onChange={beginEdit}>
            <label className="field">
              <span>Card</span>
              <select
                value={cardId}
                onChange={(e) => {
                  e.stopPropagation();
                  setOpenedAt(null);
                  setConflict(null);
                  setCardId(e.target.value);
                }}
              >
                {cards.map((c: any) => (
                  <option key={c.clusterId} value={c.clusterId}>
                    {c.title ?? c.clusterId} ({c.column})
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Status</span>
              <select value={completionStatus} onChange={(e) => setCompletionStatus(e.target.value as "drafting" | "posted" | "dropped")}>
                <option value="drafting">Drafting</option>
                <option value="posted">Posted (needs link)</option>
                <option value="dropped">Dropped (needs reason)</option>
              </select>
            </label>
            {completionStatus === "posted" && (
              <label className="field">
                <span>Posted link</span>
                <input type="url" value={postedUrl} onChange={(e) => setPostedUrl(e.target.value)} placeholder="https://…" />
              </label>
            )}
            {completionStatus === "dropped" && (
              <label className="field">
                <span>Drop reason</span>
                <input type="text" value={dropReason} onChange={(e) => setDropReason(e.target.value)} placeholder="e.g. stale, duplicate, too sensitive" />
              </label>
            )}
            <label className="field">
              <span>Your name / agent id</span>
              <input type="text" value={actorName} onChange={(e) => setActorName(e.target.value)} placeholder="e.g. meme-agent-2" />
            </label>
            <label className="field field--grow">
              <span>Note (optional)</span>
              <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <button type="button" className="btn btn--primary" onClick={() => void submitCompletion()} disabled={!cardId || conflict !== null}>
              <Icon name="check" size={14} /> Submit completion
            </button>
          </div>
          {conflict && (
            <Conflict
              title="Someone else changed this card after you opened it"
              mine={conflict.mine}
              theirs={conflict.theirs}
              mineLabel="Yours"
              theirsLabel="Now saved"
              onMine={() => {
                const expected = conflict.theirs.updatedAt;
                setConflict(null);
                setOpenedAt(expected);
                void submitCompletion(expected);
              }}
              onTheirs={() => {
                clearForm();
                void load();
              }}
            />
          )}
          {status && (
            <p className="panel__meta" role="status">
              {status}
            </p>
          )}
        </section>
      ) : (
        <p className="panel__meta">
          <Icon name="eyeOff" size={14} /> Read-only link: view the packet and completion state only. Completion updates are disabled.
        </p>
      )}
      <section className="shared-events" aria-labelledby="shared-events-title">
        <h3 id="shared-events-title">Completion callback state ({data.completionCount})</h3>
        {data.lastCompletionAt && <p className="panel__meta">Last completion: {new Date(data.lastCompletionAt).toLocaleString()}</p>}
        {data.events.filter((e) => e.type === "completion").length === 0 ? (
          <p className="panel__meta">No completions yet.</p>
        ) : (
          <ul className="shared-event-list">
            {data.events
              .filter((e) => e.type === "completion")
              .map((e) => (
                <li key={e.id}>
                  <strong>{e.payload.status}</strong> {e.clusterId ? `· ${e.clusterId}` : ""} · by {e.actor ?? "unknown"} · {new Date(e.createdAt).toLocaleString()}
                  {e.payload.postedUrl ? ` · ${e.payload.postedUrl}` : ""}
                  {e.payload.dropReason ? ` · reason: ${e.payload.dropReason}` : ""}
                  {e.payload.note ? ` · note: ${e.payload.note}` : ""}
                </li>
              ))}
          </ul>
        )}
      </section>
    </section>
  );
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

  /** The board both tabs last agreed on. Edits since then in this tab and in storage are combined, not overwritten. */
  const agreed = useRef(board);
  const latest = useRef(board);
  latest.current = board;
  const [conflicts, setConflicts] = useState<BoardConflict[]>([]);
  const combine = () => {
    const saved = lsGet<QueueBoard>("biaslens_queue_board", {});
    const { board: merged, conflicts: found } = mergeQueueBoards(agreed.current, latest.current, saved);
    agreed.current = merged;
    if (JSON.stringify(merged) !== JSON.stringify(saved)) lsSet("biaslens_queue_board", merged);
    if (JSON.stringify(merged) !== JSON.stringify(latest.current)) setBoard(merged);
    if (found.length) setConflicts((prev) => [...prev.filter((c) => !found.some((f) => f.clusterId === c.clusterId)), ...found]);
  };
  useEffect(combine, [board]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === "biaslens_queue_board" && combine();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const settle = (c: BoardConflict, card: QueueCard | null) => {
    setConflicts((prev) => prev.filter((x) => x.clusterId !== c.clusterId));
    if (card) setBoard((prev) => ({ ...prev, [c.clusterId]: { ...card, updatedAt: new Date().toISOString() } }));
  };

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
      {conflicts.map((c) => (
        <Conflict
          key={c.clusterId}
          title={`Changed in two tabs: ${itemById.get(c.clusterId)?.story?.title ?? c.clusterId}`}
          mine={c.mine}
          theirs={c.theirs}
          mineLabel="This tab"
          theirsLabel="Other tab"
          onMine={() => settle(c, c.mine)}
          onTheirs={() => settle(c, null)}
        />
      ))}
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
      <QueueSharePanel
        board={board}
        noteDraft={noteDraft}
        itemById={itemById}
        onSync={(sharedBoard) => {
          setBoard((prev) => {
            const next = { ...prev };
            for (const [id, card] of Object.entries(sharedBoard ?? {})) {
              if (!next[id] || !card) continue;
              next[id] = {
                ...next[id],
                column: card.column ?? next[id].column,
                assignee: card.assignee ?? next[id].assignee,
                postedUrl: card.postedUrl ?? next[id].postedUrl,
                dropReason: card.dropReason ?? next[id].dropReason,
                updatedAt: card.updatedAt ?? next[id].updatedAt,
              };
            }
            return next;
          });
        }}
      />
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
        <Tabs
          label="Collections"
          panelId="collection-panel"
          active={active?.id}
          onChange={setActiveId}
          tabs={collections.map((c) => ({
            id: c.id,
            label: (
              <>
                {c.title} <span className="group-count">{c.items.length}</span> · {c.visibility === "public" ? "Public" : "Private"}
              </>
            ),
          }))}
        />
      )}
      {status && (
        <p className="panel__meta" role="status">
          {status}
        </p>
      )}
      {active && (
        <div className="collection-editor" role="tabpanel" id="collection-panel" aria-label={active.title}>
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
          <p className="collection-spectrum">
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
