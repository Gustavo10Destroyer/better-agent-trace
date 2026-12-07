import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, getTableColumns, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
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
import { appendEvent, appendPrivateEvent } from "./events.js";
import { createOnce } from "./idempotency.js";
import type { Kanban } from "./kanban.js";
import { resolveReferences } from "./knowledge-references.js";
import { issueLease, leaseDeadline, leaseUnavailable } from "./leases.js";
import { cursorPage } from "./pages.js";
import { assertSessionOwner } from "./sessions.js";
import { endTaskLease, expireTaskLeases, requireTaskLease, validTaskLease } from "./task-leases.js";
import { requireWorkspaceAccess, workspaceRole, workspaceScope } from "./workspace-access.js";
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

function taskGroup(db: Store) {
  return sql<string>`CASE
    WHEN ${state} = 'blocked' OR (${state} = 'available' AND ${blockingCount(db)} > 0) THEN 'blocked'
    WHEN ${state} = 'available' THEN 'available'
    WHEN ${state} IN ('claimed', 'in_progress', 'waiting', 'ready_for_review') THEN 'running'
    ELSE 'closed' END`;
}

function taskRows(db: Store, at: string) {
  return db
    .select({
      ...getTableColumns(cardTasks),
      state,
      title: card.title,
      boardId: board.id,
      boardTitle: board.title,
      workspaceName: workspaces.name,
      listId: list.id,
      blockedBy: blockingCount(db),
      group: taskGroup(db).as("operational_group"),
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

export function taskCounts(tx: DbTransaction, workspaceId: string, at: string) {
  const query = taskRows(tx, at)
    .where(and(activeCard, eq(cardTasks.published, true), eq(cardTasks.workspaceId, workspaceId)))
    .as("overview_tasks");
  const summary = { available: 0, running: 0, blocked: 0 };
  for (const { group, total } of tx
    .select({ group: query.group, total: count() })
    .from(query)
    .groupBy(({ group }) => group)
    .all()) {
    if (group === "available" || group === "running" || group === "blocked") summary[group] = total;
  }
  return summary;
}

type TaskView = ReturnType<ReturnType<typeof taskRows>["all"]>[number];

export function currentTask(tx: DbTransaction, workspaceId: string, actorId: string, at: string, sessionId?: string) {
  return taskRows(tx, at)
    .where(
      and(
        activeCard,
        eq(cardTasks.workspaceId, workspaceId),
        isNotNull(taskLeases.id),
        eq(taskLeases.actorId, actorId),
        sessionId ? eq(taskLeases.sessionId, sessionId) : undefined,
      ),
    )
    .orderBy(desc(cardTasks.updatedAt), asc(cardTasks.cardId))
    .get();
}

function lookupTask(db: Store, { workspaceId, cardId }: TaskAddress, at: string) {
  const row = taskRows(db, at)
    .where(and(eq(cardTasks.workspaceId, workspaceId), eq(cardTasks.cardId, cardId)))
    .get();
  if (!row?.delegation || row.lease?.id === row.delegation.leaseId) return row;
  return { ...row, delegation: null };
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

function participant(tx: DbTransaction, actorId: string) {
  const actor = tx
    .select()
    .from(actors)
    .where(and(eq(actors.id, actorId), isNull(actors.deactivatedAt)))
    .get();
  return actor && actor.type !== "system" ? actor : undefined;
}

function requireTaskParticipant(tx: DbTransaction, workspaceId: string, actorId: string) {
  const actor = participant(tx, actorId);
  if (!actor) throw new DomainError(404, "PARTICIPANT_NOT_FOUND", "Participant not found.");
  requireWorkspaceAccess(tx, actor, workspaceId, true);
}

function assertTaskCapacity(tx: DbTransaction, actorId: string, at: string, limit: number) {
  const live = tx
    .select({ total: count() })
    .from(taskLeases)
    .where(and(eq(taskLeases.actorId, actorId), validTaskLease(at)))
    .get()!.total;
  if (live >= limit) throw new DomainError(409, "TASK_CONCURRENCY_LIMIT", "Release a task before assuming another.");
}

function taskEvidence(
  tx: DbTransaction,
  task: TaskView,
  input: { evidenceIds: string[]; checkpointId?: string | undefined },
) {
  validateCheckpoint(tx, task.workspaceId, input.checkpointId);
  resolveReferences(
    tx,
    task.workspaceId,
    input.evidenceIds.map((id) => ({ kind: "artifact", id })),
  );
  const evidenceIds = [...new Set([...task.evidenceIds, ...input.evidenceIds])];
  if (evidenceIds.length > 50)
    throw new DomainError(409, "TASK_EVIDENCE_LIMIT", "The task has too many evidence references.");
  return { checkpointId: input.checkpointId ?? task.checkpointId, evidenceIds };
}

function invalidTransition() {
  return new DomainError(409, "TASK_TRANSITION_INVALID", "This action is unavailable in the current state.");
}

type Changes = Partial<
  Pick<
    TaskRow,
    | "assignedActorId"
    | "state"
    | "blocker"
    | "checkpointId"
    | "progress"
    | "result"
    | "evidenceIds"
    | "delegation"
    | "review"
    | "collaborators"
  >
>;
type HolderCommand = Exclude<
  ParsedTaskCommand,
  {
    action: "assign" | "reopen" | "review" | "accept_delegation" | "decline_delegation" | "contribute";
  }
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
            query.group ? eq(taskGroup(tx), query.group) : undefined,
            query.q ? sql`instr(fold_text(${card.title}), fold_text(${query.q})) > 0` : undefined,
            query.actorId
              ? or(eq(cardTasks.assignedActorId, query.actorId), eq(taskLeases.actorId, query.actorId))
              : undefined,
            query.priority ? eq(cardTasks.priority, query.priority) : undefined,
            query.capability
              ? sql`EXISTS (SELECT 1 FROM json_each(${cardTasks.desiredCapabilities})
            WHERE value = ${query.capability})`
              : undefined,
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
        const desiredCapabilities = input.desiredCapabilities ?? previous?.desiredCapabilities ?? [];
        if (
          previous &&
          previous.published === input.published &&
          previous.priority === priority &&
          JSON.stringify(previous.requirements) === JSON.stringify(requirements) &&
          JSON.stringify(previous.desiredCapabilities) === JSON.stringify(desiredCapabilities)
        )
          return previous;
        const values = {
          published: input.published,
          priority,
          requirements,
          desiredCapabilities,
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
                desiredCapabilities: input.desiredCapabilities ?? [],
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
            assertTaskCapacity(tx, actor.id, at, this.policy.concurrency);
            expireTaskLeases(tx, at, address.cardId);
            const lease = issueLease(actor.id, now, this.policy.leaseMs);
            tx.insert(taskLeases)
              .values({ ...lease, ...address, sessionId: input.sessionId })
              .run();
            this.#update(tx, task, { state: "claimed", assignedActorId: null, delegation: null }, at);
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
        const now = new Date();
        const at = now.toISOString();
        requireWorkspaceEditor(tx, actor, address.workspaceId);
        requireTaskCard(tx, address);
        const task = requireTask(tx, address, at);
        checkRevision(task, input.revision);
        const changes = this.#changes(tx, actor, task, input, now);
        if (!changes) return task;
        this.#update(tx, task, changes, at);

        const details: EventEnvelope["payload"] = { ...changes, revision: input.revision + 1 };
        if ("reason" in input && input.reason) details.reason = input.reason;
        if (input.action === "review") details.decision = input.decision;
        if ("delegationId" in input) details.delegationId = input.delegationId;
        const sessionId = "sessionId" in input ? input.sessionId : undefined;
        taskEvent(tx, actor, address, at, input.action, details, sessionId);

        const recipientId =
          changes.delegation?.toActorId ??
          changes.review?.reviewerId ??
          (input.action === "accept_delegation" ? task.delegation?.fromActorId : undefined);
        if (recipientId) {
          appendPrivateEvent(tx, {
            recipientId,
            actorId: actor.id,
            workspaceId: address.workspaceId,
            entityId: address.cardId,
            type: `task.${input.action}`,
            occurredAt: at,
            sessionId: sessionId ?? null,
            payload: { revision: input.revision + 1 },
          });
        }
        return requireTask(tx, address, at);
      },
      { behavior: "immediate" },
    );
  }

  #changes(tx: DbTransaction, actor: Actor, task: TaskView, input: ParsedTaskCommand, now: Date): Changes | undefined {
    const { workspaceId, cardId } = task;
    const at = now.toISOString();
    switch (input.action) {
      case "assign":
        requireUnclaimed(task);
        if (task.state !== "available") throw invalidTransition();
        if (input.actorId) requireTaskParticipant(tx, workspaceId, input.actorId);
        return input.actorId === task.assignedActorId ? undefined : { assignedActorId: input.actorId };
      case "reopen":
        requireUnclaimed(task);
        return task.state === "available" ? undefined : { state: "available", blocker: null, review: null };
      case "review":
        return this.#review(tx, actor, task, input);
      case "decline_delegation":
      case "accept_delegation": {
        const offer = task.delegation;
        if (!offer || offer.id !== input.delegationId) {
          throw new DomainError(409, "TASK_DELEGATION_UNAVAILABLE", "The delegation offer is no longer active.");
        }
        if (offer.toActorId !== actor.id) {
          throw new DomainError(
            403,
            "TASK_DELEGATION_RECIPIENT_REQUIRED",
            "Only the recipient may answer the delegation.",
          );
        }
        if (input.action === "decline_delegation") return { delegation: null };
        assertSessionOwner(tx, workspaceId, actor.id, input.sessionId, true);
        assertTaskCapacity(tx, actor.id, at, this.policy.concurrency);
        const previous = requireTaskLease(
          tx,
          workspaceId,
          cardId,
          offer.fromActorId,
          {
            leaseId: offer.leaseId,
            sessionId: task.lease!.sessionId,
          },
          at,
        );
        endTaskLease(tx, previous, at, "transferred", actor.id);
        tx.insert(taskLeases)
          .values({
            ...issueLease(actor.id, now, this.policy.leaseMs),
            workspaceId,
            cardId,
            sessionId: input.sessionId,
          })
          .run();
        return { delegation: null };
      }
      case "contribute":
        if (!task.collaborators.some((entry) => entry.actorId === actor.id && entry.role === "contributor")) {
          throw new DomainError(403, "TASK_CONTRIBUTOR_REQUIRED", "Only assigned contributors can submit progress.");
        }
        assertSessionOwner(tx, workspaceId, actor.id, input.sessionId, true);
        if (!task.lease || task.lease.id !== input.leaseId) throw leaseUnavailable();
        return { ...taskEvidence(tx, task, input), progress: input.progress };
      default:
        return this.#holderChanges(tx, actor, task, input, at);
    }
  }

  #holderChanges(
    tx: DbTransaction,
    actor: Actor,
    task: TaskView,
    input: HolderCommand,
    at: string,
  ): Changes | undefined {
    const { workspaceId, cardId } = task;
    const lease = requireTaskLease(tx, workspaceId, cardId, actor.id, input, at);
    switch (input.action) {
      case "start":
        if (task.state !== "claimed") throw invalidTransition();
        requireDependencies(task);
        return { state: "in_progress" };
      case "block":
      case "wait":
        return { state: input.action === "block" ? "blocked" : "waiting", blocker: input.reason };
      case "resume":
        if (task.state !== "blocked" && task.state !== "waiting") throw invalidTransition();
        requireDependencies(task);
        return { state: "in_progress", blocker: null };
      case "release":
        endTaskLease(tx, lease, at, "released", actor.id);
        return {
          state: task.state === "blocked" || task.state === "waiting" ? task.state : "available",
          delegation: null,
        };
      case "progress":
        validateCheckpoint(tx, workspaceId, input.checkpointId);
        return { progress: input.progress, checkpointId: input.checkpointId ?? task.checkpointId };
      case "complete":
      case "request_review": {
        requireDependencies(task);
        const evidence = taskEvidence(tx, task, input);
        let review: TaskRow["review"] = null;
        if (input.action === "request_review") {
          if (input.reviewerId) {
            requireTaskParticipant(tx, workspaceId, input.reviewerId);
            if (input.reviewerId === actor.id)
              throw new DomainError(400, "TASK_SELF_REVIEW", "Choose a different reviewer.");
          }
          review = { reviewerId: input.reviewerId ?? null, requestedBy: actor.id, requestedAt: at };
        }
        endTaskLease(tx, lease, at, review ? "review_requested" : "completed", actor.id);
        return {
          ...evidence,
          state: review ? "ready_for_review" : "completed",
          progress: 100,
          blocker: null,
          result: input.result,
          review,
          delegation: null,
        };
      }
      case "cancel":
        endTaskLease(tx, lease, at, "cancelled", actor.id);
        return { state: "cancelled", blocker: input.reason, delegation: null };
      case "delegate":
        requireTaskParticipant(tx, workspaceId, input.actorId);
        if (input.actorId === actor.id)
          throw new DomainError(400, "TASK_SELF_DELEGATION", "Choose another participant.");
        if (task.delegation?.toActorId === input.actorId) return;
        return {
          delegation: {
            id: randomUUID(),
            fromActorId: actor.id,
            toActorId: input.actorId,
            leaseId: lease.id,
            offeredAt: at,
          },
        };
      case "set_collaborator": {
        const existing = task.collaborators.find(({ actorId }) => actorId === input.actorId);
        if (input.role) {
          requireTaskParticipant(tx, workspaceId, input.actorId);
          if (input.actorId === actor.id)
            throw new DomainError(400, "TASK_SELF_COLLABORATION", "Choose another participant.");
        }
        if ((existing?.role ?? null) === input.role) return;
        const collaborators = task.collaborators.filter(({ actorId }) => actorId !== input.actorId);
        if (input.role) {
          if (collaborators.length >= 50)
            throw new DomainError(409, "TASK_COLLABORATOR_LIMIT", "The task has too many collaborators.");
          collaborators.push({ actorId: input.actorId, role: input.role });
        }
        return { collaborators };
      }
    }
  }

  #review(
    tx: DbTransaction,
    actor: Actor,
    task: TaskView,
    input: Extract<ParsedTaskCommand, { action: "review" }>,
  ): Changes {
    const { review } = task;
    if (task.state !== "ready_for_review" || !review) throw invalidTransition();
    const reviewers = task.collaborators.filter(({ role }) => role === "reviewer");
    if (
      review.requestedBy === actor.id ||
      (review.reviewerId
        ? review.reviewerId !== actor.id
        : reviewers.length > 0 && !reviewers.some(({ actorId }) => actorId === actor.id))
    ) {
      throw new DomainError(403, "TASK_REVIEWER_REQUIRED", "This decision requires an authorized reviewer.");
    }
    if (input.decision === "approve") {
      requireDependencies(task);
      return { state: "completed", blocker: null, review: null };
    }
    const requester = participant(tx, review.requestedBy);
    return {
      state: "available",
      review: null,
      assignedActorId: requester && workspaceRole(tx, requester, task.workspaceId) === "editor" ? requester.id : null,
    };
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
