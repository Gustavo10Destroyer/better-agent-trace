import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import type { CardLocation } from "@agent-trace/sdk";
import { toolFailure } from "../errors.js";
import type { AgentTraceRuntime, TraceScope } from "../runtime.js";

export interface ToolCallContext {
  runtime: AgentTraceRuntime;
  openCodeSessionId: string;
  signal: AbortSignal;
  progress: (metadata: Record<string, unknown>) => Promise<void>;
}

export interface AnyToolDefinition {
  name: string;
  description: string;
  input: z.ZodType;
  run(input: unknown, context: ToolCallContext): Promise<unknown>;
}

export function defineTool<S extends z.ZodType>(tool: {
  name: string;
  description: string;
  input: S;
  run(input: z.output<S>, context: ToolCallContext): Promise<unknown>;
}): AnyToolDefinition {
  return tool as unknown as AnyToolDefinition;
}

export const workspaceField = z
  .uuidv4()
  .optional()
  .describe("Workspace id. Defaults to the workspace bound to this project.");
export const boardIdField = z.uuidv4().describe("Board id.");
export const listIdField = z.uuidv4().describe("List id.");
export const cardIdField = z.uuidv4().describe("Card id.");
export const revisionField = z.number().int().positive().describe("Current revision returned by the last read.");
export const idempotencyField = z
  .uuidv4()
  .optional()
  .describe("Idempotency key for a repeatable create. Reusing it with the same input returns the original resource.");
export const cursorField = z.string().min(1).optional().describe("Opaque cursor from the previous page.");
export const limitField = z.number().int().min(1).max(100).optional().describe("Page size, at most 100.");
export const statusField = z.enum(["active", "archived"]).optional().describe("Filter archived resources explicitly.");
export const referenceField = z.object({
  kind: z.enum(["card", "trace", "artifact"]),
  id: z.uuidv4(),
});
export const referencesField = z.array(referenceField).max(50).optional();

export const cardListIdField = z
  .uuidv4()
  .optional()
  .describe("List id. Omit it to let the plugin read the card's current list.");

export function page(query: { cursor?: string; limit?: number } = {}) {
  return {
    ...(query.cursor ? { cursor: query.cursor } : {}),
    ...(query.limit ? { limit: query.limit } : {}),
  };
}

export function resourceStatus(status?: "active" | "archived") {
  return status ? { status } : {};
}

export async function locationFor(
  scope: TraceScope,
  boardId: string,
  cardId: string,
  listId?: string,
  signal?: AbortSignal,
): Promise<CardLocation> {
  if (listId) return { workspaceId: scope.workspaceId, boardId, cardId, listId };
  const projection = await scope.sdk.cards.projection(
    { workspaceId: scope.workspaceId, boardId, cardId },
    { view: "compact" },
    { signal },
  );
  return {
    workspaceId: scope.workspaceId,
    boardId,
    cardId,
    listId: projection.card.parentId,
  };
}

export function localPath(base: string, path: string): string {
  return isAbsolute(path) ? path : resolve(base, path);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function requireValue<T>(value: T | undefined | null, message: string): T {
  if (value === undefined || value === null) throw toolFailure(message);
  return value;
}
