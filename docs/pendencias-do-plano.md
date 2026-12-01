# Pendências do Agent Trace

## Itens da Fase 6

- [x] **Backup e restauração.** O procedimento `pnpm backup` grava um snapshot online do SQLite e copia apenas os blobs de anexos referenciados, com manifesto versionado e checksums. `pnpm backup:verify` valida integridade, migrações e referências; `pnpm restore <backup> --to <novo-diretório>` restaura em um diretório isolado. Validado em 1 de dezembro de 2026 com a suíte completa, uma instância de código-fonte e uma instância compilada: quadro, cartão, descrição, sequência de eventos e bytes do anexo reabriram corretamente. A restauração gera uma nova credencial local. Consulte o [README](../README.md#backup-e-restauração) e o [ADR 0011](adr/0011-backup-and-restore.md).
- [x] **Desempenho em escala.** O cenário de referência com 2.200 cartões em quatro listas mediu payloads compactos e completos, latência, abertura, filtro, rolagem, memória e rajadas de 600 eventos. O replay do WebSocket passou a drenar o backlog em lotes imediatos (2,5 s para 2.695 eventos → 133 ms) e os cartões ganharam memorização, separação do dnd-kit durante o filtro e contenção de pintura. Antes/depois: filtro de 1.200 resultados caiu de 1,26 s para 0,94 s com CPU normal e de 5,4 s para 3,3 s com CPU 4×; heap filtrado de 111 para 86 MiB. A virtualização foi avaliada e adiada porque a windowização quebra a medição de drop, o auto-scroll e a reordenação por teclado do dnd-kit; o residual está documentado. Consulte a [revisão de desempenho](ui/revisao-desempenho.md).
- [ ] **Acessibilidade.** Revisar os fluxos principais de ponta a ponta em desktop e celular. Verificar teclado, ordem e retorno de foco, nomes acessíveis, leitores de tela, contraste nos dois temas e movimento reduzido. Corrigir os problemas encontrados e registrar a validação.

## Base existente

- Kanban sincronizado, filtros e busca, editor Markdown e Tiptap, anexos, templates, ações em lote e automações.
- Timeline com quatro tipos definidos em código, filtros, revisões e arquivamento, além de checkpoints, artefatos versionados e cursores de agentes.
- Temas claro, escuro e sistema, com verificações de foco, contraste e movimento reduzido em fluxos específicos. A suíte atual tem 62 testes Vitest e 19 cenários Chromium definidos; o cenário visual completo roda quando `AGENT_TRACE_VISUAL_DIR` é informado. [Revisão visual](ui/revisao-fase-3.5.md) · [Revisão do Kanban e editor](ui/revisao-kanban-editor.md)
