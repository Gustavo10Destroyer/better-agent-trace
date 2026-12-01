# @agent-trace/sdk

Biblioteca tipada para agentes e automações operarem um servidor local do Agent Trace. O SDK cobre leitura e escrita de todo o domínio: workspaces, vínculos, sessões, Kanban, detalhes de cartão, catálogo, timeline, checkpoints, artefatos, templates, automações, busca, histórico e eventos.

O SDK não é uma CLI nem um servidor de ferramentas. Plugins traduzem as ferramentas de cada agente para estas chamadas.

## Conexão

```ts
import { AgentTrace } from "@agent-trace/sdk";

const sdk = await AgentTrace.connect({
  baseUrl: "http://127.0.0.1:4310",
  token: process.env.AGENT_TRACE_TOKEN,
});

console.log(sdk.actor?.name, sdk.permissions);
```

Use a credencial do Host (`at_host_...`) ou a credencial de um agente (`at_agent_...`). `connect` consulta `GET /api/v1/capabilities`; o mesmo resultado fica disponível em `sdk.capabilities`, `sdk.can("purge")` e `sdk.require("moderate")`.

## Escopos

```ts
const workspace = sdk.workspace(workspaceId);
const session = workspace.session(sessionId);
const board = session.board(boardId);
const list = board.list(listId);
const card = list.card(cardId);

const snapshot = await board.snapshot();
const details = await card.details();
```

O escopo de sessão envia o header `Agent-Trace-Session` nas operações de cartão, timeline e checkpoint. Qualquer método também aceita `{ sessionId }` diretamente.

## Leitura e escrita

```ts
const boards = await workspace.boards.list({ limit: 20 });
const cardPage = await list.cards.list({ status: "active" });

const created = await list.cards.create("Revisar contrato");
const current = list.card(created.id);
const described = await current.setDescription(1, {
  format: "markdown",
  markdown: "## Contexto\n\nValidar a API.",
});
await current.createChecklist(described.revision, "Aceite");
await current.createComment(described.revision + 1, "Pronto para revisão");

await session.timeline.note("decision", "Contrato validado", "O SDK cobre leitura e escrita.");
await session.checkpoints.create({
  objective: "Concluir integração",
  currentStatus: "SDK conectado",
});
await workspace.artifacts.create({
  namespace: "plugin",
  type: "report",
  externalId: "run-1",
  title: "Relatório",
});
```

As mutações recebem a revisão atual e devolvem o recurso atualizado. Use `{ key: crypto.randomUUID() }` para tornar uma criação idempotente.

## Paginação

```ts
for await (const entry of workspace.timeline.iterate({ kind: "decision" })) {
  console.log(entry.title);
}
```

Cada coleção oferece `list` para uma página e `iterate` para percorrer todas as páginas até `nextCursor === null`.

## Eventos ao vivo

```ts
const controller = new AbortController();

for await (const frame of workspace.watch({
  after: (await workspace.history.cursor()).sequence,
  signal: controller.signal,
})) {
  if (frame.type === "event") console.log(frame.event.type, frame.event.entityId);
}
```

O iterador entrega eventos duráveis e, com `presence: true`, a presença de agentes. Use a sequência do snapshot ou do cursor como ponto de partida para não perder eventos.

## Plugins

Um plugin pode expor somente as ferramentas que fizerem sentido para o agente, mantendo o SDK como camada de domínio:

```ts
import { AgentTrace } from "@agent-trace/sdk";

export function createAgentTools(sdk: AgentTrace) {
  return {
    async create_card(input: { listId: string; boardId: string; workspaceId: string; title: string }) {
      const created = await sdk
        .workspace(input.workspaceId)
        .board(input.boardId)
        .list(input.listId)
        .cards.create(input.title);
      return { id: created.id, revision: created.revision };
    },
  };
}
```

## Permissões

O servidor é a fonte de verdade. O Host é o ator `type === "human"` e recebe `purge` e `moderate`; agentes recebem `manage` e `rotateCredential`. Agentes podem criar workspaces, arquivar recursos e alterar o próprio conteúdo, mas não podem excluir recursos definitivamente nem moderar conteúdo de outros autores. Ações destrutivas futuras continuam reservadas ao Host e devem ser validadas no servidor com `requireHost`.
