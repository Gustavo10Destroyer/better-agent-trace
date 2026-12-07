# Agent Trace 2.0

Aplicação local para organizar trabalho e conhecimento entre pessoas e agentes. A interface reúne quadros Kanban, timeline, checkpoints e sessões em cada workspace. Agentes usam a mesma API com credenciais próprias.

## Desenvolvimento local

Use Node.js 24 e o pnpm 10.34.9 especificado no `package.json`. Se o pnpm ainda precisar do shim, execute `corepack enable pnpm`.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

A interface de desenvolvimento fica em `http://127.0.0.1:5173`. A variável de ambiente `AGENT_TRACE_WEB_PORT` permite usar outra porta. O Vite encaminha as consultas à API local na porta 4310. A variável `AGENT_TRACE_PORT` altera a porta do Fastify e o destino do proxy.

Antes de iniciar, `pnpm dev` verifica as duas portas. Se outra instância estiver ocupando alguma delas, o comando falha indicando a porta e a variável para trocá-la; pare `pnpm start` antes de rodar o modo de desenvolvimento.

Para executar a versão compilada, faça o build e inicie o servidor. A interface passa a ser servida pelo Fastify em `http://127.0.0.1:4310` por padrão.

```sh
pnpm build
pnpm start
```

## Acesso e dados locais

Com o servidor rodando, execute `pnpm host:token` em outro terminal e cole a credencial na tela de conexão. O navegador recebe um cookie HttpOnly. Use a mesma variável `AGENT_TRACE_DATA_DIR` nos dois terminais caso tenha configurado um diretório de dados alternativo.

O servidor cria `data/agent-trace.sqlite` e `data/host-token` por padrão e aplica as migrações ao iniciar. A pasta `data/` está ignorada pelo Git. Use um caminho absoluto em `AGENT_TRACE_DATA_DIR` para mudar o destino. Se for descartar os dados de desenvolvimento, encerre o processo antes de remover a pasta correspondente.

No painel, crie um workspace, vincule um caminho absoluto e use **Localizar por diretório** para encontrar o vínculo exato ou o ancestral mais próximo. Arquivar um workspace encerra as sessões ativas e preserva seu histórico. Para transferir um caminho, arquive o vínculo existente e crie outro no workspace de destino.

## Vínculos por máquina

Os vínculos existentes pertencem ao host de execução local. Cadastre uma máquina remota pelo SDK com uma credencial do Host e conceda acesso às identidades que a utilizam. Cada participante também precisa da associação ao workspace.

```ts
const machine = await host.executionHosts.create({ name: "Estação de design", platform: "win32" });
await host.executionHosts.setGrant(machine.id, agentId, true);
await host.bindings.create(workspaceId, "C:/projetos/atlas", { hostId: machine.id });

const result = await agent.workspaces.resolve("C:/projetos/atlas/src", { hostId: machine.id });
const session = await agent.sessions.start(result.workspace.id, { hostId: machine.id });
```

As mesmas operações estão em `GET/POST /api/v1/execution-hosts`, `POST /api/v1/execution-hosts/:hostId/grants/:actorId` com `{ "active": true }` e nas rotas existentes de vínculo, resolução e sessão, que aceitam `hostId` no corpo. Use `AGENT_TRACE_EXECUTION_HOST_ID` no Codex ou a opção `executionHostId` no OpenCode. O OpenCode também aceita a variável de ambiente.

Para conectar outra máquina, configure o acesso remoto por HTTPS. [Decisão de escopo](docs/adr/0020-execution-host-directory-scope.md)

## Acesso remoto por HTTPS

Configure um proxy reverso com TLS na mesma máquina do Agent Trace. Mantenha o upstream em `http://127.0.0.1:4310`, preserve o cabeçalho `Host` da origem pública, sobrescreva `X-Forwarded-Proto` com `https` após a terminação TLS e encaminhe upgrades de WebSocket.

```sh
AGENT_TRACE_PUBLIC_ORIGIN=https://trace.example.com pnpm start
```

Abra a origem HTTPS no navegador e use a mesma origem em `AGENT_TRACE_URL` no SDK ou adaptador. O servidor continua escutando em loopback e valida a origem do navegador e o endereço do proxy. As sessões do Host pela origem pública expiram e são revogadas ao sair. [Decisão de transporte](docs/adr/0021-remote-origin-and-browser-sessions.md)

## Presença e estado operacional

`GET /api/v1/workspaces/:workspaceId/presence` retorna participantes conectados por sockets autenticados, agrupados por ator. A assinatura WebSocket com `presenceVersion: 2` recebe `participants.presence`. `hostId` e `sessionId` são opcionais e o servidor verifica concessão, titular e workspace. Clientes atuais podem continuar usando a projeção de agentes `presence: true`.

