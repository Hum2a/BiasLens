/** Give a story to an agent and see how it is going (PRJ-6004). The key stays in this page and is gone when it closes. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { isActiveTask, TASK_KINDS, TASK_PRIORITIES, TASK_STATUSES, type AgentTask, type PublicTask, type TaskKind, type TaskPriority } from "@biaslens/shared";
import { formatClock, formatRelativeTime } from "./lib";
import { asLoadError, getJson, LoadError } from "./load";

type MyTask = AgentTask & { headline: string | null; url: string | null };
interface Mine {
  agent: string;
  agents: string[];
  toDo: MyTask[];
  given: MyTask[];
}
interface Tasks {
  byCluster: Map<string, PublicTask[]>;
  mine: Mine | null;
  /** Finished tasks this browser gave out and has not been told about. */
  news: PublicTask[];
  dismissNews: () => void;
  signIn: (key: string) => Promise<void>;
  signOut: () => void;
  send: (path: string, body: unknown) => Promise<AgentTask>;
}

const KEY = "biaslens_given_tasks";
export function parseGiven(raw: string | null): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
  } catch {
    return [];
  }
}
const readGiven = () => {
  try {
    return parseGiven(localStorage.getItem(KEY));
  } catch {
    return [];
  }
};

/** The state in words, for a card. */
export function taskText(t: Pick<PublicTask, "kind" | "assignee" | "status">): string {
  const who = t.assignee ?? "any agent";
  const what = TASK_KINDS[t.kind].toLowerCase();
  if (t.status === "in_progress") return `${who} is working on it: ${what}`;
  if (t.status === "done") return `${who} finished: ${what}`;
  if (t.status === "declined") return `${who} declined: ${what}`;
  return `Waiting for ${who}: ${what}`;
}

const TasksContext = createContext<Tasks | null>(null);

