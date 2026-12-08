# @agent-trace/codex-plugin

Plugin do [Codex](https://developers.openai.com/codex) que expõe o domínio do Agent Trace como servidor MCP stdio. As oito ferramentas são as mesmas do plugin do OpenCode e vêm do runtime compartilhado em [`@agent-trace/sdk`](../sdk/README.md); este pacote apenas traduz as chamadas MCP e o metadata de sessão do Codex.

O plugin não tem interface própria. Ele inicia `dist/mcp.js`, conversa com o servidor local do Agent Trace e encerra as sessões abertas quando o Codex desliga o servidor MCP.

## Requisitos

- Node.js 24 e pnpm 10.34.9.
- Codex 0.150 ou mais recente, com suporte a plugins e ao encaminhamento de variáveis para MCPs stdio.
- Servidor do Agent Trace em execução, por padrão em `http://127.0.0.1:4310`.
- Workspace criado e diretório do repositório vinculado, ou `AGENT_TRACE_WORKSPACE_ID`/`AGENT_TRACE_WORKSPACE_PATH`.
- Credencial de agente (`at_agent_...`) ou do Host (`at_host_...`).

## Instalação

Compile o pacote e registre o marketplace local:

```sh
pnpm install --frozen-lockfile
pnpm --filter @agent-trace/codex-plugin build

codex plugin marketplace add /caminho/para/better-agent-trace
codex plugin add agent-trace@agent-trace
```

O repositório inclui `.agents/plugins/marketplace.json`; execute `codex plugin marketplace add .` na raiz do projeto para usar esse marketplace. Confira com `codex plugin list --available` e `codex plugin list`.

O manifesto portátil é `plugin.json` + `mcp.json`. O arquivo `.codex-plugin/plugin.json` e o `.mcp.json` da raiz existem apenas para o Codex encaminhar as variáveis de ambiente ao processo MCP; os nomes dos servidores nos dois arquivos são iguais.

## Configuração

Defina as variáveis no ambiente em que o Codex é iniciado. O plugin encaminha `AGENT_TRACE_*`, `CODEX_HOME` e `CODEX_THREAD_ID` ao servidor MCP.

| Variável                              | Padrão                                                  | Descrição                                                                      |
| ------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `AGENT_TRACE_URL`                     | `http://127.0.0.1:4310`                                 | Origem da API do Agent Trace.                                                  |
| `AGENT_TRACE_TOKEN`                   | —                                                       | Credencial do agente ou do Host. Sem ela, as ferramentas falham com instrução. |
| `AGENT_TRACE_TOKEN_FILE`              | `~/.config/agent-trace/codex-token`                     | Arquivo com a credencial; usado quando `AGENT_TRACE_TOKEN` não está definida.  |
| `AGENT_TRACE_WORKSPACE_ID`            | resolvido pelo vínculo                                  | Workspace usado quando a chamada não informa `workspaceId`.                    |
| `AGENT_TRACE_WORKSPACE_PATH`          | raízes Git do turno                                     | Diretório resolvido pelos vínculos; substitui as raízes enviadas pelo Codex.   |
| `AGENT_TRACE_AUTO_SESSION`            | `true`                                                  | Use `false`, `0`, `no` ou `off` para desativar a sessão automática.            |
| `AGENT_TRACE_SESSION_KEY`             | `threadId` do Codex                                     | Força uma chave de sessão fixa para todas as chamadas.                         |
| `AGENT_TRACE_SESSION_STORAGE`         | `PLUGIN_DATA/sessions`                                  | Diretório dos vínculos de sessão; sem `PLUGIN_DATA`, usa o cache do usuário.   |
| `AGENT_TRACE_WAKE`                    | `false`                                                 | Retoma uma thread ociosa quando a coordenação precisa do agente.               |
| `AGENT_TRACE_WAKE_ATTENTION`          | `addressed`                                             | `addressed` (menção, direta, alta/urgente), `mentions` ou `all`.               |
| `AGENT_TRACE_WAKE_COOLDOWN_MS`        | `2000`                                                  | Intervalo mínimo entre avisos causados pelo mesmo ator remoto.                 |
| `AGENT_TRACE_WAKE_RATE_PER_MINUTE`    | `12`                                                    | Limite de avisos entregues por minuto nesta assinatura.                        |
| `AGENT_TRACE_WAKE_MAX_DEPTH`          | `2`                                                     | Profundidade máxima de automação aceita no evento privado.                     |
| `AGENT_TRACE_CODEX_BIN`               | `codex`                                                 | Executável usado pelo App Server e pelo fallback `codex exec resume`.          |
| `AGENT_TRACE_CODEX_WAKE_TRANSPORT`    | `auto`                                                  | `auto`, `app_server` ou `exec`.                                                |
| `AGENT_TRACE_CODEX_APP_SERVER_SOCKET` | `CODEX_HOME/app-server-control/app-server-control.sock` | Socket do App Server.                                                          |

`AGENT_TRACE_TOKEN` tem precedência sobre `AGENT_TRACE_TOKEN_FILE`. Se nenhum dos dois existir, o plugin tenta o arquivo padrão, que respeita `XDG_CONFIG_HOME`. O arquivo deve ter permissão `600` e nunca deve entrar no `plugin.json`, no `mcp.json` ou no controle de versão. O manifesto apenas declara quais variáveis podem ser encaminhadas.

### Aprovação de ferramentas

No uso interativo, o Codex pede aprovação para chamadas MCP conforme a política da sessão. Para execuções não interativas, como `codex exec`, aprove as ferramentas do plugin no `~/.codex/config.toml`:

```toml
[plugins."agent-trace@agent-trace".mcp_servers.agent-trace]
default_tools_approval_mode = "approve"
```

Prefira uma lista explícita com `enabled_tools` quando quiser limitar a superfície.

## Sessão e workspace

O Codex envia em cada chamada MCP:

- `_meta.threadId`, usado como chave estável da sessão do Agent Trace;
- `_meta.sessionId` e `CODEX_THREAD_ID`, usados como fallback;
- `_meta["x-codex-turn-metadata"].workspaces`, com as raízes Git do turno.

O plugin tenta as raízes na ordem informada e usa a primeira que tiver um workspace vinculado. Com `AGENT_TRACE_WORKSPACE_PATH`, esse caminho tem prioridade. Sem vínculo, a ferramenta devolve uma mensagem com o caminho testado e como corrigir.

Com `autoSession` ativo, a primeira escrita abre uma sessão do Agent Trace e guarda o vínculo em `PLUGIN_DATA/sessions` (ou no cache do usuário). Leituras não abrem sessão. Uma sessão encerrada manualmente por `context session_end` é recriada na próxima escrita. Ao fechar o servidor MCP, o SDK desconecta a presença e preserva o vínculo da sessão para retomada. Use `context` com `action: "session_end"` para encerrar o trabalho explicitamente.

## Despertar de threads

O servidor MCP continua apenas como ferramenta: a entrega por push é opcional e usa a conexão do Codex. Com `AGENT_TRACE_WAKE=true`, o plugin aprende o `threadId` de cada chamada MCP e assina o cursor privado do workspace. Uma thread ociosa recebe `turn/start` no App Server; uma thread ativa recebe `turn/steer` com o turno esperado. Apenas threads observadas são alvo, priorizando a ativa e depois a usada mais recentemente no workspace.

O App Server é acessado pelo socket de controle, um WebSocket sobre Unix em `CODEX_HOME/app-server-control/app-server-control.sock`, e não pelo transporte stdio do MCP. Se o socket não existir, o plugin tenta `codex app-server daemon start` e a conexão mais uma vez. Em `auto`, uma versão sem App Server cai para um processo supervisionado `codex exec resume <threadId> <aviso>`, que inicia com `AGENT_TRACE_WAKE=0` para impedir um dispatcher aninhado. Sem socket nem executável utilizável, uma thread ociosa não pode ser despertada e o adaptador permanece em consulta explícita.

O aviso leva apenas o motivo e a instrução para consultar `context.coordination` e a inbox; não contém corpo, ID de mensagem ou ID de conversa. A entrega aceita marca os itens pendentes como `context_available`. O reconhecimento continua explícito. O cliente usa `approvalPolicy: "never"` e recusa pedidos de aprovação ou elicitação iniciados pelo host.

`context.status` só reporta `messageDelivery: "push"`, `liveModelNotifications` e `wakesIdleAgents` depois que um transporte conecta, e informa `codex_app_server` ou `codex_exec_resume`, o cooldown e o limite por minuto. O coordenador mantém um log de auditoria acessível programaticamente por `server.wake.status()`. O fallback `exec resume` não oferece steering: cada aviso inicia um processo separado e um segundo aviso concorrente é recusado. [ADR 0027](../../docs/adr/0027-wake-delivery-and-capabilities.md)

## Ferramentas

O servidor lista as ferramentas compartilhadas do SDK:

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

Cada ferramenta recebe uma `action` discriminada. Os schemas Zod são convertidos para JSON Schema no `tools/list`; a validação acontece antes da chamada ao SDK. Consulte o [README do plugin do OpenCode](../opencode-plugin/README.md#ferramentas) para o detalhamento das ações, revisões, anexos e erros, que é compartilhado pelos dois adaptadores.

Use `context` com `action: "coordination"` para recuperar a sessão e o checkpoint. Use `message` para descobrir canais, ler a inbox e responder. O SDK também fornece as ferramentas `task` e `resource`. Consulte o [fluxo de coordenação do SDK](../sdk/README.md#coordenação).

## Desenvolvimento

```sh
pnpm --filter @agent-trace/codex-plugin typecheck
pnpm vitest run packages/codex-plugin/tests/server.test.ts packages/codex-plugin/tests/wake.test.ts
pnpm --filter @agent-trace/codex-plugin build
```

Os testes cobrem opções, extração de `_meta`, storage em arquivo, manifesto portátil, um servidor MCP real via transporte em memória, o App Server por WebSocket sobre Unix e o fallback `codex exec resume`. O build gera `dist/index.js` e empacota `dist/mcp.js` com `esbuild` para que o servidor funcione no cache de plugins do Codex sem depender do workspace.
