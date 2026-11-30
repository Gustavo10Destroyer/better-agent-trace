import {
  apiErrorSchema,
  completeCardSchema,
  createKanbanItemSchema,
  editKanbanItemSchema,
  kanbanItemSchema,
  kanbanPageQuerySchema,
  kanbanPageSchema,
  kanbanSnapshotSchema,
  moveCardSchema,
  reorderKanbanItemSchema,
  resourceIdSchema,
  versionInputSchema,
} from "@agent-trace/contracts";
import type { KanbanScope } from "@agent-trace/contracts";
import { z } from "zod";
import type { Kanban } from "../modules/kanban.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const workspace = z.object({ workspaceId: resourceIdSchema });
const board = workspace.extend({ boardId: resourceIdSchema });
const list = board.extend({ listId: resourceIdSchema });
const paths = [
  { kind: "board", path: "/api/v1/workspaces/:workspaceId/boards", params: workspace },
  { kind: "list", path: "/api/v1/workspaces/:workspaceId/boards/:boardId/lists", params: board },
  { kind: "card", path: "/api/v1/workspaces/:workspaceId/boards/:boardId/lists/:listId/cards", params: list },
] as const;
const cardPath = paths[2];
const newItemHeaders = z.object({ "idempotency-key": resourceIdSchema.optional() });
const itemResponse = { 200: kanbanItemSchema, default: apiErrorSchema };

function toScope(
  kind: KanbanScope["kind"],
  params: { workspaceId: string; boardId?: string; listId?: string },
): KanbanScope {
  const { workspaceId } = params;
  if (kind === "board") return { kind, workspaceId };
  if (kind === "list") return { kind, workspaceId, boardId: params.boardId! };
  return { kind, workspaceId, boardId: params.boardId!, listId: params.listId! };
}

export function registerKanbanRoutes(app: LocalApp, kanban: Kanban, { auth }: LocalAccess) {
  app.get(
    "/api/v1/workspaces/:workspaceId/kanban",
    {
      schema: {
        params: workspace,
        querystring: z.object({ boardId: resourceIdSchema.optional() }),
        response: { 200: kanbanSnapshotSchema, default: apiErrorSchema },
      },
    },
    async (req) => {
      auth(req);
      return kanban.snapshot(req.params.workspaceId, req.query.boardId);
    },
  );

  for (const { kind, path, params } of paths) {
    const itemPath = `${path}/:itemId`;
    const itemParams = params.extend({ itemId: resourceIdSchema });

    app.get(
      path,
      {
        schema: {
          params,
          querystring: kanbanPageQuerySchema,
          response: { 200: kanbanPageSchema, default: apiErrorSchema },
        },
      },
      async (req) => {
        auth(req);
        return kanban.list(toScope(kind, req.params), req.query);
      },
    );

    app.post(
      path,
      {
        schema: {
          params,
          headers: newItemHeaders,
          body: createKanbanItemSchema,
          response: { 201: kanbanItemSchema, default: apiErrorSchema },
        },
      },
      async (req, reply) => {
        const item = kanban.create(
          auth(req).id,
          toScope(kind, req.params),
          req.body.title,
          req.headers["idempotency-key"],
        );
        return reply.code(201).send(item);
      },
    );

    app.get(
      itemPath,
      {
        schema: { params: itemParams, response: itemResponse },
      },
      async (req) => {
        auth(req);
        return kanban.get(toScope(kind, req.params), req.params.itemId);
      },
    );

    app.patch(
      itemPath,
      {
        schema: { params: itemParams, body: editKanbanItemSchema, response: itemResponse },
      },
      async (req) =>
        kanban.edit(auth(req).id, toScope(kind, req.params), req.params.itemId, req.body.revision, req.body.title),
    );

    for (const action of ["archive", "restore"] as const) {
      app.post(
        `${itemPath}/${action}`,
        {
          schema: { params: itemParams, body: versionInputSchema, response: itemResponse },
        },
        async (req) =>
          kanban.archive(
            auth(req).id,
            toScope(kind, req.params),
            req.params.itemId,
            req.body.revision,
            action === "archive",
          ),
      );
    }

    app.post(
      `${itemPath}/${kind === "card" ? "move" : "reorder"}`,
      {
        schema: {
          params: itemParams,
          body: kind === "card" ? moveCardSchema : reorderKanbanItemSchema,
          response: itemResponse,
        },
      },
      async (req) =>
        kanban.move(
          auth(req).id,
          toScope(kind, req.params),
          req.params.itemId,
          req.body.revision,
          req.body.beforeId,
          "destinationListId" in req.body && typeof req.body.destinationListId === "string"
            ? req.body.destinationListId
            : undefined,
        ),
    );
  }

  app.post(
    `${cardPath.path}/:itemId/complete`,
    {
      schema: {
        params: cardPath.params.extend({ itemId: resourceIdSchema }),
        body: completeCardSchema,
        response: itemResponse,
      },
    },
    async (req) =>
      kanban.complete(
        auth(req).id,
        { kind: "card", ...req.params },
        req.params.itemId,
        req.body.revision,
        req.body.completed,
      ),
  );
}
