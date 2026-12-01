# Revisão de acessibilidade da Fase 6

A frente revisou os fluxos principais em desktop e celular, nos temas claro e escuro, com foco em teclado, ordem e retorno de foco, nomes acessíveis, leitores de tela, contraste e movimento reduzido. As correções foram validadas por uma varredura automatizada com axe-core e por um novo cenário Chromium que passou a fazer parte da suíte.

## Método

- Chromium via Playwright em 1440 × 980 e 390 × 844, com `prefers-color-scheme` claro e escuro e `prefers-reduced-motion` ativo ao final.
- axe-core 4.14.1 como dependência de desenvolvimento, injetado em cada estado antes da varredura. Foram cobertos: conexão, quadro denso, detalhe do cartão, filtros, busca global, configurações do workspace, timeline, checkpoints, agentes, templates, automações, seleção em lote, arquivo, quadro esparso, propriedades no celular, etiquetas e gaveta de navegação.
- Sondas de teclado para ordem de Tab, skip link, foco inicial e ciclo da gaveta móvel, retorno de foco após diálogos, início, movimento e cancelamento do arraste por teclado e anúncios em `aria-live`.
- Medição dos alvos de toque, cálculo de contraste dos tokens e dos controles com opacidade, e verificação de transbordo horizontal em 320, 390 e 720 px.
- Revisão visual das capturas do cenário semeado, incluindo quadro denso, detalhe, propriedades e gaveta no celular.

A árvore de acessibilidade do Chromium e as regras do axe validam nomes, papéis, estados e relações. A sessão manual com NVDA ou VoiceOver continua recomendada como aceitação humana antes de uma distribuição pública; ela não foi executada nesta frente.

## Achados e correções

| Achado                                                                                                                                            | Correção                                                                                                                                                                                                                         | Validação                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Não havia atalho para saltar a navegação; o primeiro Tab caía na sidebar.                                                                         | Skip link visível ao focar, apontando para `#main-content`; o `<main>` recebeu `tabIndex={-1}`.                                                                                                                                  | Primeiro Tab foca o link; Enter move o foco para o conteúdo.                |
| A gaveta móvel mantinha o foco no acionador, o primeiro Tab saía dela, Escape não fechava e `aria-expanded` era nulo.                             | `aria-expanded`/`aria-controls`, foco inicial em “Fechar menu”, ciclo de Tab, Escape, retorno ao acionador, scrim sem foco e conteúdo principal inerte enquanto aberta. A gaveta também fecha ao voltar para uma viewport larga. | O teste e2e verifica foco preso, Escape, retorno e `inert`.                 |
| `aria-label` em elementos sem papel permitido: contador da lista, indicadores do cartão, breadcrumb e capa de cor.                                | Contadores ganharam texto `sr-only`; indicadores e capas receberam `role="img"` com nome; o breadcrumb virou `role="group"`.                                                                                                     | axe sem `aria-prohibited-attr` nos estados verificados.                     |
| O `aria-label` dos gatilhos de propriedades sobrescrevia o texto visível (“Status”, “Datas”, “Capa”), contrariando `label-content-name-mismatch`. | O nome acessível passou a ser o próprio conteúdo visível, que já inclui o valor da propriedade.                                                                                                                                  | axe sem a regra; testes que usavam nome exato foram ajustados para prefixo. |
| Alvos menores que 24 px: handle do quadro 19 × 25, conclusão do cartão 17 × 18 e ações do cartão 23 × 24.                                         | Handles, conclusão e ações passaram a medir pelo menos 24 × 24 px, com margens compensadas para não alterar o ritmo visual.                                                                                                      | Medição no navegador e asserção no teste e2e.                               |
| Handles com opacidade 0,52 e 0,55 ficavam abaixo de 3:1 para controles.                                                                           | Opacidade elevada para 0,8.                                                                                                                                                                                                      | 3,68:1 no claro e 6,2:1 no escuro sobre as superfícies das lanes.           |
| A barra móvel era uma `div`, deixando o título fora de um landmark.                                                                               | A barra virou `<header>`.                                                                                                                                                                                                        | axe sem a violação `region` no celular.                                     |

O arraste por teclado foi validado de ponta a ponta: Espaço pega o cartão, as setas mudam o destino, Escape cancela, o foco volta ao handle e o texto “Movimento cancelado.” é anunciado pela região viva. Com `prefers-reduced-motion`, a transição das ações do cartão cai para 0,01 s e as animações GSAP já respeitavam a preferência.

## Resultado

- axe-core: nenhuma violação nos estados cobertos, nos dois temas e nas duas viewports.
- Contraste: texto principal 15,3:1 no claro e 13,6:1 no escuro; texto secundário entre 5,6:1 e 9:1; acento 7,2:1 no claro e 6,4:1 no escuro.
- Sem transbordo horizontal em 320, 390 e 720 px, tanto no quadro quanto no detalhe do cartão.
- A suíte permanece com 62 testes Vitest e passa a ter 20 cenários Chromium, incluindo o novo `tests/e2e/accessibility.spec.ts`.
- Capturas: [skip link focado](screenshots/26-skip-link-foco.png) e [gaveta móvel no tema escuro](screenshots/27-gaveta-mobile-escura.png).

## Reproduzir

1. Instale as dependências com `pnpm install --frozen-lockfile`.
2. Rode `pnpm test:e2e accessibility.spec.ts` para a varredura axe, as sondas de teclado e as asserções de alvos.
3. Para rever as capturas, rode `AGENT_TRACE_VISUAL_DIR=/tmp/agent-trace-a11y pnpm test:e2e accessibility.spec.ts` e abra as imagens 26 e 27.
4. A varredura cobre os fluxos principais, mas não substitui a aceitação manual com leitor de tela real.
