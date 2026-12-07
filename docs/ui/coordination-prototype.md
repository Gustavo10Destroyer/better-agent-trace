# Coordination Hub — protótipo C0

A proposta coloca tarefas e participantes à esquerda, com conversas e menções disponíveis ao lado. O painel de conversa expande no desktop. No celular, conteúdo e conversas ficam empilhados, com acesso direto a **Conversas** no topo. Inspeções abrem por cima do hub e devolvem o foco ao controle de origem ao fechar.

## Abrir o protótipo

O protótipo usa dados de exemplo em memória. O Vite serve essa página de desenvolvimento separadamente e as ações da demonstração reiniciam ao recarregar. A aparência usa o seletor e os tokens do Agent Trace.

```sh
pnpm --filter @agent-trace/web dev --port 15437
```

Abra [Coordination no Vite](http://127.0.0.1:15437/prototypes/coordination/). A mesma página tem variantes [esparsa](http://127.0.0.1:15437/prototypes/coordination/?sample=empty) e [densa](http://127.0.0.1:15437/prototypes/coordination/?sample=dense). A instância do servidor Agent Trace pode ficar parada durante a revisão.

## Fluxos para avaliar

1. Na visão **Em curso**, abra **Validar a sessão após reconexão**, inspecione o último checkpoint e volte com Escape. Use **Bloqueadas** para localizar o cartão do conflito.
2. Abra **Task Pool** e altere de **Atlas** para **Todos os workspaces**. Busque um cartão ou crie uma tarefa e experimente assumi-la. O fluxo de atribuição também está no menu da linha do participante.
3. Inspecione o aviso de conflito e abra a comunicação com quem reservou o recurso. Inspecione **Noah** para ver integração, host, estado, tarefa e reserva.
4. Expanda a comunicação. Em **#coordenação**, digite `@No` e selecione Noah com Enter. Envie uma mensagem, abra a thread de um cartão e responda. Use **Menções** para conferir a mensagem dirigida a Rafa e o contador.
5. Em tela estreita, use **Conversas** para chegar ao composer. Alterne entre **Sistema**, **Claro** e **Escuro** no seletor de aparência.

O painel de cartão demonstra a hierarquia da inspeção. Na C5 ele abre o documento existente, com propriedades operacionais próximas do conteúdo. Persistência, regras de autorização, entrega de mensagens, estados de adaptador, eventos e concorrência entram nas fases do [plano](../../COORDINATION_PLAN.md).

## Capturas em Chromium

| Visão                                                    | Captura                                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------- |
| Hub, tema claro em 1440 × 900                            | [Visão geral](screenshots/coordination/01-desktop-claro.png)              |
| Pool com mais de um workspace                            | [Task Pool global](screenshots/coordination/02-task-pool-global.png)      |
| Estados e recursos de um participante                    | [Inspeção de Noah](screenshots/coordination/03-inspecao-participante.png) |
| Comunicação expandida e autocomplete de menções          | [Composer com menções](screenshots/coordination/04-mencoes.png)           |
| Hub, tema escuro em 1440 × 900                           | [Visão geral no escuro](screenshots/coordination/05-desktop-escuro.png)   |
| Navegação e comunicação empilhadas em 390 px             | [Celular no escuro](screenshots/coordination/06-celular-escuro.png)       |
| Workspace com um participante e sem tarefas ou mensagens | [Estado vazio](screenshots/coordination/07-estado-vazio.png)              |

A revisão verificou foco inicial, Skip link, teclado, Escape, retorno de foco, criação, claim simulado, atribuição, filtro, troca de escopo, conflito, thread, menção individual, `@all`, DM, expansão, alternância e persistência de tema. O axe-core passou nas telas principais, em ambos os temas, no seletor de menções e no painel de cartão. A checagem incluiu 320, 390, 1280 e 1440 px, preferência de movimento reduzido e uma variante com 37 cartões e 30 mensagens.

Decisão visual pendente: aprovar a hierarquia, densidade e comportamento dos painéis antes de iniciar a C1. A verificação acima cobre o protótipo. O aceite da C5 será na aplicação com dados reais.
