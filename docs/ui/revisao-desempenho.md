# Revisão de desempenho da Fase 6

A frente mediu o quadro Kanban em escala antes e depois das correções. O objetivo foi separar o custo de payload, latência do servidor, renderização, memória e rajadas de eventos, corrigir apenas os gargalos demonstrados e decidir sobre virtualização com base nos números.

## Cenário

- Aplicação compilada (`pnpm build` e `pnpm start`) em `127.0.0.1`, com banco SQLite temporário.
- Quadro com 2.200 cartões em quatro listas (400, 300, 200 e 100 cartões, mais duas rajadas de 600). Os cartões têm etiquetas, datas, descrições Markdown, comentários e atividade.
- Chromium 1440 × 900 via Playwright, tema claro, sem extensões.
- Execuções com CPU normal e com `Emulation.setCPUThrottlingRate` em 4×.
- Medições de UI aguardando `requestAnimationFrame` até o texto do contador atingir o estado esperado; tarefas longas via `PerformanceObserver`; heap retido após `HeapProfiler.collectGarbage`.
- Comparação antes/depois com o commit `5477f01` em um worktree separado, uma cópia do mesmo banco e o mesmo roteiro, alternando as execuções.

## Baseline do servidor

| Medida                               |  Payload | Latência |
| ------------------------------------ | -------: | -------: |
| Snapshot do quadro (1.000 cartões)   |  474 KiB |  13,7 ms |
| Snapshot após rajada (1.600 cartões) |  686 KiB |  23,0 ms |
| Histórico (100 eventos)              |   40 KiB |   1,3 ms |
| Cartão compacto                      |    404 B |   0,8 ms |
| Cartão com descrição                 |  1,7 KiB |   0,9 ms |
| Cartão completo                      |  2,1 KiB |   1,5 ms |
| Busca                                |        — |   9,8 ms |
| Página de 100 cartões de uma lista   | 32,8 KiB |   1,6 ms |

As respostas compactas continuam pequenas: o cartão completo é cerca de 5× o compacto, e o snapshot concentra o custo em uma única leitura. As agregações de preview já eram feitas em lote, sem N+1 por cartão.

Na rajada de 600 criações concorrentes (32 em paralelo), o servidor levou 697 ms (~860 req/s) e entregou os 600 eventos em 717 ms, com atraso mediano de 71 ms e p95 de 135 ms. O RSS ficou estável entre 285 e 289 MiB. O replay do zero, porém, levava 2,5 s para 2.695 eventos porque o polling esperava 120 ms por lote de 128.

## Baseline da UI

Com 1.600 cartões:

- Quadro pronto em ~1,57 s, com 41.272 elementos no DOM.
- Heap retido após GC: ~154 MiB.
- Seis tarefas longas somando ~1.439 ms durante a abertura.
- Filtro "Burst" (600 de 1.600): ~1,27 s.
- Abertura do detalhe de um cartão: ~644 ms.
- Rolagem: ~16,5 ms por frame, sem tarefas longas.
- Com CPU 4× mais lenta: abertura em ~5,9 s e filtro em ~5,1 s.

Um experimento com `content-visibility: auto` reduziu a abertura com CPU 4× para ~2,9 s, mas não melhorou o filtro. Isso mostrou que a pintura não era o único custo: o filtro remontava centenas de linhas e o `SortableContext` re-renderizava todos os cartões.

## Correções aplicadas

### Replay de eventos

`workspace-stream` passou a drenar até 16 lotes de 128 eventos por publicação, dentro de um orçamento de 25 ms. O `ready` só é enviado quando o consumidor alcança o fim do backlog, e o buffer de 256 KiB continua limitando a pressão. O intervalo de 120 ms agora só separa publicações quando não há backlog.

Resultado: o replay de 2.695 eventos caiu de 2,5 s para 133–135 ms. Após a rajada, 3.295 eventos em 26 lotes foram reproduzidos em 133 ms. A entrega ao vivo não mudou de ordem de grandeza (mediana de 74 ms, p95 de 143 ms), porque a latência ao vivo ainda é limitada pelo polling.

### Renderização dos cartões

- A apresentação do cartão foi separada do `useSortable` e memorizada com comparação explícita de cartão, lista, seleção, alvo de drop, transformação e callbacks.
- Os callbacks recebidos pelas lanes são estáveis, então mover o alvo do arraste não re-renderiza todos os cartões.
- Com filtro ativo o arraste já estava desabilitado: agora as linhas filtradas são renderizadas sem `SortableContext`, sem sensores e sem handle de arraste. O `useSortable` fica restrito ao estado normal do quadro.
- `content-visibility: auto` com `contain-intrinsic-size: auto 118px` reduz a pintura inicial; a contenção é desligada durante o arraste para preservar a medição dos retângulos.

## Resultado antes/depois

Quadro com 2.200 cartões, filtro "Burst" com 1.200 resultados:

| Etapa           | Antes 1× | Depois 1× | Antes 4× | Depois 4× |
| --------------- | -------: | --------: | -------: | --------: |
| Abrir o quadro  | 1.345 ms |  1.118 ms | 4.670 ms |  3.151 ms |
| Filtrar         | 1.256 ms |    937 ms | 5.405 ms |  3.336 ms |
| Limpar o filtro | 1.251 ms |    812 ms | 4.334 ms |  2.825 ms |
| Segundo filtro  |   889 ms |    879 ms | 3.043 ms |  2.988 ms |

Mediana de três execuções com CPU normal e média de duas com CPU 4× mais lenta. O heap retido com o filtro ativo caiu de 111 para 86 MiB. Sem filtro, o DOM e o heap continuam praticamente iguais (54.472 elementos e ~211 MiB), como esperado: a correção reduz o trabalho de renderização, não a quantidade de cartões montados.

As tarefas longas do primeiro filtro caíram de ~1.004 ms no total para ~737 ms com CPU normal, e de ~4.150 ms para ~2.989 ms com CPU 4×.

## Virtualização

As medições confirmam que montar todos os cartões é o custo restante: 54 mil elementos e ~211 MiB com 2.200 cartões. Windowização reduziria esses números, mas as lanes usam dnd-kit com retângulos de drop medidos, auto-scroll e reordenação por teclado; remover cartões do DOM quebra a navegação por setas e a medição dos alvos fora da viewport. O ganho medido com as correções atuais (abertura ~1,1 s, filtro ~0,9 s com CPU normal) não justifica o risco de regressão de arraste e acessibilidade nesta etapa.

`content-visibility` cobre a pintura fora da viewport sem alterar a árvore de componentes. A virtualização fica registrada como próximo passo se o uso real passar de ~1.600 cartões por lista ou se dispositivos lentos virarem alvo explícito, caso em que o dnd-kit deve ser substituído ou adaptado junto.

## Reproduzir

1. Compile a aplicação com `pnpm build` e inicie com um diretório temporário: `AGENT_TRACE_DATA_DIR=/tmp/agent-trace-perf pnpm start`.
2. Crie um workspace, um quadro e quatro listas; distribua 400, 300, 200 e 100 cartões via API, com etiquetas, datas, descrições e comentários. Faça duas rajadas de 600 cartões para o filtro "Burst".
3. No Chromium, conecte com a credencial local e aguarde o contador do quadro. Meça abertura, filtro e limpeza com espera por `requestAnimationFrame`, tarefas longas via `PerformanceObserver` e heap após `HeapProfiler.collectGarbage`.
4. Repita com `Emulation.setCPUThrottlingRate` em 4×. Para o antes/depois, repita o roteiro no commit `5477f01` com uma cópia do banco.
