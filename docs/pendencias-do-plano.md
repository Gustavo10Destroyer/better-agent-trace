# Pendências do Agent Trace

## O que falta

- [ ] **Backup e restauração.** Criar um procedimento que preserve o SQLite e os arquivos de anexos em um mesmo ponto de recuperação. Testar a restauração em um diretório isolado, confirmar que os dados e os anexos reabrem corretamente e documentar o procedimento.
- [ ] **Desempenho em escala.** Medir tamanho das respostas compactas e completas, latência, fluidez e memória em quadros grandes e durante rajadas de eventos. Registrar o cenário e os resultados de referência, corrigir os gargalos demonstrados e avaliar virtualização se as medições a justificarem.
- [ ] **Acessibilidade.** Revisar os fluxos principais de ponta a ponta em desktop e celular. Verificar teclado, ordem e retorno de foco, nomes acessíveis, leitores de tela, contraste nos dois temas e movimento reduzido. Corrigir os problemas encontrados e registrar a validação.

## Base existente

- Kanban sincronizado, filtros e busca, editor Markdown e Tiptap, anexos, templates, ações em lote e automações.
- Timeline com quatro tipos definidos em código, filtros, revisões e arquivamento, além de checkpoints, artefatos versionados e cursores de agentes.
- Temas claro, escuro e sistema, com verificações de foco, contraste e movimento reduzido em fluxos específicos. A auditoria confirmou 59 testes Vitest e 19 cenários Chromium. [Revisão visual](ui/revisao-fase-3.5.md) · [Revisão do Kanban e editor](ui/revisao-kanban-editor.md)
