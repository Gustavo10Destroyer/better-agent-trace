# Agent Trace 2.0

Aplicação local para organizar trabalho, conhecimento e observabilidade entre pessoas e agentes. A interface local gerencia workspaces, quadros Kanban, vínculos de diretório e sessões de trabalho. Agentes usam a mesma API com credenciais próprias.

## Desenvolvimento local

Use Node.js 24 e o pnpm 10.34.9 especificado no `package.json`. Se o pnpm ainda precisar do shim, execute `corepack enable pnpm`.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

A interface de desenvolvimento fica em `http://127.0.0.1:5173`. A variável de ambiente `AGENT_TRACE_WEB_PORT` permite usar outra porta. O Vite encaminha as consultas à API local na porta 4310. A variável `AGENT_TRACE_PORT` altera a porta do Fastify e o destino do proxy.

Para executar a versão compilada, faça o build e inicie o servidor. A interface passa a ser servida pelo Fastify em `http://127.0.0.1:4310` por padrão.

```sh
pnpm build
pnpm start
```

## Acesso e dados locais

Com o servidor rodando, execute `pnpm host:token` em outro terminal e cole a credencial na tela de conexão. O navegador recebe um cookie HttpOnly. Use a mesma variável `AGENT_TRACE_DATA_DIR` nos dois terminais caso tenha configurado um diretório de dados alternativo.

O servidor cria `data/agent-trace.sqlite` e `data/host-token` por padrão e aplica as migrações ao iniciar. A pasta `data/` está ignorada pelo Git. Use um caminho absoluto em `AGENT_TRACE_DATA_DIR` para mudar o destino. Se for descartar os dados de desenvolvimento, encerre o processo antes de remover a pasta correspondente.

No painel, crie um workspace, vincule um caminho absoluto e use **Localizar por diretório** para encontrar o vínculo exato ou o ancestral mais próximo. Arquivar um workspace encerra as sessões ativas e preserva seu histórico. Para transferir um caminho, arquive o vínculo existente e crie outro no workspace de destino.

## Kanban

Abra **Quadros** em um workspace para criar quadros, listas e cartões. Use as alças para reordenar itens ou mover cartões entre listas do mesmo quadro. As alças também funcionam por teclado. No detalhe de um cartão, o seletor de lista oferece outra forma de movê-lo. Marcar um cartão como concluído mantém sua posição.

O **Arquivo** permite restaurar quadros, listas e cartões. Arquivar um quadro ou uma lista preserva seus filhos. Restaurar um item o coloca no fim da coleção ativa. Duas abas no mesmo workspace podem acompanhar as mudanças em tempo real.

## API local

A API atende em loopback. Consulte `GET /api/v1/health` e a documentação gerada em `GET /api/v1/openapi.json`.

| Operação                          | Rota                                                                               |
| --------------------------------- | ---------------------------------------------------------------------------------- |
| Listar atores                     | `GET /api/v1/actors`                                                               |
| Cadastrar um agente               | `POST /api/v1/actors` com `{ "name": "Agente" }`                                   |
| Recuperar ou editar a identidade  | `GET` ou `PATCH /api/v1/actors/me`                                                 |
| Trocar a credencial atual         | `POST /api/v1/actors/me/credential`                                                |
| Listar ou criar workspaces        | `GET` ou `POST /api/v1/workspaces`                                                 |
| Resolver um diretório de trabalho | `POST /api/v1/workspaces/resolve` com `{ "path": "/projeto" }`                     |
| Listar ou associar diretórios     | `GET` ou `POST /api/v1/workspaces/{workspaceId}/bindings`                          |
| Listar ou iniciar sessões         | `GET` ou `POST /api/v1/workspaces/{workspaceId}/sessions`; envie `{}` para iniciar |

Guarde a credencial devolvida no cadastro e use `Authorization: Bearer <token>` nas chamadas seguintes. `GET /api/v1/actors/me` recupera o mesmo ID quando a credencial é mantida. O cadastro e a troca de credencial retornam o token uma vez. A troca revoga o token anterior.

Os endpoints de criação de workspaces, vínculos e sessões aceitam `Idempotency-Key` com um UUID. As alterações em recursos existentes recebem a revisão atual. As listas retornam `nextCursor` para a próxima página.

### Rotas do Kanban

- `GET /api/v1/workspaces/{workspaceId}/kanban` devolve um snapshot compacto e a sequência correspondente. Use `?boardId={boardId}` para escolher o quadro exibido.
- Use `GET` ou `POST` nas coleções abaixo. Envie `{ "title": "..." }` para criar, com um `Idempotency-Key` opcional.
  - Quadros em `/api/v1/workspaces/{workspaceId}/boards`.
  - Listas em `/api/v1/workspaces/{workspaceId}/boards/{boardId}/lists`.
  - Cartões em `/api/v1/workspaces/{workspaceId}/boards/{boardId}/lists/{listId}/cards`.
- Use o ID no fim da rota para ler ou editar o item. `PATCH`, `archive` e `restore` recebem a revisão atual. As coleções também aceitam `status=archived`.
- Reordene quadros e listas com `POST /reorder` abaixo da rota do item. Para cartões, use `POST /move` com a revisão, `destinationListId` e `beforeId`. Envie `beforeId: null` para mover ao fim. Use `POST /complete` com a revisão e `completed` para alterar a conclusão.
- Se um item mudar antes da gravação, a API devolve 409. Consulte o item ou o snapshot para ler a revisão atual.

### Eventos

Conecte-se por WebSocket em `/api/v1/workspaces/{workspaceId}/events`. A primeira mensagem é `{ "type": "subscribe", "after": 42 }`, com a sequência do snapshot REST ou do último evento processado. O navegador usa o cookie local. Clientes de agentes podem enviar a credencial no campo `token` da assinatura ou no cabeçalho Bearer do upgrade.

O servidor envia lotes `events` com envelopes ordenados e depois `ready` quando alcançar o presente. O cliente retoma a assinatura pela última sequência ao reconectar. Se receber `reset`, busque um snapshot novo antes de assinar novamente. Os eventos levam IDs para deduplicação, e o snapshot REST representa o estado atual.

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

A Fase 3 cobre o editor de cartões, checklists, etiquetas, capas, datas, comentários, campos, dependências e anexos.