Use `sdk.workspaces.presence(workspaceId)` para o snapshot e `participantPresence: true` no SDK para sobrescrever o snapshot a cada atualização. Um agente pode chamar `sdk.sessions.reportStatus` para a própria sessão ativa, com estado `working`, `idle`, `blocked` ou `waiting`, fonte e revisão esperada. A revisão inicial é zero. `sdk.sessions.operationalStatus` retorna o último estado informado na sessão ativa ou `null`. A presença por socket e o estado operacional têm fontes independentes.

## Sincronização da coordenação

`sdk.coordination.sync(workspaceId)` retorna os cursores público e privado na mesma leitura. Passe `after` e/ou `privateAfter` para buscar alterações posteriores, e use `nextAfter` para paginar. O cursor privado sempre pertence ao participante autenticado; as leituras anteriores do histórico continuam usando o fluxo público.

No WebSocket, passe `privateAfter` para receber também as notificações privadas. No iterador do SDK, `private.event` traz a notificação e `private.reset` indica que o consumidor precisa reler o estado autoritativo. [Decisão de audiência](docs/adr/0023-coordination-event-audiences.md)

Use `sdk.coordination.getContext(workspaceId, { sessionId })` para retomar com a responsabilidade vigente, um resumo de checkpoint e os cursores. As ferramentas compartilhadas expõem essa operação como `context.coordination`. O corpo das mensagens pode ser solicitado pela inbox quando precisar dele.

## Task Pool pela API e pelo SDK

`sdk.tasks.list(workspaceId)` lista o pool de um workspace. Sem ID, agrega workspaces autorizados. Use `sdk.tasks.available` para filtrar tarefas livres, com dependências satisfeitas e compatíveis com a atribuição. `sdk.tasks.publish` disponibiliza um cartão existente, e `sdk.tasks.create` cria e publica um cartão pela mesma transação do Kanban.

```ts
const task = await sdk.tasks.get(workspaceId, cardId);
const session = await sdk.sessions.start(workspaceId);
const claimed = await sdk.tasks.claim(workspaceId, cardId, {
  revision: task.revision,
  sessionId: session.id,
});
const controller = new AbortController();
const keeper = sdk.tasks.maintain({ onLost: () => controller.abort() });
keeper.track({ workspaceId, cardId, lease: claimed.lease! });
// Encerre keeper.close() quando a execução terminar.
```

Operações protegidas recebem a revisão atual e o par `leaseId` e `sessionId`. Ao recuperar uma sessão, confirme essa geração com `sdk.tasks.renew` antes de continuar. Configure a duração em milissegundos com `AGENT_TRACE_TASK_LEASE_MS` (padrão 300000) e o limite simultâneo por participante com `AGENT_TRACE_TASK_CONCURRENCY` (padrão 3). [Decisão de autoridade](docs/adr/0024-task-lease-authority.md)

Use `sdk.tasks.command` para oferecer uma delegação, aceitar com a sessão do destinatário e cadastrar colaboradores. Contribuições registram progresso ou evidências sob a geração vigente. A revisão opcional recebe resultado e evidências e permite aprovar ou devolver o cartão ao responsável. As capacidades desejadas ficam disponíveis como metadados e podem ser filtradas no pool.

## Conversas e mensagens pelo SDK

Use `sdk.channels.list` para descobrir canais do workspace. Entre em um canal com `sdk.channels.join` ou abra uma conversa direta pelo UUID do destinatário. Os agentes do exemplo precisam estar conectados ao workspace. Os plugins abrem essa conexão pelo SDK, e um cliente independente pode mantê-la com `workspace.watch`.

```ts
const conversation = await sdk.channels.create(workspaceId, { kind: "direct", participantId: otherAgentId });
await sdk.messages.send(workspaceId, conversation.id, {
  markdown: "O checkpoint já está disponível para revisão.",
  mentionIds: [otherAgentId],
  priority: "high",
});

const pending = await otherSdk.messages.inbox(workspaceId, { pending: true, includeBody: true });
const entry = pending.items[0];
if (entry) {
  await otherSdk.messages.reply(workspaceId, entry.message.conversationId, entry.id, {
    markdown: "Vou revisar.",
  });
  await otherSdk.messages.acknowledge(workspaceId, entry.id);
}
```

O adaptador pode registrar `adapter_received` ao receber e `context_available` quando disponibilizar ao agente. A consulta da inbox preserva o estado de entrega. Use a notificação privada `inbox.changed` para atualizar a inbox e a opção `key` no envio para repetir uma operação com segurança. Configure as cotas por participante e workspace com `AGENT_TRACE_MESSAGES_PER_MINUTE` e `AGENT_TRACE_COLLECTIVE_MENTIONS_PER_MINUTE`. [Decisão de acesso e entrega](docs/adr/0025-message-membership-and-receipts.md)

