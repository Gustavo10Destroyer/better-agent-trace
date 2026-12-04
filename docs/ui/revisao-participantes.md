# Revisão de participantes

O Chromium abriu a aplicação compilada com SQLite temporário. Os dados de teste incluíram dois workspaces, uma pessoa com acesso de leitura, um agente com acesso de edição e uma lista densa de agentes.

- O cadastro combina perfil, responsável e permissões por workspace. [Cadastro de agente](screenshots/28-cadastro-participante.png)
- No celular, os metadados e as datas ficam abaixo do nome. O indicador de conexão acompanha o WebSocket autenticado do workspace. [Tema escuro em 390 × 844](screenshots/29-participantes-mobile-escuro.png)
- No desktop, os estados e as datas ficam alinhados em uma coluna nas listas longas. [Lista de agentes](screenshots/30-participantes-desktop.png)

O cenário automatizado confirmou que uma usuária de leitura vê apenas o workspace concedido e que a revogação de uma credencial derruba a conexão do agente sem recarregar a página. Testes de integração verificaram autorização, recuperação da identidade, reemissão de credenciais e encerramento de sessões.

A migração `0006 → 0007` em SQLite preservou os UUIDs e as credenciais existentes. A instalação pelo lockfile, build, tipos, lint, formatação, 94 testes Vitest e 23 cenários Chromium passaram. A tela também foi aberta em `pnpm dev`.

```sh
AGENT_TRACE_PARTICIPANTS_VISUAL_DIR=/tmp/trace-visual-participantes \
  pnpm test:e2e participants.spec.ts
```
