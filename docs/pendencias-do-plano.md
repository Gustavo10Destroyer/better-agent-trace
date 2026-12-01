# Pendências do Agent Trace

## Itens da Fase 6

- [x] **Backup e restauração.** O procedimento `pnpm backup` grava um snapshot online do SQLite e copia apenas os blobs de anexos referenciados, com manifesto versionado e checksums. `pnpm backup:verify` valida integridade, migrações e referências; `pnpm restore <backup> --to <novo-diretório>` restaura em um diretório isolado. Validado em 1 de dezembro de 2026 com a suíte completa, uma instância de código-fonte e uma instância compilada: quadro, cartão, descrição, sequência de eventos e bytes do anexo reabriram corretamente. A restauração gera uma nova credencial local. Consulte o [README](../README.md#backup-e-restauração) e o [ADR 0011](adr/0011-backup-and-restore.md).
- [ ] **Desempenho em escala.** Medir tamanho das respostas compactas e completas, latência, fluidez e memória em quadros grandes e durante rajadas de eventos. Registrar o cenário e os resultados de referência, corrigir os gargalos demonstrados e avaliar virtualização se as medições a justificarem.
- [ ] **Acessibilidade.** Revisar os fluxos principais de ponta a ponta em desktop e celular. Verificar teclado, ordem e retorno de foco, nomes acessíveis, leitores de tela, contraste nos dois temas e movimento reduzido. Corrigir os problemas encontrados e registrar a validação.

## Base existente

- Kanban sincronizado, filtros e busca, editor Markdown e Tiptap, anexos, templates, ações em lote e automações.
- Timeline com quatro tipos definidos em código, filtros, revisões e arquivamento, além de checkpoints, artefatos versionados e cursores de agentes.
- Temas claro, escuro e sistema, com verificações de foco, contraste e movimento reduzido em fluxos específicos. A suíte atual tem 61 testes Vitest e 19 cenários Chromium definidos; o cenário visual completo roda quando `AGENT_TRACE_VISUAL_DIR` é informado. [Revisão visual](ui/revisao-fase-3.5.md) · [Revisão do Kanban e editor](ui/revisao-kanban-editor.md)
