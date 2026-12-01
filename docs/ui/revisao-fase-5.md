# Revisão da Fase 5

As capturas foram feitas no Chromium com a aplicação compilada, a API local e SQLite temporário. Os cenários usam dados sintéticos. A regressão visual também percorre um quadro representativo com 34 cartões.

## Capturas

| Fluxo                  | O que foi inspecionado                                                                      | Captura                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Templates              | Criação de cartão escolhendo título e lista no quadro atual.                                | [Biblioteca no tema escuro](screenshots/18-templates-escuro.png)   |
| Ações em lote          | Cartões marcados, contador visível e confirmação do destino para os dois itens.             | [Seleção e movimentação](screenshots/19-acoes-em-lote.png)         |
| Busca global           | Entrada acessível por teclado, filtros e resultados que mostram seu tipo e escopo.          | [Busca no tema claro](screenshots/20-busca-global.png)             |
| Regras de automação    | Editor com gatilho, condição e ação, sem ocupar uma coluna vazia quando é a primeira regra. | [Editor de regra](screenshots/21-editor-automacao.png)             |
| Histórico da automação | Resultado, horário e acesso ao cartão em uma tela de 390 × 844.                             | [Execuções no celular](screenshots/22-execucoes-mobile-escuro.png) |

A revisão corrigiu a sobreposição da área clicável do cartão à caixa de seleção. O campo da busca fica na altura dos demais controles. Em telas estreitas, o nome da regra e o horário ficam em uma linha dedicada, acima da ação que abre o cartão.

## Verificação funcional

- Templates reproduzem o conteúdo do momento em que foram salvos. A duplicação remapeia listas, dependências, catálogo e regras. Os anexos copiáveis abrem pelo novo cartão.
- Lotes rejeitam revisões desatualizadas, IDs duplicados e destinos fora do quadro. A repetição da mesma solicitação devolve o resultado registrado e preserva a ordem.
- A busca encontra acentos, frases que atravessam formatação, descrições e resultados de outro workspace. A navegação por teclado abre o recurso encontrado.
- Automações recuperam eventos após reinício, evitam execuções duplicadas e registram falhas. Uma regra com segunda ação inválida reverte a primeira. O histórico continua acessível ao pausar ou arquivar a regra.
- O clone limpo passou em 55 testes Vitest e 18 cenários Chromium, além da instalação pelo lockfile, build, tipos, lint e formatação. A migração de um banco da Fase 4 preservou cartões, Markdown, timeline, checkpoints e sequência de eventos. A busca e a movimentação por automação também foram verificadas em `pnpm dev`.

## Reprodução

```sh
AGENT_TRACE_PHASE5_VISUAL_DIR=/tmp/agent-trace-visual-fase-5 \
  pnpm test:e2e phase-five.spec.ts
```

Para incluir a regressão visual do Kanban denso na suíte completa, execute `AGENT_TRACE_VISUAL_DIR=/tmp/agent-trace-visual pnpm test:e2e`. O runner cria e descarta seu diretório de dados.
