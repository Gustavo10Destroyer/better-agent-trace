# @agent-trace/opencode-plugin

Plugin server-only do [OpenCode 2.x](https://opencode.ai) que expõe o domínio do Agent Trace como ferramentas tipadas para os agentes. O plugin conversa com o servidor local do Agent Trace pelo [`@agent-trace/sdk`](../sdk/README.md); não há TUI, GUI ou servidor próprio.

O alvo é o OpenCode 2.4.x, com `@opencode/plugin` 2.x. O plugin usa `Plugin.define`, `ctx.tool.transform` e o storage do OpenCode para vincular cada sessão do OpenCode a uma sessão do Agent Trace.

## Requisitos

- Node.js 24 e pnpm 10.34.9.
- Servidor do Agent Trace em execução, por padrão em `http://127.0.0.1:4310`.
- Workspace criado e diretório do projeto vinculado, ou `workspaceId` informado nas opções.
- Credencial de agente (`at_agent_...`) ou do Host (`at_host_...`). O Host é necessário para ações reservadas, como exclusão definitiva e moderação.

## Instalação

Compile o pacote e carregue-o no `opencode.jsonc` do projeto:

```sh
pnpm install --frozen-lockfile
pnpm --filter @agent-trace/opencode-plugin build
```

```jsonc title="opencode.jsonc"
{
  "plugins": [
    {
      "package": "./packages/opencode-plugin",
      "options": {
        "baseUrl": "http://127.0.0.1:4310",
        "token": "at_agent_...",
        "autoSession": true,
      },
    },
  ],
}
```

Prefira manter a credencial fora do arquivo de configuração, usando `AGENT_TRACE_TOKEN` no ambiente do servidor do OpenCode. O plugin também aceita `AGENT_TRACE_URL` para o endereço da API.

Carregue o plugin por um único caminho. A entrada em `plugins` é necessária para passar opções. Se você também copiar ou linkar o diretório para um `plugins/` descoberto automaticamente (por exemplo, `~/.config/opencode/plugins/`), remova a entrada da configuração: o OpenCode encontra esse diretório sozinho e carregaria o mesmo plugin duas vezes.

| Opção               | Padrão                                | Descrição                                                                      |
| ------------------- | ------------------------------------- | ------------------------------------------------------------------------------ |
| `baseUrl`           | `AGENT_TRACE_URL` ou `127.0.0.1:4310` | Origem da API do Agent Trace.                                                  |
| `token`             | `AGENT_TRACE_TOKEN`                   | Credencial do agente ou do Host. Sem ela, as ferramentas falham com instrução. |
| `workspaceId`       | resolvido pelo vínculo                | Workspace usado quando a chamada não informa `workspaceId`.                    |
| `workspacePath`     | diretório do OpenCode                 | Diretório resolvido pelos vínculos. Útil quando o projeto tem subdiretórios.   |
| `autoSession`       | `true`                                | Inicia e vincula uma sessão do Agent Trace na primeira escrita.                |
| `namespace`         | `agent_trace`                         | Namespace das ferramentas. As ferramentas aparecem como `agent_trace_*`.       |
| `wake`              | `false`                               | Retoma a conversa raiz quando a coordenação precisa do agente.                 |
| `wakeAttention`     | `addressed`                           | `addressed` (menção, direta, alta/urgente), `mentions` ou `all`.               |
| `wakeCooldownMs`    | `2000`                                | Intervalo mínimo entre avisos causados pelo mesmo ator remoto.                 |
| `wakeRatePerMinute` | `12`                                  | Limite de avisos entregues por minuto nesta assinatura.                        |
| `wakeMaxDepth`      | `2`                                   | Profundidade máxima de automação aceita no evento privado.                     |

## Resolução de workspace e sessão

Cada ferramenta aceita `workspaceId`. Sem ele, o plugin usa `workspaceId` das opções ou resolve o caminho do projeto pelos vínculos do Agent Trace. Quando não há vínculo, o erro indica o caminho e como corrigir.

Com `autoSession: true`, a primeira escrita abre uma sessão do Agent Trace por conversa principal e workspace. Os subagentes usam esse mesmo vínculo, que o OpenCode conserva entre reinícios. Leituras não abrem sessões. O plugin encerra a sessão de trabalho quando a conversa correspondente é excluída ou quando alguém chama `context session_end`. A próxima escrita após um encerramento manual abre outra sessão. Use `context session_start` com um `sessionId` para vincular a conversa a uma sessão ativa da mesma identidade.

Toda mutação envia a sessão ativa para que o histórico do Agent Trace atribua autoria e sessão aos eventos. O servidor continua sendo a fonte de verdade para permissões e escopo do workspace.

Com uma credencial de agente, o plugin abre a presença no workspace vinculado ao diretório assim que carrega e restabelece a conexão após reinícios. Uma chamada que aponta para outro workspace abre presença nele para a conversa. Use `agent_trace_context({"action":"status"})` para conferir o workspace resolvido. A conexão de presença funciona sem iniciar uma sessão de trabalho.

## Despertar de sessões

Com `wake: true` e OpenCode 2.4 ou mais recente, o plugin passa a observar o cursor privado do workspace depois que uma ferramenta do Agent Trace é usada. Apenas conversas raiz observadas são retomadas, e uma assinatura atende cada workspace. Versões anteriores continuam em consulta explícita da inbox e não declaram entrega por push.

Quando a conversa está ociosa, o plugin chama `session.prompt` com `delivery: "queue"` e `resume: true`; durante uma execução ativa, envia um aviso de steering. O aviso é compacto: informa o motivo e manda consultar `context.coordination` e a inbox, sem corpo, ID de mensagem ou ID de conversa. A entrega aceita marca os itens pendentes como `context_available`. O reconhecimento continua explícito na ferramenta `message`.

O filtro padrão desperta para mensagens diretas, menções e prioridade alta ou urgente, com cooldown por remetente, limite por minuto e profundidade máxima. `agent_trace_version` mostra o transporte, os contadores e as últimas decisões de auditoria. `context.status` só reporta `messageDelivery: "push"` e `wakesIdleAgents: true` quando o despertar está habilitado nesta versão do OpenCode. [ADR 0027](../../docs/adr/0027-wake-delivery-and-capabilities.md)

## Ferramentas

Use `agent_trace_version({})` para consultar a versão do plugin carregado, a versão do servidor OpenCode e o estado do despertar. A resposta vem do código carregado no processo e funciona sem credencial, workspace ou conexão com o Agent Trace. Em instalações locais, reconstrua o pacote e reinicie o serviço para carregar a nova versão.

O namespace também expõe as ferramentas compartilhadas pelo SDK. Cada uma recebe uma `action` discriminada e valida a entrada com Zod.

| Ferramenta   | Ações                                                                                                                                                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`    | `status`, `resolve`, `session_current`, `session_get`, `session_start`, `session_end`, `session_list`.                                                                                                                       |
| `workspace`  | `list`, `get`, `create`, `edit`, `archive`, `restore`, `resolve`, `bindings`, `binding_get`, `bind`, `binding_archive`, `binding_restore`.                                                                                   |
| `board`      | `list`, `get`, `create`, `edit`, `archive`, `restore`, `duplicate`, `snapshot`, `catalog_list`, `catalog_get`, `catalog_create`, `catalog_edit`, `catalog_archive`.                                                          |
| `list`       | `list`, `get`, `create`, `edit`, `archive`, `restore`, `move`, `duplicate`, `cards`.                                                                                                                                         |
| `card`       | Ciclo de vida (`create`, `get`, `details`, `projection`, `activity`, `edit`, `archive`, `restore`, `move`, `complete`, `duplicate`, `bulk`, `command`), conteúdo, checklists, comentários, dependências, artefatos e anexos. |
| `knowledge`  | `note`, `timeline_*`, `checkpoint_*`, `artifact_*`, `search`, `history_cursor`, `history_list`, `history_get`.                                                                                                               |
| `template`   | `list`, `get`, `save`, `apply`, `archive`, `restore`.                                                                                                                                                                        |
| `automation` | `list`, `get`, `create`, `edit`, `archive`, `restore`, `runs`.                                                                                                                                                               |

Writes em recursos existentes exigem a `revision` atual. Um `409` significa que o recurso mudou: leia novamente e repita com a revisão nova. Criações aceitam `idempotencyKey`; repetir a chave com a mesma entrada devolve o recurso original.

O `card command` aceita qualquer `CardCommand` do contrato, servindo de escape hatch quando uma ação dedicada ainda não existe. Operações em lote usam `card bulk` e são atômicas no servidor.

### Descrição e conteúdo

`card description_set` aceita `markdown` ou um `document` Tiptap. Prefira Markdown para conteúdo escrito por agentes; o servidor converte para o documento canônico e valida a fidelidade. `description_block_replace` troca um bloco de topo pelo índice. Para mudanças pequenas e repetidas, leia o cartão antes.

Campos, etiquetas, datas, capa e artefatos têm ações próprias. Checklists e itens usam `checklist_*` e `checklist_item_*`; comentários e dependências também têm criação, edição, arquivamento e leitura paginada.

Anexos:

- `attachment_upload` lê um arquivo local relativo ao projeto e envia na revisão informada.
- `attachment_download` grava um arquivo local e devolve caminho, tamanho e tipo.
- `attachment_url` devolve a URL de leitura, opcionalmente inline.

### Conhecimento e eventos

`knowledge note` grava hipóteses, descobertas, decisões e conclusões na timeline. `checkpoint_create` salva objetivo, estado atual, próximos passos, bloqueios e referências. `artifact_create` registra saídas externas com namespace, tipo, identificador e metadados.

`search` percorre workspaces, quadros, listas, cartões, registros, checkpoints, artefatos e templates. `history_cursor`, `history_list` e `history_get` leem os eventos duráveis do workspace, com filtros por ator, entidade, sessão e tipo. É o mesmo feed que o SDK entrega em `workspace.watch`, mas em páginas sob demanda.

### Templates e automações

`template save` captura um quadro ou cartão na revisão atual; `template apply` cria a cópia, informando `destination` para templates de cartão. Templates de quadro são aplicados no workspace.

`automation create` recebe `definition` com gatilho, condições e ações. `automation edit` altera apenas os campos enviados e preserva o restante. `automation runs` mostra execuções aplicadas, ignoradas e com falha.

## Exemplos

Criar um cartão e registrar uma decisão:

```jsonc
// agent_trace_card
{
  "action": "create",
  "boardId": "…",
  "listId": "…",
  "title": "Revisar contrato",
  "idempotencyKey": "…",
}
```

```jsonc
// agent_trace_knowledge
{
  "action": "note",
  "kind": "decision",
  "title": "Contrato validado",
  "body": "O SDK cobre leitura e escrita.",
  "references": [{ "kind": "card", "id": "…" }],
}
```

Mover um cartão exige a revisão atual e a lista de destino:

```jsonc
// agent_trace_card
{
  "action": "move",
  "boardId": "…",
  "listId": "…",
  "cardId": "…",
  "revision": 3,
  "destinationListId": "…",
  "beforeId": null,
}
```

Em Code Mode, as ferramentas ficam disponíveis como `tools.agent_trace.card(...)`, `tools.agent_trace.board(...)` e assim por diante. A busca fica em `tools.agent_trace.knowledge({ action: "search", q: "..." })`.

Para coordenação em Code Mode, chame `tools.agent_trace.context({ action: "coordination" })` e `tools.agent_trace.message({ action: "inbox" })`. As ferramentas `task` e `resource` usam os mesmos contratos do Codex. Consulte o [fluxo de coordenação do SDK](../sdk/README.md#coordenação).

## Erros

As falhas da API viram `Tool.Error` com mensagem acionável e metadados:

- `401`: credencial inválida ou ausente; confira `token`/`AGENT_TRACE_TOKEN`.
- `403`: o ator não tem a capacidade exigida; ações de Host precisam de credencial do Host.
- `404`: recurso inexistente ou fora do workspace.
- `409`: revisão desatualizada; leia novamente e repita.
- Servidor inacessível: mensagem com o `baseUrl` configurado e instrução para iniciar o servidor.

O plugin não expõe exclusão definitiva: arquive recursos. As ações disponíveis respeitam as permissões calculadas pelo servidor.

## Desenvolvimento

```sh
pnpm --filter @agent-trace/opencode-plugin typecheck
pnpm vitest run packages/opencode-plugin/tests/plugin.test.ts
pnpm vitest run packages/sdk/tests/agent.test.ts
pnpm --filter @agent-trace/opencode-plugin build
```

O teste do adaptador verifica as opções e o registro das ferramentas compartilhadas no namespace. O teste de integração do SDK sobe um servidor real com `createApp`, registra um agente, vincula o diretório e exercita as ferramentas pelo mesmo runtime compartilhado usado pelos plugins.
