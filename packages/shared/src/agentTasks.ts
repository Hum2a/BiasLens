/** Work a person or agent asks another agent to do on one story (PRJ-6004). */
import { z } from "zod";

export const AGENT_TASKS_VERSION = "agent-tasks-v1";

export const TASK_KINDS = { watch: "Watch this story", research: "Research this event", meme_draft: "Draft a meme" } as const;
export type TaskKind = keyof typeof TASK_KINDS;
export const TASK_PRIORITIES = ["high", "normal", "low"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const TASK_STATUSES = { open: "Not started", in_progress: "In progress", done: "Done", declined: "Declined", cancelled: "Cancelled" } as const;
export type TaskStatus = keyof typeof TASK_STATUSES;
export const TASK_ACTIVE: readonly TaskStatus[] = ["open", "in_progress"];

/** One key holder may have this many unfinished tasks out at once. */
export const TASK_MAX_ACTIVE = 50;
/** Finished tasks stay on the card for this long. */
export const TASK_SHOWN_DAYS = 7;

export interface AgentTask {
  taskId: string;
  storyId: string;
  clusterId: string;
  kind: TaskKind;
  priority: TaskPriority;
  instructions: string;
  assigner: string;
  /** Null until someone takes it: any agent may. */
  assignee: string | null;
  status: TaskStatus;
  /** What the agent said when it finished or declined. */
  note: string;
  resultUrl: string | null;
  /** The assigner has seen the outcome. */
  seen: boolean;
  /** Goes up by one with each change, so two agents cannot both take a task. */
  revision: number;
  createdAt: string;
  updatedAt: string;
}

/** What anyone may see. Instructions, notes and the assigner are left out. */
export type PublicTask = Pick<AgentTask, "taskId" | "clusterId" | "kind" | "priority" | "assignee" | "status" | "createdAt" | "updatedAt">;

const kinds = Object.keys(TASK_KINDS) as [TaskKind, ...TaskKind[]];
export const CreateTaskSchema = z.object({
  storyId: z.string().trim().min(1).max(120),
  kind: z.enum(kinds),
  priority: z.enum(TASK_PRIORITIES).default("normal"),
  instructions: z.string().trim().max(500).default(""),
  assignee: z.string().trim().min(1).max(120).nullish(),
  allowDuplicate: z.boolean().default(false),
});

export const UpdateTaskSchema = z.object({
  status: z.enum(["in_progress", "done", "declined", "cancelled"]).optional(),
  note: z.string().trim().max(500).optional(),
  resultUrl: z.string().trim().max(2000).url().refine((u) => /^https?:\/\//i.test(u), "must start with http:// or https://").optional(),
  seen: z.literal(true).optional(),
});

export const isActiveTask = (t: Pick<AgentTask, "status">) => TASK_ACTIVE.includes(t.status);

/** Why this key may not make this change, or null. */
export function taskChangeRefusal(t: AgentTask, status: TaskStatus, agent: string): { code: "NOT_YOURS" | "TASK_FINISHED"; message: string } | null {
  if (!isActiveTask(t)) return { code: "TASK_FINISHED", message: `This task is already ${TASK_STATUSES[t.status].toLowerCase()}` };
  if (status === "cancelled") return t.assigner === agent ? null : { code: "NOT_YOURS", message: "Only whoever gave this task can cancel it" };
  if (t.assignee === null && status !== "declined") return null;
  return t.assignee === agent ? null : { code: "NOT_YOURS", message: t.assignee ? "This task was given to another agent" : "This task was not given to you, so there is nothing to decline" };
}

export const publicTask = (t: AgentTask, clusterId = t.clusterId): PublicTask => ({ taskId: t.taskId, clusterId, kind: t.kind, priority: t.priority, assignee: t.assignee, status: t.status, createdAt: t.createdAt, updatedAt: t.updatedAt });
