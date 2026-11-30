# Agent Trace 2.0

Aplicação local para organizar trabalho, conhecimento e observabilidade entre pessoas e agentes. A Fase 0 entrega uma interface de status que consulta a API local, contratos compartilhados e uma prova de compatibilidade entre Markdown e Tiptap.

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

A API oferece `GET /api/v1/health` e a especificação gerada em `GET /api/v1/openapi.json`.

## Verificação

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

No Linux, use `pnpm exec playwright install --with-deps chromium` se ainda precisar das dependências do navegador. Os testes de navegador compilam a aplicação e executam uma instância isolada na porta 14310.

A próxima fase cobre SQLite, migrações, atores, sessões, workspaces, associações por diretório e o shell da aplicação.
