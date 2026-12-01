# Revisão da seção 6 do plano principal

A revisão usou a aplicação compilada, Chromium e SQLite temporário. O quadro de lançamento tem 34 cartões em quatro listas. O cartão principal inclui uma descrição longa, TypeScript, Python, tabela, duas checklists, campos, etiquetas, datas, anexos, comentários e dependências. O quadro Pesquisa tem três listas e um cartão.

## Capturas

| Cenário                               | O que foi inspecionado                                                                                                                                                        | Captura                                                           |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Quadro denso, 1440 × 980, claro       | Um filtro de conclusão mantém 29 cartões visíveis. O botão mostra a quantidade de filtros ativos, e o cabeçalho mostra o recorte do total.                                    | [Filtros abertos](screenshots/23-filtros-kanban.png)              |
| Filtros combinados, 1440 × 980, claro | Anexos e pendências reduzem o quadro a um cartão. As listas restantes conservam a posição, e o foco volta ao botão Filtros quando o menu fecha por Escape.                    | [Resultado filtrado](screenshots/24-resultado-filtros-kanban.png) |
| Quadro esparso, 390 × 844, escuro     | Busca e filtros permanecem utilizáveis em conjunto. A busca tem uma linha inteira, o painel cabe na tela, e o contador distingue a ausência de resultados de um quadro vazio. | [Filtros no celular](screenshots/25-filtros-mobile-escuro.png)    |

## Verificação funcional

Instalação pelo lockfile, build, checagem de tipos, lint, formatação, 59 testes Vitest e 19 cenários Chromium passaram.

- Os filtros cruzam texto, conclusão, etiqueta, vencimento e conteúdo. O Chromium verificou os limites dos próximos sete dias, a exclusão de cartões concluídos dos atrasados e a aplicação de um lote somente aos resultados visíveis.
- A API substitui um bloco da descrição na revisão solicitada. O teste de integração verifica que os demais blocos permanecem íntegros, que tentativas inválidas preservam a revisão e que repetir a mesma operação com a chave de idempotência gera um único evento.
- A revisão incluiu o round-trip Markdown ↔ Tiptap, a edição de um bloco por outro cliente durante o autosave, o tratamento de conflitos, a cópia de código, as checklists e o vídeo com busca por posição. O fluxo em `pnpm dev` também confirmou a atualização do editor após uma mudança recebida por WebSocket.

## Reprodução

```sh
AGENT_TRACE_VISUAL_DIR=/tmp/agent-trace-visual-kanban-editor \
  pnpm test:e2e visual.spec.ts
```
