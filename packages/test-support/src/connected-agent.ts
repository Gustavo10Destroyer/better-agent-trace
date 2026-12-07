import type { AgentTraceClient } from "@agent-trace/client";

export async function connectAgent(client: AgentTraceClient, workspaceId: string): Promise<() => void> {
  const { sequence } = await client.workspaceCursor(workspaceId);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(new Error("Agent did not connect."));
    }, 3000);
    const stop = client.watchWorkspace(workspaceId, {
      after: sequence,
      onEvents: () => {},
      onReset: async () => (await client.workspaceCursor(workspaceId)).sequence,
      onState(state) {
        if (state === "live") {
          clearTimeout(timer);
          resolve(stop);
        }
      },
    });
  });
}
