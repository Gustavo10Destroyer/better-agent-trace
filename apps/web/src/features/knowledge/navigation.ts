import type { ReferenceView, SearchResult } from "@agent-trace/contracts";
import { createContext, useContext } from "react";

export type WorkspacePanel =
  "kanban" | "coordination" | "timeline" | "checkpoints" | "agents" | "artifacts" | "settings";
export type WorkspaceView = {
  panel: WorkspacePanel;
  item?: string;
  agentId?: string;
  conversationId?: string;
  card?: ReferenceView;
  boardId?: string;
  listId?: string;
  archive?: "boards" | "lists";
  template?: { id: string; archived: boolean };
};

export function resultView(result: SearchResult): WorkspaceView {
  const { id, title, archived, workspaceArchived, kind, boardId, boardTitle, listId } = result;
  const itemArchived = archived && !workspaceArchived;
  switch (kind) {
    case "trace":
      return { panel: "timeline", item: id };
    case "checkpoint":
      return { panel: "checkpoints", item: id };
    case "artifact":
      return { panel: "artifacts", item: id };
    case "template":
      return { panel: "kanban", template: { id, archived: itemArchived } };
    case "card":
      return {
        panel: "kanban",
        card: { kind, id, title, archived, ...(boardId ? { boardId } : {}), ...(boardTitle ? { boardTitle } : {}) },
      };
    case "board":
    case "list":
      return {
        panel: "kanban",
        ...(boardId ? { boardId } : {}),
        ...(listId ? { listId } : {}),
        ...(itemArchived ? { archive: kind === "board" ? ("boards" as const) : ("lists" as const) } : {}),
      };
    default:
      return { panel: "kanban" };
  }
}

export const ReferenceNavigation = createContext<(reference: ReferenceView) => void>(() => undefined);

export function useReferenceNavigation() {
  return useContext(ReferenceNavigation);
}