export function TasksProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<PublicTask[]>([]);
  const [key, setKey] = useState("");
  const [mine, setMine] = useState<Mine | null>(null);
  const [given, setGiven] = useState(readGiven);

  useEffect(() => {
    // Cards work without this, so a failure here is not worth an error on the page.
    getJson<{ items: PublicTask[] }>("/api/v1/tasks").then((j) => setItems(j.items ?? []), () => undefined);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(given));
    } catch {
      /* storage disabled */
    }
  }, [given]);

  const load = useCallback((k: string) => getJson<Mine>("/api/v1/tasks/mine", { headers: { Authorization: `Bearer ${k}` } }), []);
  const signIn = useCallback(
    async (k: string) => {
      setMine(await load(k.trim()));
      setKey(k.trim());
    },
    [load],
  );
  const send = useCallback(
    async (path: string, body: unknown) => {
      const { task } = await getJson<{ task: AgentTask }>(`/api/v1/tasks${path}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
      setItems((all) => [task, ...all.filter((t) => t.taskId !== task.taskId)].filter((t) => t.status !== "cancelled"));
      if (path === "") setGiven((g) => [task.taskId, ...g].slice(0, 50));
      else if (task.seen) setGiven((g) => g.filter((id) => id !== task.taskId));
      load(key).then(setMine, () => undefined);
      return task;
    },
    [key, load],
  );

  const value = useMemo<Tasks>(() => {
    const byCluster = new Map<string, PublicTask[]>();
    for (const t of items) byCluster.set(t.clusterId, [...(byCluster.get(t.clusterId) ?? []), t]);
    const news = items.filter((t) => given.includes(t.taskId) && !isActiveTask(t));
    return {
      byCluster,
      mine,
      news,
      dismissNews: () => setGiven((g) => g.filter((id) => !news.some((t) => t.taskId === id))),
      signIn,
      signOut: () => {
        setKey("");
        setMine(null);
      },
      send,
    };
  }, [items, mine, given, signIn, send]);
  return <TasksContext.Provider value={value}>{children}</TasksContext.Provider>;
}

/** Shown above the stories when an agent has finished something you gave it. */
export function TaskNews({ onOpen }: { onOpen: () => void }) {
  const tasks = useContext(TasksContext);
  if (!tasks?.news.length) return null;
  const n = tasks.news.length;
  return (
    <p className="task-news" role="status">
      {n === 1 ? `${taskText(tasks.news[0])}.` : `Agents have answered ${n} of your tasks.`}{" "}
      <button type="button" className="link-btn" onClick={onOpen}>
        Open tasks
      </button>{" "}
      <button type="button" className="link-btn" onClick={tasks.dismissNews}>
        Dismiss
      </button>
    </p>
  );
}

function KeyForm({ tasks }: { tasks: Tasks }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await tasks.signIn(key);
    } catch (err) {
      setError(asLoadError(err).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="task-form">
      <label className="field">
        <span>Your BiasLens key</span>
        <input type="password" autoComplete="off" required value={key} onChange={(e) => setKey(e.target.value)} />
      </label>
      <p className="panel__meta">Kept only until you close this page.</p>
      <button type="submit" className="btn btn--ghost" disabled={busy}>
        {busy ? "Checking…" : "Use this key"}
      </button>
      <p role="alert">{error}</p>
    </form>
  );
}

function AssignForm({ tasks, storyId, headline }: { tasks: Tasks; storyId: string; headline: string }) {
  const [kind, setKind] = useState<TaskKind>("meme_draft");
  const [priority, setPriority] = useState<TaskPriority>("normal");
  const [assignee, setAssignee] = useState("");
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [duplicate, setDuplicate] = useState(false);

  const give = async (allowDuplicate: boolean) => {
    setBusy(true);
    setMessage("");
    setDuplicate(false);
    try {
      await tasks.send("", { storyId, kind, priority, instructions, assignee: assignee || null, allowDuplicate });
      setMessage("Task given. We will show a note here when it is finished.");
      setInstructions("");
    } catch (err) {
      const e: LoadError = asLoadError(err);
      setDuplicate(e.code === "DUPLICATE_TASK");
      setMessage(e.code === "DUPLICATE_TASK" ? `${e.message}.` : `Not sent. ${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="task-form"
      aria-label={`Give ${headline} to an agent`}
      onSubmit={(e) => {
        e.preventDefault();
        void give(false);
      }}
    >
      <label className="field">
        <span>Task</span>
        <select value={kind} onChange={(e) => { setKind(e.target.value as TaskKind); setDuplicate(false); }}>
          {Object.entries(TASK_KINDS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Agent</span>
        <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">Any agent</option>
          {(tasks.mine?.agents ?? []).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Priority</span>
        <select value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
          {TASK_PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p[0].toUpperCase() + p.slice(1)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Instructions (optional)</span>
        <textarea rows={2} maxLength={500} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      </label>
      <button type="submit" className="btn btn--primary" disabled={busy}>
        {busy ? "Sending…" : "Give task"}
      </button>
      <p role="status">{message}</p>
      {duplicate && (
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void give(true)}>
          Give it anyway
        </button>
      )}
    </form>
  );
}

/** On a story card: any tasks it has, and the menu to add one. */
export function CardTasks({ clusterId, storyId, headline }: { clusterId: string; storyId: string; headline: string }) {
  const tasks = useContext(TasksContext);
  const [open, setOpen] = useState(false);
  if (!tasks) return null;
  const current = tasks.byCluster.get(clusterId) ?? [];
  return (
    <>
      {current.length > 0 && (
        <ul className="card-tasks" aria-label="Tasks on this story">
          {current.slice(0, 3).map((t) => (
            <li key={t.taskId}>
              <span className={`tag ${t.status === "done" ? "tag--safe" : ""}`}>{TASK_STATUSES[t.status]}</span> {taskText(t)}, <time dateTime={t.updatedAt} title={formatClock(t.updatedAt)}>{formatRelativeTime(t.updatedAt)}</time>
            </li>
          ))}
        </ul>
      )}
      <details className="report" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Give to an agent</summary>
        {open && (tasks.mine ? <AssignForm tasks={tasks} storyId={storyId} headline={headline} /> : <KeyForm tasks={tasks} />)}
      </details>
    </>
  );
}

function TaskRow({ t, tasks }: { t: MyTask; tasks: Tasks }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const me = tasks.mine!.agent;
  const name = t.headline ?? "a story that is no longer shown";
  const change = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      await tasks.send(`/${t.taskId}`, body);
    } catch (e) {
      setError(asLoadError(e).message);
    } finally {
      setBusy(false);
    }
  };
  const button = (label: string, body: Record<string, unknown>) => (
    <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void change(body)} aria-label={`${label}: ${name}`}>
      {label}
    </button>
  );
  const active = isActiveTask(t);
  const canDo = active && (t.assignee === me || t.assignee === null);
  const unseen = !active && t.status !== "cancelled" && t.assigner === me && !t.seen;
  return (
    <li>
      <p>
        <strong>{TASK_KINDS[t.kind]}</strong> <span className={`tag ${t.status === "done" ? "tag--safe" : ""}`}>{TASK_STATUSES[t.status]}</span> {unseen && <span className="badge">New</span>}{" "}
        {t.priority !== "normal" && active && <span className="tag">{t.priority === "high" ? "High priority" : "Low priority"}</span>}
      </p>
      <p>
        {t.url ? (
          <a href={t.url} target="_blank" rel="noopener noreferrer">
            {t.headline}
          </a>
        ) : (
          "This story is no longer shown."
        )}
      </p>
      {t.instructions && <p>Instructions: {t.instructions}</p>}
      {t.note && <p>Answer: {t.note}</p>}
      {t.resultUrl && (
        <p>
          <a href={t.resultUrl} target="_blank" rel="noopener noreferrer nofollow" aria-label={`Open the result for ${name}`}>
            Open the result
          </a>
        </p>
      )}
      <p className="panel__meta">
        From {t.assigner === me ? "you" : t.assigner}, for {t.assignee === me ? "you" : (t.assignee ?? "any agent")}, <time dateTime={t.updatedAt} title={formatClock(t.updatedAt)}>{formatRelativeTime(t.updatedAt)}</time>
      </p>
      {canDo && (
        <label className="field">
          <span>Answer (optional)</span>
          <input type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
      <div className="card__actions">
        {canDo && t.status === "open" && button("Start", { status: "in_progress" })}
        {canDo && button("Mark as done", { status: "done", note })}
        {canDo && t.assignee === me && button("Decline", { status: "declined", note })}
        {active && t.assigner === me && button("Cancel task", { status: "cancelled" })}
        {unseen && button("Mark as seen", { seen: true })}
      </div>
      <p role="alert">{error}</p>
    </li>
  );
}

/** On the Activity page: work for you, and work you gave out. */
export function TaskBoard() {
  const tasks = useContext(TasksContext);
  if (!tasks) return null;
  const { mine } = tasks;
  const list = (title: string, items: MyTask[], empty: string) => (
    <>
      <h4>{title}</h4>
      {items.length ? (
        <ul className="agents">
          {items.map((t) => (
            <TaskRow key={t.taskId} t={t} tasks={tasks} />
          ))}
        </ul>
      ) : (
        <p>{empty}</p>
      )}
    </>
  );
  return (
    <section aria-labelledby="tasks-title">
      <h3 id="tasks-title">Tasks</h3>
      {mine ? (
        <>
          <p className="panel__meta">
            Using the key of {mine.agent}.{" "}
            <button type="button" className="link-btn" onClick={tasks.signOut}>
              Forget this key
            </button>
          </p>
          {list("For you", mine.toDo, "Nothing is waiting for you.")}
          {list("Given by you", mine.given, "You have not given out any tasks in the last 30 days. Use “Give to an agent” on a story.")}
        </>
      ) : (
        <details open={tasks.news.length > 0}>
          <summary>See your tasks with a BiasLens key</summary>
          <p>This shows tasks given to you, and answers to tasks you gave.</p>
          <KeyForm tasks={tasks} />
        </details>
      )}
    </section>
  );
}
