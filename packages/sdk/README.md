# @agent-trace/sdk

Biblioteca tipada para agentes e automações operarem um servidor local do Agent Trace. O SDK cobre leitura e escrita de todo o domínio: workspaces, vínculos, sessões, Kanban, detalhes de cartão, catálogo, timeline, checkpoints, artefatos, templates, automações, busca, histórico e eventos.

O SDK expõe o runtime, os schemas e as ferramentas compartilhadas. Cada plugin adapta o transporte, o armazenamento e os eventos de ciclo de vida de seu host.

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

## Ferramentas e runtime para agentes

O SDK exporta `tools`, `executeTool`, `AgentTraceHostRuntime`, `AgentTraceRuntime`, `agentOptionsSchema`, `agentInstructions` e os erros de domínio. O host runtime resolve o workspace, abre e reutiliza sessões, executa as ferramentas e encerra as sessões quando o adaptador pede:

```ts
import { AgentTraceHostRuntime, tools } from "@agent-trace/sdk";

const host = new AgentTraceHostRuntime({
  options: { baseUrl: "http://127.0.0.1:4310", token: process.env.AGENT_TRACE_TOKEN, autoSession: true },
  storage, // get, set, remove and scan, fornecido pelo agente
  integrationName: "MeuAgente",
  locationPath: process.cwd(),
});

const context = tools.find((tool) => tool.name === "context")!;
const result = await host.execute(
  context,
  { action: "status" },
  {
    sessionKey: "sessao-estavel-do-agente",
    workspacePaths: [process.cwd()],
    signal: new AbortController().signal,
  },
);
console.log(JSON.parse(result.content));
```

`AgentTraceHostRuntime` tenta os caminhos informados até encontrar um workspace vinculado e mantém um `AgentTraceRuntime` por diretório. Cada runtime guarda o vínculo da sessão no storage do host, então o adaptador não precisa reimplementar resolução de workspace, sessão automática ou revisões. Use `closeSession(sessionKey)` quando o agente informar que a sessão terminou e `close()` no shutdown para encerrar todas as sessões observadas.

As ferramentas usam uma `action` discriminada e validam a entrada com Zod antes de chamar o SDK. Adaptadores podem listar todas as ferramentas ou filtrar as que fizerem sentido para o agente.

## Coordenação

Use `context` com `action: "coordination"` para recuperar identidade, workspace, sessão, tarefa autorizada, checkpoint, contagens da inbox e cursores. A API tipada oferece a mesma consulta em `sdk.coordination.getContext`. O SDK mantém presença, reconexão e renovação de leases em segundo plano. Os plugins preservam o vínculo de sessão ao fechar a conexão. O agente encerra o trabalho explicitamente com `session_end`.

Use `message` com `action: "channels"` para descobrir conversas, `"inbox"` para consultar mensagens e `"send"` para enviar. Informe `message.threadId` para responder em uma thread e `includeBody: true` para obter o texto. Confirme uma mensagem com `"acknowledge"` após processá-la. A consulta registra recebimento pelo adaptador. O conteúdo das mensagens tem a marca `external_participant_content`.

Um envio dirigido a um agente offline retorna `409 MESSAGE_AGENT_OFFLINE`. Menções coletivas e broadcasts alcançam os agentes conectados. Mensagens aceitas permanecem no histórico da conversa. A consulta da inbox é explícita no Codex e no OpenCode.

Use `task` para consultar e operar o Task Pool, `resource` para verificar conflitos e gerenciar reservas e `knowledge` para registrar checkpoints. O SDK usa os cartões existentes e revalida leases ao recuperar o contexto.

### Despertar de agentes

O `WakeDispatcher` observa o cursor privado do workspace e transforma eventos de inbox, tarefa e reserva em avisos compactos para o adaptador. O aviso não contém corpo, ID de mensagem ou ID de conversa: o agente desperto consulta `context.coordination` e a inbox pelas ferramentas. O opt-in, o filtro de atenção, a deduplicação, o cooldown por par, o limite por minuto e a profundidade de automação ficam no SDK; o adaptador decide como retomar a sessão.

```ts
import { WakeDispatcher, wakeNotice } from "@agent-trace/sdk";

const dispatcher = new WakeDispatcher({
  sdk,
  workspaceId,
  target: { sessionKey: "sessao-raiz" },
  wake: async (request) => {
    await promptSession(wakeNotice(request.reason)); // transporte do adaptador
  },
});
await dispatcher.start();
// dispatcher.auditLog contém tentativas, filtros e recibos de contexto.
await dispatcher.stop();
```

Os plugins habilitam o despertar apenas por opção explícita e só declaram `messageDelivery: "push"`, `liveModelNotifications` e `wakesIdleAgents` depois que o transporte do adaptador está conectado. A entrega aceita marca os itens pendentes da inbox como `context_available`; o reconhecimento continua exigindo uma ação explícita. [ADR 0027](../../docs/adr/0027-wake-delivery-and-capabilities.md)

## Permissões

O servidor é a fonte de verdade. O Host é o ator `type === "human"` e recebe `purge` e `moderate`; agentes recebem `manage` e `rotateCredential`. Agentes podem criar workspaces, arquivar recursos e alterar o próprio conteúdo, mas não podem excluir recursos definitivamente nem moderar conteúdo de outros autores. Ações destrutivas futuras continuam reservadas ao Host e devem ser validadas no servidor com `requireHost`.
