# Design system do Agent Trace

O Agent Trace usa superfícies claras e escuras, navegação em índigo e cores semânticas para comunicar estado. O roxo marca foco, seleção e ações primárias. O verde indica sucesso ou conclusão. O vermelho indica falha, atraso ou arquivamento em menus. As etiquetas têm cores próprias e mantêm o nome legível.

## Fundamentos

| Área             | Regra                                                                                                                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Superfícies      | Use `--canvas` para o fundo, `--surface` para documentos e cartões, `--sidebar` para navegação e `--lane` para a área de uma lista.                                                                            |
| Tipografia       | Manrope Variable para títulos, Inter Variable para controles e texto, fonte monoespaçada para código e IDs. Use o título principal da tela, o título do documento e os rótulos de seção para sinalizar níveis. |
| Espaçamento      | Use a escala de 4 a 32 px dos tokens. Reserve espaçamentos maiores para mudanças de seção e mantenha ações relacionadas próximas.                                                                              |
| Forma e elevação | Use os raios de `--radius-sm` até `--radius-xl`. Use a elevação baixa em cartões, a elevação de menu em elementos flutuantes e a de painel para sobreposição.                                                  |
| Feedback         | Use uma mensagem breve junto da ação, com tentativa novamente quando aplicável. Estados de vazio devem dizer o que está disponível ou qual ação inicia o fluxo.                                                |
| Movimento        | Use transições de 140 ms para estados de interação e cerca de 200 ms para FLIP. Respeite `prefers-reduced-motion` e interrompa a animação ao iniciar outra interação.                                          |

A fonte dos tokens é [tokens.css](../../apps/web/src/ui/tokens.css). O estilo de controles compartilhados está em [primitives.css](../../apps/web/src/ui/primitives.css). Os componentes React estão em [primitives.tsx](../../apps/web/src/ui/primitives.tsx).

## Aparência

O seletor de tema fica junto ao perfil na navegação e na tela de conexão. A opção **Sistema** segue o esquema do navegador. **Claro** e **Escuro** substituem essa preferência. A escolha é local ao navegador, sincroniza abas da mesma origem e é aplicada antes da renderização.

Use tokens semânticos para superfícies, texto, bordas, foco e estados. Inspecione as duas aparências em diálogos, popovers, formulários, cartões e estados de carregamento e erro. Os blocos de código usam a mesma superfície de alto contraste nos dois esquemas.

## Componentes e comportamentos

- **Ações.** Use a ação primária para o passo mais relevante do contexto. Ações secundárias usam uma superfície neutra. Ações discretas aparecem perto do conteúdo que alteram.
- **Ícones.** Use Lucide com o mesmo peso de traço. O componente `IconButton` dá nome ao controle e oferece tooltip. Se a aparência mudar com o estado, use também o estado acessível e mantenha o foco visível.
- **Menus e popovers.** O menu reúne ações com execução imediata. O popover contém opções, seletores e campos curtos. A sequência de foco, o fechamento com Escape e o retorno ao acionador fazem parte do fluxo.
- **Edição direta.** Use `InlineTitle` para nomes curtos. Enter e perda de foco confirmam a alteração. Escape cancela. Preserve o rascunho se houver falha. Para documentos, use autosave, feedback discreto e escolha explícita em conflitos de descrição.
- **Documento e propriedades.** Abra o cartão completo no primeiro acionamento. Apresente o texto para leitura com edição na própria superfície. Use um painel lateral de propriedades e um acesso direto em telas estreitas. Coloque anexos e checklists junto da descrição e das conversas no cartão.
- **Kanban.** Mantenha cabeçalhos e criação rápida visíveis quando uma lista rolar. Revele ações rápidas no hover, na navegação por teclado e em dispositivos de toque. Use o dnd-kit para sensores e alvo de destino, GSAP Flip para elementos visuais internos e o servidor para validar a ordem. Cartões concluídos recuam com superfície mais neutra, título em `--ink-muted`, capa e etiquetas dessaturadas e sem elevação; hover e foco restauram a proeminência sem esconder o estado concluído.
- **Cursores de agentes.** O ponteiro mostra o avatar do ator e usa uma cor derivada dele. A ponta do SVG é o ponto de clique: mova até o centro exato do cartão ou da checkbox antes de revelar a alteração, arraste um clone do cartão junto do ponteiro e só aplique o snapshot ao soltar. Use GSAP para aproximação, clique, elevação, arraste e acomodação; com movimento reduzido, aplique a atualização imediatamente.

Na revisão, inspecione densidade, leitura em telas estreitas, foco, estados vazios e de erro, contraste e movimento reduzido. Use dados realistas em um ambiente temporário. Consulte a [revisão visual da Fase 3.5](revisao-fase-3.5.md).

A organização das propriedades e dos quadros tomou como referência os [controles de exibição do Linear](https://linear.app/docs/display-options). A edição contextual seguiu os [comandos de barra e práticas de edição do Notion](https://www.notion.com/help/guides/using-slash-commands). Os fluxos de cartão e teclado consideraram os [atalhos do Trello](https://support.atlassian.com/trello/docs/keyboard-shortcuts-in-trello/). A integração de movimento segue a [documentação do GSAP Flip](https://gsap.com/docs/v3/Plugins/Flip/).
