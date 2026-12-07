# Coordination na aplicação

A seção **Coordination** usa a navegação e as superfícies da aplicação. Tarefas ocupam a coluna principal e a comunicação pode expandir ao lado. Em telas estreitas, as seções aparecem em sequência e o atalho **Conversas** leva ao painel. As abas do workspace ficam disponíveis também no celular.

O Chromium verificou a recusa de envio para um agente offline, a preservação do rascunho e a renderização ao vivo da resposta do SDK depois de o agente conectar. O cenário interrompe a primeira resposta HTTP depois de o servidor gravar, repete a tentativa pela interface e confirma que existe um único recebimento. Os outros cenários verificam uma menção coletiva entregue aos dois agentes conectados e a abertura do cartão completo após a criação de uma tarefa no Kanban.

Os testes também percorrem assunção, início, bloqueio, retomada e conclusão no cartão. O inspetor atribui uma tarefa ao agente selecionado. O painel de reservas acompanha uma decisão de acesso enviada pelo SDK e permite reservar o recurso após a liberação.

| Cenário                                               | Captura                                                                            |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Conversa direta e thread, desktop claro               | [Abrir captura](screenshots/coordination-live/coordination-chat-light.png)         |
| Conversa direta e código destacado, celular escuro    | [Abrir captura](screenshots/coordination-live/coordination-chat-mobile-dark.png)   |
| Workspace com tarefas e participantes, desktop escuro | [Abrir captura](screenshots/coordination-live/coordination-dense-desktop-dark.png) |
| Navegação do workspace e tarefas, celular claro       | [Abrir captura](screenshots/coordination-live/coordination-dense-mobile-light.png) |

Para reproduzir, execute `AGENT_TRACE_COORDINATION_VISUAL_DIR=/caminho/para/capturas pnpm test:e2e coordination.spec.ts`. A suíte usa a aplicação compilada e um banco temporário.
