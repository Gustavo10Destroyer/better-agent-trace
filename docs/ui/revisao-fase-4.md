# Revisão da Fase 4

As capturas foram feitas no Chromium com a aplicação compilada, a API local e SQLite temporário. Os cenários usam dados sintéticos. A regressão visual também abre três quadros e um Kanban com 34 cartões em quatro listas.

## Capturas

| Tela        | O que foi inspecionado                                                                                                  | Captura                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Timeline    | As quatro categorias, busca e filtros em uma linha e detalhe com a revisão anterior visível.                            | [Timeline e revisões](screenshots/12-timeline.png)                         |
| Checkpoints | O mais recente selecionado e os anteriores acessíveis na mesma lista. O vínculo abre o registro relacionado.            | [Checkpoint de retomada](screenshots/13-checkpoints.png)                   |
| Agentes     | Dois agentes conectados, sessões identificadas e ação para abrir seus registros. A presença é indicada por texto e cor. | [Agentes no tema escuro](screenshots/14-agentes-escuro.png)                |
| Kanban      | O cursor identifica quem criou o cartão e aponta para o alvo. A toolbar mantém à vista o controle de cursores.          | [Cursor de Iara no quadro](screenshots/15-cursor-agente.png)               |
| Celular     | Navegação do workspace completa em 390 × 844, filtros reorganizados e estado vazio após filtrar por autor.              | [Timeline móvel no tema escuro](screenshots/16-timeline-mobile-escuro.png) |
| Artefato    | O cartão abre a versão selecionada. O detalhe apresenta o identificador externo e os metadados.                         | [Detalhes do artefato vinculado](screenshots/17-artefato-vinculado.png)    |

A inspeção levou a uma toolbar de filtros mais baixa no desktop e à compactação das abas em telas estreitas. No cartão, a seção de artefatos aparece quando existe um vínculo ou quando se escolhe **Adicionar conteúdo → Vincular artefato**.

## Verificação funcional

- A suíte Vitest executou 50 testes, incluindo persistência após reinício, revisões, idempotência, paginação, escopo e referências versionadas. A geração de migrações confirmou que o esquema está atualizado.
- A suíte Chromium executou 15 cenários, incluindo o fluxo de referências, o isolamento da presença entre workspaces, reconexão, movimento reduzido e o controle que desliga cursores. A regressão de checklist verificou foco, texto e opacidade do botão **Adicionar conteúdo** durante a gravação.
- A migração de um banco da Fase 3.5 preservou o cartão existente, sua descrição Markdown e a sequência de eventos. Após a atualização, a API registrou uma nova entrada com referência ao cartão.
- Em `pnpm dev`, o Chromium conectou pelo Vite e recebeu uma alteração da timeline via WebSocket.
- Em uma instância compilada isolada, `pnpm simulate` criou três agentes, movimentou e concluiu três cartões e gravou três registros e três checkpoints. A reconexão recuperou 18 eventos.

## Reprodução

```sh
AGENT_TRACE_PHASE4_VISUAL_DIR=/tmp/agent-trace-visual-fase-4 \
  pnpm test:e2e knowledge.spec.ts
```

Para incluir a revisão visual do Kanban denso na suíte completa, rode `AGENT_TRACE_VISUAL_DIR=/tmp/agent-trace-visual pnpm test:e2e`. O runner cria e descarta seu próprio diretório de dados.