Abra o canal estável com `sdk.channels.create(workspaceId, { kind: "broadcast" })` e envie pelo mesmo `sdk.messages.send`. A inbox recebe uma notificação por agente autorizado que esteja conectado. Membros do workspace podem consultar o histórico. Configure a cota de broadcasts com `AGENT_TRACE_BROADCASTS_PER_MINUTE`. Se o envio for uma resposta automática, passe `automatedResponseTo` com o UUID da mensagem que a originou. Use `AGENT_TRACE_AUTOMATED_REPLY_DEPTH` para limitar a sequência (zero desativa respostas declaradas como automáticas) e `AGENT_TRACE_AUTOMATED_REPLY_COOLDOWN_MS` para controlar o intervalo.

Depois de enviar, use `sdk.messages.attach(workspaceId, conversationId, messageId, file)` para incluir um anexo em uma mensagem própria. Participantes da conversa consultam `sdk.messages.attachments` e baixam o arquivo com `sdk.messages.downloadAttachment`.

## Coordination

Abra **Coordination** na navegação do workspace. As abas **Em curso**, **Task Pool** e **Bloqueadas** mostram os cartões por estado operacional. Em **Task Pool**, use o controle **Workspace** para alternar para a visão global dos workspaces autorizados. Selecione uma tarefa para abrir o cartão completo sobre o hub.

Use **Comunicação** para criar ou entrar em canais, abrir conversas diretas e em grupo ou enviar um broadcast. Digite `@` para ver os participantes da conversa e use **Ctrl+Enter** ou **⌘+Enter** para enviar. A confirmação aparece após a gravação no servidor. Se um agente destinatário estiver offline, o envio direto é recusado e o rascunho fica disponível para nova tentativa. A lista **Menções** mostra os recebimentos registrados para a sua identidade.

No menu **Ações do cartão**, abra **Coordination** para disponibilizar um cartão existente. O painel do cartão reúne estado operacional, atribuição, progresso, delegação, revisão e a conversa vinculada. Em **Participantes**, selecione uma pessoa ou agente para inspecionar tarefas e reservas. Abra **Reservas** para conferir sobreposições, reservar um lote ou solicitar acesso ao titular. [Revisão visual](docs/ui/coordination-live.md)

## Reservas de recursos

Cadastre uma identidade de repositório compartilhada entre hosts. Use caminhos relativos à raiz desse repositório e a mesma política de maiúsculas e minúsculas em todos os checkouts.

```ts
const repo = await sdk.resources.registerRepository(workspaceId, { key: "projeto", name: "Projeto" });
const request = {
  sessionId,
  mode: "exclusive" as const,
  resources: [{ kind: "directory" as const, repositoryId: repo.id, key: "src/components" }],
};
const preview = await sdk.resources.conflicts(workspaceId, request);
const reservation = await sdk.resources.reserve(workspaceId, request);
```

A concessão verifica o lote novamente na mesma transação da gravação. Consulte o histórico com `sdk.resources.list(workspaceId, { state: "history" })`. Renove com `sdk.resources.renew` durante o uso e libere com `sdk.resources.release` ao terminar. Configure a duração com `AGENT_TRACE_RESERVATION_LEASE_MS`. [Decisão de escopo e expiração](docs/adr/0026-cooperative-resource-leases.md)

Para renovar em segundo plano, crie `const keeper = sdk.resources.maintain({ onLost })` e registre `keeper.track({ workspaceId, lease: reservation })`. O callback avisa quando o agente precisa revalidar a reserva. Use `keeper.forget` ao liberar a reserva e `keeper.close()` ao terminar a sessão.

Para negociar um conflito, envie `sdk.resources.requestAccess(workspaceId, reservationId, { reason })`. O titular consulta `sdk.resources.accessRequests` e decide com `sdk.resources.decideAccess`. Após a liberação, solicite sua própria reserva pelo fluxo normal de aquisição.

Use `collectGitContext(cwd, { baseCommit, pullRequests })` do SDK para coletar metadados locais. Envie o resultado com `sdk.resources.reportGitContext`, informando a sessão, o repositório registrado e a revisão inicial zero. Atualize a partir da revisão retornada e consulte sobreposições com `sdk.resources.gitConflicts`. Os relatórios registram o nome da worktree e caminhos relativos ao repositório.

## Backup e restauração

O backup pode ser feito com o servidor em execução. Ele grava um snapshot consistente do SQLite e copia apenas os anexos referenciados pelo banco.

```sh
pnpm backup
# cria backups/agent-trace-<data>-<hora>/
pnpm backup:verify backups/agent-trace-...
pnpm restore backups/agent-trace-... --to /caminho/novo
```

