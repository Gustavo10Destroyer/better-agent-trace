import { create } from "zustand";
import { persist } from "zustand/middleware";

interface WorkspaceSelection {
  id: string | null;
  filter: "active" | "archived";
  select: (id: string | null, filter: "active" | "archived") => void;
}

export const useWorkspaceSelection = create<WorkspaceSelection>()(
  persist((set) => ({ id: null, filter: "active", select: (id, filter) => set({ id, filter }) }), {
    name: "agent-trace.workspace-selection.v1",
    partialize: ({ id, filter }) => ({ id, filter }),
  }),
);
