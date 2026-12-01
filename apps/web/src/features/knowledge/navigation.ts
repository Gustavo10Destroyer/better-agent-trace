import type { ReferenceView } from "@agent-trace/contracts";
import { createContext, useContext } from "react";

export type WorkspacePanel = "kanban" | "timeline" | "checkpoints" | "agents" | "artifacts" | "settings";
export type WorkspaceView = { panel: WorkspacePanel; item?: string; agentId?: string; card?: ReferenceView };

export const ReferenceNavigation = createContext<(reference: ReferenceView) => void>(() => undefined);

export function useReferenceNavigation() {
  return useContext(ReferenceNavigation);
}
