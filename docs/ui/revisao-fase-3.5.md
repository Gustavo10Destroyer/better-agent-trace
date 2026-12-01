# Revisão visual da Fase 3.5

As capturas mostram a aplicação compilada no Chromium. A massa de teste foi criada pela API pública em um banco local temporário. O cenário inclui três workspaces, três quadros em Atlas Studio, 34 cartões distribuídos em quatro listas no quadro denso e um cartão no quadro esparso.

| Captura                                                                              | O que foi inspecionado                                                                                             |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| [Kanban denso](screenshots/01-kanban-denso.png)                                      | Quatro listas, metadados legíveis, capas, rolagem independente e criação rápida visível no Backlog com 18 cartões. |
| [Detalhe do cartão](screenshots/02-detalhes.png)                                     | Abertura direta, título, hierarquia do documento, código TypeScript e Python e edição contextual de propriedades.  |
| [Checklists, anexos e comentários](screenshots/03-checklists-anexos-comentarios.png) | Progresso de duas listas, prévia de imagem, arquivo de texto, autores e menção.                                    |
| [Histórico](screenshots/04-historico.png)                                            | Alterações persistidas, autoria, data e painel lateral acessível durante a rolagem.                                |
| [Quadro esparso](screenshots/05-quadro-esparso.png)                                  | Uma lista preenchida e duas listas vazias com criação no contexto.                                                 |
| [Detalhe no celular](screenshots/06-detalhes-mobile.png)                             | Documento em 390 × 844, quebra de linha, destaque de código e atalho de propriedades no cabeçalho.                 |
| [Arraste](screenshots/07-arraste.png)                                                | Prévia do cartão, origem atenuada e marca de destino. Escape cancela o movimento.                                  |
| [Formatação inline](screenshots/08-formatacao-inline.png)                            | Menu contextual ancorado ao texto selecionado.                                                                     |

![Kanban denso](screenshots/01-kanban-denso.png)

![Detalhe do cartão](screenshots/02-detalhes.png)

A primeira inspeção mostrou que a parte inferior de listas densas cortava a criação de cartões. O layout passou a delimitar a altura pelo viewport e concentrar a rolagem no corpo da lista. No cartão, as propriedades passaram a permanecer visíveis durante a leitura em desktop, com acesso direto no cabeçalho em telas estreitas. O anexo de texto ganhou altura própria ao lado de imagens e vídeos.

## Resultado

O clone limpo passou em instalação com lockfile, tipos, lint, formatação, build, 47 testes Vitest e 11 cenários Chromium com a captura visual habilitada. O teste complementar com `pnpm dev` verificou o proxy, a sincronização, a formatação contextual, o destaque de código e o autosave. A revisão avaliou o movimento com mouse e teclado, a preferência de movimento reduzido, a continuidade do documento após conflito de edição e a recuperação de um arraste rejeitado pela API.

Na paleta, a leitura principal em branco tem contraste de 15,27:1. O texto auxiliar na superfície neutra alcançou 4,79:1 após o ajuste de cor.

## Tema escuro e checklists

A revisão complementar passou em 47 testes Vitest e 13 cenários Chromium, incluindo tema persistido após recarga, sincronização entre abas e estabilidade do checklist durante gravação e rejeição. No tema escuro, o texto do cartão e o texto auxiliar na superfície principal apresentaram contrastes de 13,55:1 e 6,85:1.

- [Kanban escuro](screenshots/09-kanban-escuro.png)
- [Detalhe do cartão escuro](screenshots/10-detalhes-escuros.png)
- [Propriedades e popover escuros no celular](screenshots/11-propriedades-escuras-mobile.png)

## Reproduzir

```bash
AGENT_TRACE_VISUAL_DIR="$PWD/docs/ui/screenshots" pnpm test:e2e visual.spec.ts
```

O roteiro visual verifica também o cancelamento do arraste, a rolagem independente, a navegação para propriedades no celular e a ausência de erros JavaScript durante a inspeção. Os fluxos automatizados exercitam o editor, conflitos e falhas de autosave, reversão de movimentos rejeitados, restauração de anexos, mídia e sincronização em navegadores independentes.