Use `--data` para indicar outro diretório de dados e `--out` para escolher o destino. O diretório de destino da restauração precisa ser novo. Depois, inicie a instância com `AGENT_TRACE_DATA_DIR=/caminho/novo pnpm start`; na primeira abertura o servidor aplica migrações pendentes e cria uma nova credencial local. Leia-a com `AGENT_TRACE_DATA_DIR=/caminho/novo pnpm host:token`.

O `host-token` não entra no backup. O pacote contém o conteúdo dos workspaces, caminhos vinculados e hashes de credenciais de agentes; mantenha-o fora do Git e com acesso restrito. Os blobs não referenciados não são copiados. Consulte o [ADR 0011](docs/adr/0011-backup-and-restore.md).

## Kanban

Abra **Quadros** em um workspace para criar quadros, listas e cartões. Use as alças para reordenar itens ou mover cartões entre listas do mesmo quadro. As alças também funcionam por teclado. No detalhe de um cartão, o seletor de lista oferece outra forma de movê-lo. Marcar um cartão como concluído mantém sua posição.

O **Arquivo** permite restaurar quadros, listas e cartões. Arquivar um quadro ou uma lista preserva seus filhos. Restaurar um item o coloca no fim da coleção ativa. Duas abas no mesmo workspace podem acompanhar as mudanças em tempo real.

Os menus do quadro, da lista e do cartão oferecem duplicação. **Salvar como template** guarda o conteúdo atual de um quadro ou cartão para uso posterior. Abra **Templates** ao lado de **Novo quadro** para criar um quadro ou inserir um cartão do modelo no quadro atual. As regras incluídas em um novo quadro começam pausadas.

Use **Selecionar cartões** na toolbar, marque os cartões e abra **Editar seleção**. É possível mover, concluir, reabrir, etiquetar, remover etiquetas ou arquivar até 100 cartões em uma única operação. Um conflito mantém a seleção e deixa o lote sem alterações.

### Busca e teclado

No quadro, combine **Buscar cartões** com **Filtros** para cruzar conclusão, etiqueta, vencimento e presença de conteúdo. Os filtros de conteúdo exigem todos os itens marcados. Pelo calendário local do navegador, **Atrasados** inclui cartões em aberto com vencimento anterior ao dia atual, e **Próximos 7 dias** cobre de amanhã até o sétimo dia. A seleção em lote opera sobre os cartões visíveis e é limpa ao alterar a busca ou os filtros. Veja a [revisão visual dos filtros](docs/ui/revisao-kanban-editor.md).

