import { AgentTraceClient } from "@agent-trace/client";

type SeenEvent = { sequence: number; entityId: string; type: string };
function stream(client: AgentTraceClient, workspaceId: string, after: number) {
  const seen: SeenEvent[] = [];
  let unsubscribe: (() => void) | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    timeout = setTimeout(() => reject(new Error("Agent stream did not become ready.")), 8_000);
    unsubscribe = client.watchWorkspace(workspaceId, {
      after,
      onEvents: (events) => seen.push(...events),
      onState: (state) => {
        if (state === "live") resolve();
        if (state === "unauthorized") reject(new Error("Agent stream authentication failed."));
      },
      onReset: async () => (await client.workspaceCursor(workspaceId)).sequence,
    });
  }).finally(() => clearTimeout(timeout));
  return {
    seen,
    ready,
    close: () => {
      clearTimeout(timeout);
      unsubscribe?.();
    },
  };
}

const names = ["Atlas", "Brisa", "Cora"];
const tasks = ["Mapear decisões do projeto", "Verificar o contexto salvo", "Revisar evidências do workspace"];

export async function simulateAgents(
  baseUrl: string,
  hostToken: string,
  options: { workspaceId?: string; pace?: number } = {},
) {
  const host = new AgentTraceClient(baseUrl, hostToken);
  const workspace = options.workspaceId
    ? await host.workspace(options.workspaceId)
    : await host.createWorkspace(
        { name: "Simulação de agentes", description: "Dados de exercício da API pública." },
        crypto.randomUUID(),
      );
  const workspaceId = workspace.id;
  const board = await host.createKanbanItem({ workspaceId, kind: "board" }, "Atividade dos agentes");
  const locations = { workspaceId, boardId: board.id, kind: "list" } as const;
  const todo = await host.createKanbanItem(locations, "A fazer");
  const working = await host.createKanbanItem(locations, "Em andamento");
  const done = await host.createKanbanItem(locations, "Concluído");
  const list = (listId: string) => ({ workspaceId, boardId: board.id, kind: "card", listId }) as const;
  const artifact = await host.createArtifact(workspaceId, {
    namespace: "simulation",
    type: "report",
    externalId: board.id,
    title: "Relatório de validação",
    metadata: { checks: ["referências", "reconexão", "rajada de mutações"] },
  });
  const pace = () => new Promise<void>((resolve) => setTimeout(resolve, options.pace ?? 0));
  const agents = await Promise.all(
    names.map(async (name) => {
      const registration = await host.registerAgent({ name: `Agente ${name}` });
      return { id: registration.actor.id, name, client: new AgentTraceClient(baseUrl, registration.token) };
    }),
  );
  const sessions = await Promise.all(agents.map(({ client }) => client.startSession(workspaceId, crypto.randomUUID())));
  const before = (await host.workspaceCursor(workspaceId)).sequence;
  const streams = agents.map(({ client }) => stream(client, workspaceId, before));
  const replay: ReturnType<typeof stream>[] = [];
  try {
    await Promise.all(streams.map(({ ready }) => ready));
    const cards = await Promise.all(
      agents.map(({ client }, index) =>
        client.createKanbanItem(list(todo.id), tasks[index]!, crypto.randomUUID(), sessions[index]!.id),
      ),
    );
    await pace();
    const traces = await Promise.all(
      agents.map(({ client, name }, index) =>
        client.createTrace(
          workspaceId,
          {
            kind: index === 0 ? "hypothesis" : index === 1 ? "discovery" : "decision",
            title: `Registro de ${name}`,
            body: `Registro explícito da simulação para ${tasks[index]!.toLowerCase()}.`,
            sessionId: sessions[index]!.id,
            references: [
              { kind: "card", id: cards[index]!.id },
              { kind: "artifact", id: artifact.id },
            ],
          },
          crypto.randomUUID(),
        ),
      ),
    );
    const disconnected = streams[0]!;
    disconnected.close();
    const resumeAfter = disconnected.seen.at(-1)?.sequence ?? before;
    const moved = await Promise.all(
      agents.map(({ client }, index) => {
        const card = cards[index]!;
        return client.moveKanbanItem(list(todo.id), card.id, card.revision, null, working.id, sessions[index]!.id);
      }),
    );
    const completed = await Promise.all(
      agents.map(async ({ client }, index) => {
        const card = moved[index]!;
        const checked = await client.completeCard(list(working.id), card.id, card.revision, true, sessions[index]!.id);
        return client.moveKanbanItem(
          list(working.id),
          checked.id,
          checked.revision,
          null,
          done.id,
          sessions[index]!.id,
        );
      }),
    );
    const checkpoints = await Promise.all(
      agents.map(({ client, name }, index) =>
        client.createCheckpoint(
          workspaceId,
          {
            objective: `Verificação de ${name}`,
            currentStatus: "Cartão concluído e referências registradas.",
            nextSteps: "Continuar a partir da timeline do workspace.",
            blockers: "",
            sessionId: sessions[index]!.id,
            references: [
              { kind: "trace", id: traces[index]!.id },
              { kind: "card", id: completed[index]!.id },
            ],
          },
          crypto.randomUUID(),
        ),
      ),
    );
    const recovered = stream(agents[0]!.client, workspaceId, resumeAfter);
    replay.push(recovered);
    await recovered.ready;
    if (!checkpoints.every(({ id }) => recovered.seen.some(({ entityId }) => entityId === id))) {
      throw new Error("The reconnected agent did not receive the committed checkpoints.");
    }

    return {
      workspaceId,
      boardId: board.id,
      agents: agents.map(({ id }) => id),
      cards: completed.map(({ id }) => id),
      traces: traces.map(({ id }) => id),
      checkpoints: checkpoints.map(({ id }) => id),
      replayedEvents: recovered.seen.length,
    };
  } finally {
    for (const item of [...streams, ...replay]) item.close();
    await Promise.allSettled(
      agents.map(({ client }, index) => client.endSession(workspaceId, sessions[index]!.id, sessions[index]!.revision)),
    );
  }
}
