import { and, asc, count, eq, getTableColumns, gt, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { resourceIdSchema, taskDetailSchema } from "@agent-trace/contracts";
import type {
  Actor,
  ClaimTask,
  CreateTask,
  EventEnvelope,
  PageQuery,
  ParsedTaskCommand,
  RenewTaskLeases,
  TaskPageQuery,
  TaskPublication,
  TaskState,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import {
  actors,
  cardDependencies,
  cardTasks,
  checkpoints,
  kanbanItems,
  taskLeases,
  workspaces,
} from "../infra/schema.js";
import { requireWorkspaceCard } from "./card-scope.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { createOnce } from "./idempotency.js";
import type { Kanban } from "./kanban.js";
import { resolveReferences } from "./knowledge-references.js";
import { issueLease, leaseDeadline } from "./leases.js";
import { cursorPage } from "./pages.js";
import { assertSessionOwner } from "./sessions.js";
import { endTaskLease, expireTaskLeases, requireTaskLease, validTaskLease } from "./task-leases.js";
import { requireWorkspaceAccess, workspaceScope } from "./workspace-access.js";
import { getWorkspace } from "./workspaces.js";

type Store = AgentTraceDb | DbTransaction;
type TaskAddress = { workspaceId: string; cardId: string };
type TaskRow = typeof cardTasks.$inferSelect;

const card = alias(kanbanItems, "task_card");
const list = alias(kanbanItems, "task_list");
const board = alias(kanbanItems, "task_board");
const blockerCard = alias(kanbanItems, "task_blocking_card");
const blockerTask = alias(cardTasks, "task_blocking_task");
const activeCard = and(
  isNull(workspaces.archivedAt),
  isNull(board.archivedAt),
  isNull(list.archivedAt),
  isNull(card.archivedAt),
);

const state = sql<TaskState>`CASE
  WHEN ${cardTasks.state} IN ('claimed', 'in_progress') AND ${taskLeases.id} IS NULL THEN 'available'
  ELSE ${cardTasks.state} END`;
const priorityOrder = sql<number>`CASE ${cardTasks.priority}
  WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`;
function blockingCount(db: Store) {
  return sql<number>`(${db
    .select({ total: count() })
    .from(cardDependencies)
    .innerJoin(blockerCard, eq(blockerCard.id, cardDependencies.cardId))
    .leftJoin(blockerTask, eq(blockerTask.cardId, blockerCard.id))
    .where(
      and(
        eq(cardDependencies.targetId, card.id),
        eq(blockerCard.workspaceId, card.workspaceId),
        eq(cardDependencies.relationship, "blocks"),
        isNull(cardDependencies.archivedAt),
        sql`CASE WHEN ${blockerTask.cardId} IS NULL THEN ${blockerCard.completed} = 0
        ELSE ${blockerTask.state} <> 'completed' END`,
      ),
    )})`;
}

function taskRows(db: Store, at: string) {
  return db
    .select({
      ...getTableColumns(cardTasks),
      state,
      title: card.title,
      boardId: board.id,
      listId: list.id,
      blockedBy: blockingCount(db),
      priorityOrder,
      lease: {
        id: taskLeases.id,
        actorId: taskLeases.actorId,
        sessionId: taskLeases.sessionId,
        acquiredAt: taskLeases.acquiredAt,
        expiresAt: taskLeases.expiresAt,
      },
    })
    .from(cardTasks)
    .innerJoin(workspaces, eq(workspaces.id, cardTasks.workspaceId))
    .innerJoin(card, eq(card.id, cardTasks.cardId))
    .innerJoin(list, eq(list.id, card.parentId))
    .innerJoin(board, eq(board.id, list.parentId))
    .leftJoin(taskLeases, and(eq(taskLeases.cardId, cardTasks.cardId), validTaskLease(at)));
}

type TaskView = ReturnType<ReturnType<typeof taskRows>["all"]>[number];

function lookupTask(db: Store, { workspaceId, cardId }: TaskAddress, at: string) {
  return taskRows(db, at)
    .where(and(eq(cardTasks.workspaceId, workspaceId), eq(cardTasks.cardId, cardId)))
    .get();
}

function requireTask(db: Store, address: TaskAddress, at: string) {
  const task = lookupTask(db, address, at);
  if (!task) throw new DomainError(404, "TASK_NOT_FOUND", "Task not found on this card.");
  return task;
}

function requireTaskCard(db: Store, { workspaceId, cardId }: TaskAddress) {
  return requireWorkspaceCard(db, workspaceId, cardId, true);
}

function requireWorkspaceEditor(tx: DbTransaction, actor: Actor, workspaceId: string) {
  requireWorkspaceAccess(tx, actor, workspaceId, true);
  getWorkspace(tx, workspaceId, true);
}

function taskEvent(
  tx: DbTransaction,
  actor: Actor,
  address: TaskAddress,
  at: string,
  action: string,
  payload: EventEnvelope["payload"],
  sessionId?: string,
) {
  appendEvent(tx, {
    type: `task.${action}`,
    workspaceId: address.workspaceId,
    entityId: address.cardId,
    actorId: actor.id,
    ...(sessionId ? { sessionId } : {}),
    occurredAt: at,
    payload,
  });
}

function requireDependencies(task: TaskView) {
  if (task.blockedBy > 0) throw new DomainError(409, "TASK_DEPENDENCIES_BLOCKED", "Complete the blocking cards first.");
}

function requireUnclaimed(task: TaskView) {
  if (task.lease) throw new DomainError(409, "TASK_ALREADY_CLAIMED", "This task has an active lease.");
}

function validateCheckpoint(tx: DbTransaction, workspaceId: string, checkpointId?: string) {
  if (!checkpointId) return;
  const row = tx
    .select({ id: checkpoints.id })
    .from(checkpoints)
    .where(and(eq(checkpoints.id, checkpointId), eq(checkpoints.workspaceId, workspaceId)))
    .get();
  if (!row) throw new DomainError(404, "CHECKPOINT_NOT_FOUND", "Checkpoint not found in this workspace.");
}

type Changes = Partial<
  Pick<TaskRow, "assignedActorId" | "state" | "blocker" | "checkpointId" | "progress" | "result" | "evidenceIds">
>;

export class Tasks {
  constructor(
    private readonly db: AgentTraceDb,
    private readonly kanban: Kanban,
    private readonly policy: { leaseMs: number; concurrency: number },
  ) {}

  list(actor: Actor, query: TaskPageQuery, workspaceId?: string) {
    const at = new Date().toISOString();
    const { cursor, limit = 50 } = query;
    const [rank, key] = cursor?.split(".") ?? [];
    return this.db.transaction((tx) => {
      if (workspaceId) {
        requireWorkspaceAccess(tx, actor, workspaceId);
        getWorkspace(tx, workspaceId);
      }
      const rows = taskRows(tx, at)
        .where(
          and(
            activeCard,
            eq(cardTasks.published, true),
            workspaceId ? eq(cardTasks.workspaceId, workspaceId) : undefined,
            workspaceScope(actor),
            query.state ? eq(state, query.state) : undefined,
            query.priority ? eq(cardTasks.priority, query.priority) : undefined,
            query.available
              ? and(
                  eq(state, "available"),
                  isNull(taskLeases.id),
                  eq(blockingCount(tx), 0),
                  or(isNull(cardTasks.assignedActorId), eq(cardTasks.assignedActorId, actor.id)),
                )
              : undefined,
            rank !== undefined && key !== undefined
              ? or(gt(priorityOrder, Number(rank)), and(eq(priorityOrder, Number(rank)), gt(cardTasks.cardId, key)))
              : undefined,
          ),
        )
        .orderBy(asc(priorityOrder), asc(cardTasks.cardId))
        .limit(limit + 1)
        .all();
      const last = rows[limit - 1];
      return {
        items: rows.slice(0, limit),
        nextCursor: rows.length > limit && last ? `${last.priorityOrder}.${last.cardId}` : null,
      };
    });
  }

  get(actor: Actor, address: TaskAddress) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, address.workspaceId);
      return requireTask(tx, address, new Date().toISOString());
    });
  }

  publish(actor: Actor, address: TaskAddress, input: TaskPublication) {
    return this.db.transaction(
      (tx) => {
        const at = new Date().toISOString();
        requireWorkspaceEditor(tx, actor, address.workspaceId);
        requireTaskCard(tx, address);
        const previous = lookupTask(tx, address, at);
        checkRevision(previous ?? { revision: 0 }, input.revision);
        if (!previous && !input.published) throw new DomainError(404, "TASK_NOT_FOUND", "Task not found on this card.");
        if (previous && !input.published) requireUnclaimed(previous);
        const priority = input.priority ?? previous?.priority ?? "normal";
        const requirements = input.requirements ?? previous?.requirements ?? [];
        if (
          previous &&
          previous.published === input.published &&
          previous.priority === priority &&
          JSON.stringify(previous.requirements) === JSON.stringify(requirements)
        )
          return previous;
        const values = {
          published: input.published,
          priority,
          requirements,
          revision: input.revision + 1,
          updatedAt: at,
        };
        tx.insert(cardTasks)
          .values({ ...address, ...values, evidenceIds: [] })
          .onConflictDoUpdate({ target: cardTasks.cardId, set: values })
          .run();
        taskEvent(
          tx,
          actor,
          address,
          at,
          previous?.published === input.published ? "configured" : input.published ? "published" : "unpublished",
          { revision: values.revision, published: input.published, priority },
        );
        return requireTask(tx, address, at);
      },
      { behavior: "immediate" },
    );
  }

  create(actor: Actor, workspaceId: string, input: CreateTask, key?: string, sessionId?: string) {
    return this.db.transaction(
      (tx) => {
        requireWorkspaceEditor(tx, actor, workspaceId);
        assertSessionOwner(tx, workspaceId, actor.id, sessionId, true);
        if (input.parentCardId) requireTaskCard(tx, { workspaceId, cardId: input.parentCardId });
        return createOnce(
          tx,
          { actorId: actor.id, scope: `tasks:${workspaceId}`, key, input: { ...input, sessionId } },
          taskDetailSchema.parse,
          () => {
            const card = this.kanban.create(
              actor.id,
              { kind: "card", workspaceId, boardId: input.boardId, listId: input.listId },
              input.title,
              undefined,
              sessionId,
            );
            const address = { workspaceId, cardId: card.id };
            const at = new Date().toISOString();
            tx.insert(cardTasks)
              .values({
                ...address,
                priority: input.priority,
                parentCardId: input.parentCardId,
                requirements: input.requirements ?? [],
                evidenceIds: [],
                updatedAt: at,
              })
              .run();
            taskEvent(tx, actor, address, at, "published", { revision: 1, published: true }, sessionId);
            return taskDetailSchema.parse(requireTask(tx, address, at));
          },
        );
      },
      { behavior: "immediate" },
    );
  }

  claim(actor: Actor, address: TaskAddress, input: ClaimTask, key?: string) {
    return this.db.transaction(
      (tx) => {
        const now = new Date();
        const at = now.toISOString();
        requireWorkspaceEditor(tx, actor, address.workspaceId);
        requireTaskCard(tx, address);
        assertSessionOwner(tx, address.workspaceId, actor.id, input.sessionId, true);
        const leaseId = createOnce(
          tx,
          { actorId: actor.id, scope: `tasks.claim:${address.cardId}`, key, input },
          resourceIdSchema.parse,
          () => {
            const task = requireTask(tx, address, at);
            checkRevision(task, input.revision);
            requireUnclaimed(task);
            if (
              !task.published ||
              task.state !== "available" ||
              (task.assignedActorId && task.assignedActorId !== actor.id)
            ) {
              throw new DomainError(409, "TASK_UNAVAILABLE", "This task is not available to you.");
            }
            requireDependencies(task);
            const live = tx
              .select({ total: count() })
              .from(taskLeases)
              .where(and(eq(taskLeases.actorId, actor.id), validTaskLease(at)))
              .get()!.total;
            if (live >= this.policy.concurrency) {
              throw new DomainError(409, "TASK_CONCURRENCY_LIMIT", "Release a task before assuming another.");
            }
            expireTaskLeases(tx, at, address.cardId);
            const lease = issueLease(actor.id, now, this.policy.leaseMs);
            tx.insert(taskLeases)
              .values({ ...lease, ...address, sessionId: input.sessionId })
              .run();
            this.#update(tx, task, { state: "claimed", assignedActorId: null }, at);
            taskEvent(
              tx,
              actor,
              address,
              at,
              "claimed",
              { leaseId: lease.id, revision: task.revision + 1 },
              input.sessionId,
            );
            return lease.id;
          },
        );
        requireTaskLease(
          tx,
          address.workspaceId,
          address.cardId,
          actor.id,
          { leaseId, sessionId: input.sessionId },
          at,
        );
        return requireTask(tx, address, at);
      },
      { behavior: "immediate" },
    );
  }

  renew(actor: Actor, workspaceId: string, input: RenewTaskLeases) {
    return this.db.transaction(
      (tx) => {
        const now = new Date();
        const at = now.toISOString();
        requireWorkspaceEditor(tx, actor, workspaceId);
        const items = input.items.map((item) => {
          requireTaskCard(tx, { workspaceId, cardId: item.cardId });
          const lease = requireTaskLease(tx, workspaceId, item.cardId, actor.id, item, at);
          const expiresAt = leaseDeadline(now, this.policy.leaseMs, lease.expiresAt);
          if (expiresAt !== lease.expiresAt) {
            tx.update(taskLeases).set({ expiresAt }).where(eq(taskLeases.id, lease.id)).run();
          }
          return { ...lease, expiresAt };
        });
        return { serverTime: at, items };
      },
      { behavior: "immediate" },
    );
  }

  command(actor: Actor, address: TaskAddress, input: ParsedTaskCommand) {
    return this.db.transaction(
      (tx) => {
        const at = new Date().toISOString();
        requireWorkspaceEditor(tx, actor, address.workspaceId);
        requireTaskCard(tx, address);
        const task = requireTask(tx, address, at);
        checkRevision(task, input.revision);
        const detail: EventEnvelope["payload"] = { revision: input.revision + 1 };
        let changes: Changes;
        if (input.action === "assign") {
          requireUnclaimed(task);
          if (task.state !== "available")
            throw new DomainError(409, "TASK_TRANSITION_INVALID", "Reopen the task before assigning it.");
          if (input.actorId) {
            const assignee = tx
              .select()
              .from(actors)
              .where(and(eq(actors.id, input.actorId), isNull(actors.deactivatedAt)))
              .get();
            if (!assignee || assignee.type === "system")
              throw new DomainError(404, "PARTICIPANT_NOT_FOUND", "Participant not found.");
            requireWorkspaceAccess(tx, assignee, address.workspaceId, true);
          }
          if (input.actorId === task.assignedActorId) return task;
          changes = { assignedActorId: input.actorId };
        } else if (input.action === "reopen") {
          requireUnclaimed(task);
          if (task.state === "available") return task;
          changes = { state: "available", blocker: null };
        } else {
          const lease = requireTaskLease(tx, address.workspaceId, address.cardId, actor.id, input, at);
          const invalid = () =>
            new DomainError(409, "TASK_TRANSITION_INVALID", "This action is unavailable in the current state.");
          switch (input.action) {
            case "start":
              if (task.state !== "claimed") throw invalid();
              requireDependencies(task);
              changes = { state: "in_progress" };
              break;
            case "block":
            case "wait":
              changes = { state: input.action === "block" ? "blocked" : "waiting", blocker: input.reason };
              break;
            case "resume":
              if (task.state !== "blocked" && task.state !== "waiting") throw invalid();
              requireDependencies(task);
              changes = { state: "in_progress", blocker: null };
              break;
            case "release":
              endTaskLease(tx, lease, at, "released", actor.id);
              changes = { state: task.state === "blocked" || task.state === "waiting" ? task.state : "available" };
              break;
            case "progress":
              validateCheckpoint(tx, address.workspaceId, input.checkpointId);
              changes = { progress: input.progress, checkpointId: input.checkpointId ?? task.checkpointId };
              break;
            case "complete":
              requireDependencies(task);
              validateCheckpoint(tx, address.workspaceId, input.checkpointId);
              resolveReferences(
                tx,
                address.workspaceId,
                input.evidenceIds.map((id) => ({ kind: "artifact", id })),
              );
              changes = {
                state: "completed",
                progress: 100,
                blocker: null,
                result: input.result,
                checkpointId: input.checkpointId ?? task.checkpointId,
                evidenceIds: [...new Set(input.evidenceIds)],
              };
              endTaskLease(tx, lease, at, "completed", actor.id);
              break;
            case "cancel":
              changes = { state: "cancelled", blocker: input.reason };
              endTaskLease(tx, lease, at, "cancelled", actor.id);
              break;
          }
          if ("reason" in input && input.reason) detail.reason = input.reason;
        }
        this.#update(tx, task, changes, at);
        if (changes.state) detail.state = changes.state;
        if ("assignedActorId" in changes) detail.assignedActorId = changes.assignedActorId ?? null;
        if (changes.progress !== undefined) detail.progress = changes.progress;
        if (changes.checkpointId) detail.checkpointId = changes.checkpointId;
        if (changes.result) detail.result = changes.result;
        if (changes.evidenceIds) detail.evidenceIds = changes.evidenceIds;
        taskEvent(tx, actor, address, at, input.action, detail, "sessionId" in input ? input.sessionId : undefined);
        return requireTask(tx, address, at);
      },
      { behavior: "immediate" },
    );
  }

  history(actor: Actor, address: TaskAddress, { cursor, limit = 50 }: PageQuery) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, address.workspaceId);
      requireTask(tx, address, new Date().toISOString());
      const scope = and(eq(taskLeases.workspaceId, address.workspaceId), eq(taskLeases.cardId, address.cardId));
      const position = cursor
        ? tx
            .select({ id: taskLeases.id, acquiredAt: taskLeases.acquiredAt })
            .from(taskLeases)
            .where(and(scope, eq(taskLeases.id, cursor)))
            .get()
        : undefined;
      if (cursor && !position) throw new DomainError(400, "INVALID_CURSOR", "The page cursor is invalid.");
      return cursorPage(
        tx
          .select()
          .from(taskLeases)
          .where(
            and(
              scope,
              position
                ? or(
                    gt(taskLeases.acquiredAt, position.acquiredAt),
                    and(eq(taskLeases.acquiredAt, position.acquiredAt), gt(taskLeases.id, position.id)),
                  )
                : undefined,
            ),
          )
          .orderBy(asc(taskLeases.acquiredAt), asc(taskLeases.id))
          .limit(limit + 1)
          .all(),
        limit,
      );
    });
  }

  #update(tx: DbTransaction, task: TaskView, changes: Changes, at: string) {
    tx.update(cardTasks)
      .set({ ...changes, revision: task.revision + 1, updatedAt: at })
      .where(eq(cardTasks.cardId, task.cardId))
      .run();
  }
}