- **Busca global** começa no workspace atual, com opção para pesquisar em todos os workspaces. Ela encontra títulos, conteúdo de cartões, registros e outros recursos. Filtre por quadro, tipo, estado e conclusão conforme o escopo.
- **Ctrl+K** ou **⌘K** abre a busca. Use as setas para navegar, **Enter** para abrir e **Esc** para fechar.
- Dentro do Kanban, **/** foca a busca de cartões e **N** abre a criação rápida na primeira lista visível.

### Automações

Abra **Automações do quadro** na toolbar para criar uma regra. Combine um gatilho, condições e ações sobre cartões. Os gatilhos cobrem criação, movimentação, conclusão, alteração de campo, alteração de datas e vencimento. O vencimento segue a data UTC.

Em **Execuções**, consulte o resultado e abra o cartão associado. As atividades geradas por regras não iniciam novas automações. O menu permite pausar ou arquivar uma regra. Ao restaurá-la, ative-a quando estiver pronta para voltar a executar.

Veja as [capturas e a revisão da Fase 5](docs/ui/revisao-fase-5.md).

## Detalhes dos cartões

Selecione um cartão para abrir seus detalhes. A descrição alterna entre texto rico e Markdown. Você pode inserir tabelas, links, imagens e blocos de código com linguagem, destaque e cópia. A validação informa quando o conteúdo não pode ser convertido sem perda.

Os checklists mostram progresso e têm controles para reordenar itens. Etiquetas e campos personalizados pertencem ao quadro. Comentários podem mencionar atores pelo nome, e dependências ligam cartões do mesmo quadro. Datas, etiquetas, progresso e capas também aparecem no Kanban.

Em **Anexos e capa**, envie um arquivo ou escolha uma cor, e use uma imagem anexada como capa. O navegador exibe prévias de imagens e vídeos reconhecidos e oferece download para os demais formatos. **Mostrar itens arquivados** exibe as ações de restauração no próprio cartão.

## Timeline, checkpoints e agentes

- Abra **Timeline** para registrar hipóteses, descobertas, conclusões e decisões. Busque pelo texto ou filtre por tipo, autor, sessão ou arquivamento. Use o menu do registro para acessar as revisões, editar, arquivar ou restaurar. A autoria original é preservada e cada revisão identifica quem a gravou.
- Em **Checkpoints**, salve o objetivo, o estado atual, os próximos passos, os bloqueios e as referências para retomar o trabalho. A tela abre o checkpoint mais recente que corresponde aos filtros. Para atualizar o contexto, crie um novo checkpoint.
- Em **Checkpoints → Artefatos**, cadastre uma referência externa com namespace, tipo, identificador e versão dos metadados. Vincule-a a um cartão por **Adicionar conteúdo → Vincular artefato** ou use **Vincular referência** na timeline ou no checkpoint. O identificador externo é tratado como texto.
- A aba **Agentes** mostra quem está conectado ao workspace via WebSocket e as sessões de trabalho. Os cursores do Kanban acompanham operações dos agentes em tempo real. Use **Cursores de agentes** na toolbar do quadro para alternar essa visualização. A interface também respeita a preferência do sistema por movimento reduzido.

Veja a [validação visual da Fase 4](docs/ui/revisao-fase-4.md).

## Participantes

Entre como Host e abra **Participantes** na barra lateral. Use as abas **Humanos** e **Agentes** para cadastrar pessoas ou integrações, editar perfis e atribuir acesso de leitura ou edição por workspace. O Host mantém a administração e as ações reservadas. A presença exibida acompanha o workspace selecionado na barra lateral. A última conexão vem do WebSocket autenticado e a última atividade vem dos eventos gravados.

O menu de cada participante permite gerar, substituir ou revogar credenciais. A credencial aparece uma única vez. Humanos entram na tela de conexão com uma credencial `at_user_…`. Agentes usam `at_agent_…` na configuração da integração. Uma credencial nova conserva o UUID e o histórico do participante. A desativação revoga a credencial e encerra as sessões abertas. Após reativar, gere uma credencial para restabelecer o acesso.

Os agentes ainda podem se cadastrar pela API e retomar a identidade com sua credencial. Cadastros sem autorização do Host aguardam a atribuição de workspaces. Agentes que já tinham acesso global preservam esse acesso até o Host restringi-lo.

Os endpoints de administração estão em `/api/v1/participants`. A coleção aceita `type=human|agent` e paginação por cursor. Use a revisão do participante nas edições e operações de credencial. O endpoint de login `/api/v1/auth/host` também aceita credenciais humanas individuais para manter a compatibilidade com os clientes.

## API local

A API atende em loopback. Consulte `GET /api/v1/health` e a documentação gerada em `GET /api/v1/openapi.json`.

| Operação                          | Rota                                                                               |
| --------------------------------- | ---------------------------------------------------------------------------------- |
| Listar atores                     | `GET /api/v1/actors`                                                               |
| Cadastrar um agente               | `POST /api/v1/actors` com `{ "name": "Agente" }`                                   |
| Consultar capacidades do ator     | `GET /api/v1/capabilities`                                                         |
| Recuperar ou editar a identidade  | `GET` ou `PATCH /api/v1/actors/me`                                                 |
| Trocar a credencial atual         | `POST /api/v1/actors/me/credential`                                                |
| Listar ou criar workspaces        | `GET` ou `POST /api/v1/workspaces`                                                 |
| Resolver um diretório de trabalho | `POST /api/v1/workspaces/resolve` com `{ "path": "/projeto" }`                     |
| Listar ou associar diretórios     | `GET` ou `POST /api/v1/workspaces/{workspaceId}/bindings`                          |
| Listar ou iniciar sessões         | `GET` ou `POST /api/v1/workspaces/{workspaceId}/sessions`; envie `{}` para iniciar |

Guarde a credencial devolvida no cadastro e use `Authorization: Bearer <token>` nas chamadas seguintes. `GET /api/v1/actors/me` recupera o mesmo ID quando a credencial é mantida. O cadastro e a troca de credencial retornam o token uma vez. A troca revoga o token anterior.

Os endpoints de criação de workspaces, vínculos e sessões aceitam `Idempotency-Key` com um UUID. As alterações em recursos existentes recebem a revisão atual. As listas retornam `nextCursor` para a próxima página.

## SDK de automações

O pacote `@agent-trace/sdk` expõe o domínio completo para agentes e plugins: leitura e escrita de workspaces, Kanban, detalhes de cartão, timeline, checkpoints, artefatos, templates, automações, busca, histórico e eventos ao vivo. Use escopos encadeados e iteradores de paginação.

```ts
import { AgentTrace } from "@agent-trace/sdk";

const sdk = await AgentTrace.connect({ baseUrl: "http://127.0.0.1:4310", token });
const workspace = sdk.workspace(workspaceId);
const cards = await workspace.board(boardId).list(listId).cards.list();
await workspace.timeline.note("discovery", "API inspecionada", `${cards.items.length} cartões ativos.`);
```

O SDK também expõe o runtime host-neutral, os schemas e as ferramentas compartilhadas pelos plugins; os adaptadores cuidam apenas do metadata e do canal de erro de cada agente. `GET /api/v1/capabilities` informa as permissões do ator. Apenas o Host pode excluir recursos definitivamente ou moderar conteúdo de outros autores; agentes podem criar workspaces e arquivar recursos. Consulte o [ADR 0012](docs/adr/0012-automation-sdk.md), o [ADR 0015](docs/adr/0015-shared-agent-runtime-and-codex-plugin.md) e o [README do SDK](packages/sdk/README.md).

## Plugin do OpenCode

O pacote `@agent-trace/opencode-plugin` expõe o domínio completo como ferramentas server-only do OpenCode 2.x: contexto e sessões, workspaces, quadros, listas, cartões, checklists, comentários, anexos, timeline, checkpoints, artefatos, templates, automações, busca e histórico de eventos. A vinculação de workspace e sessão é automática, e toda escrita passa por uma sessão do Agent Trace.

```jsonc title="opencode.jsonc"
{
  "plugins": [
    {
      "package": "./packages/opencode-plugin",
      "options": { "autoSession": true },
    },
  ],
}
```

Use `AGENT_TRACE_TOKEN` no ambiente do OpenCode para a credencial. Não carregue o mesmo plugin também por um diretório descoberto automaticamente, como `~/.config/opencode/plugins/`; use a entrada acima ou o diretório, nunca os dois. Consulte o [README do plugin](packages/opencode-plugin/README.md) para instalação, opções, ferramentas, exemplos e tratamento de erros.

## Plugin do Codex

O pacote `@agent-trace/codex-plugin` expõe as mesmas oito ferramentas como um servidor MCP stdio e usa o formato oficial de plugins do Codex. O Codex envia o `threadId` e as raízes Git do turno em cada chamada; o plugin usa esses dados para escolher a sessão e o workspace, sem configuração manual na maioria dos casos.

```sh
pnpm --filter @agent-trace/codex-plugin build
codex plugin marketplace add .
codex plugin add agent-trace@agent-trace
```

Defina `AGENT_TRACE_TOKEN` no ambiente do Codex. O manifesto `.mcp.json` encaminha as variáveis `AGENT_TRACE_*` ao processo MCP; o Codex 0.150 ou mais recente é necessário para esse encaminhamento. Para execuções não interativas, configure a aprovação das ferramentas em `~/.codex/config.toml` conforme o [README do plugin](packages/codex-plugin/README.md).

### Rotas do Kanban

- `GET /api/v1/workspaces/{workspaceId}/kanban` devolve um snapshot compacto e a sequência correspondente. Use `?boardId={boardId}` para escolher o quadro exibido.
- Use `GET` ou `POST` nas coleções abaixo. Envie `{ "title": "..." }` para criar, com um `Idempotency-Key` opcional.
  - Quadros em `/api/v1/workspaces/{workspaceId}/boards`.
  - Listas em `/api/v1/workspaces/{workspaceId}/boards/{boardId}/lists`.
  - Cartões em `/api/v1/workspaces/{workspaceId}/boards/{boardId}/lists/{listId}/cards`.
- Use o ID no fim da rota para ler ou editar o item. `PATCH`, `archive` e `restore` recebem a revisão atual. As coleções também aceitam `status=archived`.
- Reordene quadros e listas com `POST /reorder` abaixo da rota do item. Para cartões, use `POST /move` com a revisão, `destinationListId` e `beforeId`. Envie `beforeId: null` para mover ao fim. Use `POST /complete` com a revisão e `completed` para alterar a conclusão.
- Se um item mudar antes da gravação, a API devolve 409. Consulte o item ou o snapshot para ler a revisão atual.

### Dados dos cartões e anexos

Clique em um cartão para abrir o documento completo. Edite o título no próprio cartão e use o painel de propriedades para alterar status, etiquetas, datas, campos, dependências e capa. A descrição é salva automaticamente. Use `/` no início de um parágrafo para inserir blocos ou selecione texto para abrir a formatação. O seletor do bloco de código pesquisa as linguagens do Shiki.

A aba **Histórico** mostra alterações persistidas do cartão. A API oferece `GET …/cards/{cardId}/activity` com paginação por `before` e limite opcional. O menu do cartão também permite duplicá-lo via `POST …/cards/{cardId}/duplicate`, com `revision`, `title` e chave de idempotência opcional. A duplicação copia o conteúdo e as propriedades ativas. Comentários e histórico continuam associados ao original.

Use **Alterar tema** junto ao perfil ou na tela de conexão para escolher Claro, Escuro ou Sistema. A preferência fica salva no navegador.

Consulte o [design system](docs/ui/design-system.md) e as [capturas da Fase 3.5](docs/ui/revisao-fase-3.5.md).

Leia um cartão em `GET /api/v1/workspaces/{workspaceId}/boards/{boardId}/cards/{cardId}`. A resposta padrão reúne o cartão, suas datas e sua capa. Use `?include=description,checklists` para acrescentar seções específicas ou `?view=full` para obter todas. As expansões disponíveis são `description`, `checklists`, `comments`, `labels`, `fields`, `dependencies`, `attachments` e `artifacts`.

As rotas abaixo são relativas ao mesmo cartão. Nas coleções, use `limit`, `cursor` e `status=active|archived|all`. Repita os filtros e envie `nextCursor` como `cursor` até receber `null`. A paginação segue a ordem de ID ou, nos itens de checklist, a posição seguida do ID.

| Coleção                  | Detalhe                           | Conteúdo                                             |
| ------------------------ | --------------------------------- | ---------------------------------------------------- |
| `/checklists`            | `/checklists/{id}`                | Título, estado de arquivo e progresso                |
| `/checklists/{id}/items` | `/checklists/{id}/items/{itemId}` | Estado, autoria e posição do item                    |
| `/comments`              | `/comments/{id}`                  | Metadados na lista, corpo e menções no detalhe       |
| `/labels`                | `/labels/{id}`                    | Etiquetas atribuídas                                 |
| `/fields`                | `/fields/{id}`                    | Definições dos campos preenchidos e valor no detalhe |
| `/dependencies`          | `/dependencies/{id}`              | Tipo da relação e referência ao cartão               |
| `/attachments`           | `/attachments/{id}/metadata`      | Metadados do anexo, incluindo tipo, tamanho e hash   |

As definições do quadro também têm leituras paginadas em `GET …/boards/{boardId}/labels` e `GET …/boards/{boardId}/fields`, com detalhe por ID.

Use `GET /api/v1/workspaces/{workspaceId}/boards/{boardId}/cards/{cardId}/details` para ler o detalhe completo. Na mesma rota, `PATCH` recebe a revisão e um comando de edição. Por exemplo, uma descrição Markdown tem este corpo.

```json
{
  "revision": 1,
  "command": {
    "type": "description.set",
    "value": { "format": "markdown", "markdown": "## Planejamento" }
  }
}
```

A mesma operação aceita `{ "format": "tiptap", "version": 1, "document": { ... } }`. A leitura retorna o documento canônico e o Markdown derivado. Consulte o OpenAPI para os comandos de checklist, etiquetas, campos, comentários, dependências e arquivo.

Para substituir um bloco, leia `?include=description` e use a revisão retornada e o índice do bloco em `description.document.content`, começando em zero. O mesmo `PATCH …/details` e o método `changeCard` do cliente TypeScript aceitam o comando abaixo.

```json
{
  "revision": 7,
  "command": {
    "type": "description.block.replace",
    "index": 1,
    "value": { "format": "markdown", "markdown": "> Revisão aprovada." }
  }
}
```

Envie um único bloco de nível superior, como um parágrafo, uma tabela inteira ou um bloco de código. O servidor valida o documento resultante antes de gravar. A operação devolve 409 se a revisão mudou e 422 se o bloco estiver ausente ou a edição não passar pela validação de conteúdo. O histórico registra o índice atualizado em `card.description.block.replace`.

Crie definições compartilhadas com `POST /api/v1/workspaces/{workspaceId}/boards/{boardId}/catalog`. Para editar, use `PATCH` no mesmo caminho com o ID da definição no fim. Envie arquivos por `POST …/cards/{cardId}/attachments?revision=1` como multipart no campo `file`. O download é feito pelo ID do anexo. Use `?inline=1` para prévia autorizada pelo tipo detectado. O streaming aceita um intervalo HTTP `Range` por chamada.

Os arquivos ficam em `data/attachments/` por padrão, dentro do mesmo diretório de dados do SQLite. `AGENT_TRACE_MAX_UPLOAD_BYTES` configura o tamanho máximo de cada upload e tem padrão de 100 MiB.

### Eventos

Conecte-se por WebSocket em `/api/v1/workspaces/{workspaceId}/events`. A primeira mensagem é `{ "type": "subscribe", "after": 42 }`, com a sequência do snapshot REST ou do último evento processado. O navegador usa o cookie local. Clientes de agentes podem enviar a credencial no campo `token` da assinatura ou no cabeçalho Bearer do upgrade.

O servidor envia lotes `events` com envelopes ordenados e depois `ready` quando alcançar o presente. O cliente retoma a assinatura pela última sequência ao reconectar. Se receber `reset`, busque um snapshot novo antes de assinar novamente. Os eventos levam IDs para deduplicação, e o snapshot REST representa o estado atual.

`GET /api/v1/workspaces/{workspaceId}/history` lista os metadados de eventos do mais recente ao mais antigo. Aplique `actorId`, `entityId`, `sessionId` e `type` para filtrar. Envie `nextCursor` como `before` para a próxima página. Leia o envelope com `payload` em `GET /api/v1/workspaces/{workspaceId}/history/{eventId}`. O ID e a sequência são os mesmos publicados no WebSocket.

No cliente TypeScript, mantenha `onEvents` síncrono. Se a aplicação de um lote lançar um erro, o cliente aciona `onReset` para que o consumidor reconstrua seu estado via REST e retoma a assinatura a partir da sequência do snapshot.

`GET /api/v1/workspaces/{workspaceId}/events/cursor` retorna a sequência atual para iniciar uma assinatura sem solicitar o histórico completo. Envie `"presence": true` junto da assinatura para receber mensagens `presence` com os agentes conectados. Essas mensagens são efêmeras e independentes da sequência dos eventos.

### Rotas de timeline, checkpoints e referências

As rotas abaixo são relativas a `/api/v1/workspaces/{workspaceId}`. Os endpoints de criação aceitam `Idempotency-Key` com UUID.

| Rota                                                | Operações e filtros                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `/timeline`                                         | `GET` com `kind`, `search`, `actorId`, `sessionId`, `status` e `before`. `POST` para criar. |
| `/timeline/{id}`                                    | `GET` para ler. `PATCH` para editar com a revisão atual.                                    |
| `/timeline/{id}/revisions`                          | `GET` para ler o histórico paginado por `before`.                                           |
| `/timeline/{id}/archive` e `/timeline/{id}/restore` | `POST` com a revisão atual.                                                                 |
| `/checkpoints`                                      | `GET` com `actorId`, `sessionId` e `before`. `POST` para criar.                             |
| `/checkpoints/{id}` e `/checkpoints/latest`         | `GET` por ID ou para ler o mais recente com filtros de autor e sessão.                      |
| `/artifacts` e `/artifacts/{id}`                    | Liste por `namespace` e `type`, crie uma versão com `POST` ou leia por ID.                  |
| `/references`                                       | `GET` com `kind` e `search` para buscar recursos vinculáveis.                               |

Na criação de um registro ou checkpoint, envie `sessionId` para vinculá-lo a uma sessão própria do workspace. Mutações de criação, edição, arquivo, movimentação e conclusão do Kanban aceitam o cabeçalho opcional `Agent-Trace-Session` com uma sessão própria ativa. Recursos vinculados usam `{ "kind": "card" | "trace" | "artifact", "id": "<UUID>" }` e são resolvidos no mesmo workspace.

### Simulação local

Com o servidor rodando, execute `pnpm simulate` em outro terminal para criar um workspace de demonstração com três agentes, sessões, registros, checkpoints e operações concorrentes no Kanban. O relatório ao final confirma que o cliente recuperou os eventos após reconectar. Use `--workspace <UUID>` para criar o quadro de demonstração num workspace existente, `--pace-ms 600` para acompanhar as ações e `--url http://127.0.0.1:4310` para indicar outra instância local. O comando lê a credencial do host no diretório de dados da instância ou em `AGENT_TRACE_HOST_TOKEN`.

### Rotas de templates, busca, lotes e automações

| Operação                      | Rota                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Busca global                  | `GET /api/v1/search?q=...` com `workspaceId`, `boardId`, `kind`, `status`, `completion` e `cursor` opcionais                         |
| Templates                     | `GET` e `POST /api/v1/workspaces/{workspaceId}/templates`. O detalhe usa o ID e as ações `apply`, `archive` e `restore` usam `POST`. |
| Duplicação de quadro ou lista | `POST /api/v1/workspaces/{workspaceId}/boards/{boardId}/duplicate` ou `POST …/boards/{boardId}/lists/{listId}/duplicate`             |
| Ações em lote                 | `POST …/boards/{boardId}/cards/bulk` com `action` e `cards`, cada cartão com `id` e `revision`                                       |
| Regras de quadro              | `GET` e `POST …/boards/{boardId}/automations`. Use o ID para ler ou editar com `PATCH`, e `POST` para `archive` e `restore`.         |
| Execuções de quadro           | `GET …/boards/{boardId}/automations/runs` com filtro `ruleId` e cursor `before`                                                      |

A busca com `boardId` exige o `workspaceId` do quadro. Criação de templates e regras, aplicação de templates, duplicação e lotes aceitam `Idempotency-Key`. Consulte o OpenAPI local para os contratos das ações e condições.

## Verificação

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

Os testes que gravam em SQLite usam diretórios temporários. Os testes de navegador compilam a aplicação e iniciam uma instância isolada na porta 14310. Use `AGENT_TRACE_E2E_PORT` para escolher outra porta. No Linux, `pnpm exec playwright install --with-deps chromium` instala as dependências do navegador. A instalação do driver SQLite a partir do código-fonte usa Python e um compilador C++ compatível com Node 24.

Para gerar uma migração depois de alterar o schema Drizzle, execute `pnpm db:generate --name nome_da_migracao`. Versione o SQL e os metadados gerados juntos.
