import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { CardCommand, CardDetails } from "../../packages/contracts/src/index.js";

const work = [
  [
    "Backlog",
    [
      "Organizar a biblioteca de ícones",
      "Mapear estados vazios e de erro",
      "Revisar fluxo de recuperação local",
      "Preparar exemplos de automação",
      "Estruturar a documentação de eventos",
      "Avaliar contraste das etiquetas",
      "Desenhar a navegação entre referências",
      "Unificar atalhos de teclado",
      "Definir comportamento dos filtros",
      "Simplificar a primeira conexão",
      "Organizar testes de mídia",
      "Mapear permissões de workspace",
      "Revisar navegação por teclado",
      "Preparar roteiro de demonstração",
      "Revisar nomes de ações",
      "Documentar migrações locais",
      "Melhorar busca por contexto",
      "Adicionar exemplos de checklists",
    ],
  ],
  [
    "Em andamento",
    [
      "Consolidar o design system",
      "Explorar capas para a documentação",
      "Refinar a movimentação de cartões",
      "Ajustar o editor de conteúdo",
      "Organizar links do projeto",
      "Escrever notas da versão",
    ],
  ],
  [
    "Em revisão",
    [
      "Revisar edição direta de propriedades",
      "Validar estados de sincronização",
      "Teste de desempenho em quadros grandes",
      "Revisar microtextos da interface",
      "Validar leitura em telas pequenas",
    ],
  ],
  [
    "Concluído",
    [
      "Estruturar a navegação do workspace",
      "Padronizar tipografia e espaçamento",
      "Preparar persistência de anexos",
      "Organizar a exibição de comentários",
      "Validar a importação Markdown",
    ],
  ],
] as const;

const markdown = [
  "O workspace Atlas Studio reúne as decisões de interface e a implementação do Agent Trace. Este cartão concentra os ajustes de navegação, a hierarquia das superfícies e os componentes que serão usados na próxima entrega.",
  "",
  "## Critérios de interface",
  "",
  "- Reduzir a distância entre ler e editar.",
  "- Usar a mesma hierarquia em cartões, menus e propriedades.",
  "- Preservar foco e posição durante a sincronização.",
  "",
  "> A densidade deve ajudar a comparar cartões e encontrar o próximo passo.",
  "",
  "```typescript",
  "export const motion = {",
  "  duration: 0.2,",
  '  ease: "power2.out",',
  "} satisfies MotionTokens;",
  "```",
  "",
  "### Validação de conteúdo",
  "",
  "A revisão cobre a alternância entre Markdown e texto rico, a visualização de anexos e a execução de operações por teclado. Os dados de exemplo foram inseridos pela API pública para exercitar a leitura real do quadro.",
  "",
  "```python",
  "def is_ready(checklist):",
  "    return all(item.done for item in checklist)",
  "```",
  "",
  "| Superfície | Uso |",
  "| --- | --- |",
  "| Canvas | Navegação pelo quadro |",
  "| Documento | Leitura e edição do cartão |",
  "| Painel lateral | Status, etiquetas e datas |",
  "",
  "A próxima revisão compara as capturas em telas de tamanhos diferentes e confirma que o histórico acompanha a edição sem interromper a leitura.",
].join("\n");

async function coverImage(page: Page) {
  const preview = await page.context().newPage();
  await preview.setViewportSize({ width: 760, height: 288 });
  try {
    await preview.setContent(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><style>
      *{box-sizing:border-box} body{margin:0;height:288px;overflow:hidden;background:#202052;color:#fff;font:14px system-ui}
      main{position:relative;display:grid;grid-template-columns:1fr 1fr;gap:26px;padding:38px 42px}
      h1{font-size:37px;line-height:1.08;margin:15px 0 10px;letter-spacing:-.05em}
      p{color:#d7d7fa;margin:0;line-height:1.5}.tag{display:inline-block;padding:6px 10px;background:#464380;border-radius:8px}
      .board{display:grid;grid-template-columns:1fr 1fr;gap:10px;rotate:-9deg;padding:12px;border-radius:14px;background:#dfdefc;color:#332c69;box-shadow:0 10px 26px #11113390;margin-top:9px}
      section{display:grid;gap:8px;align-content:start;padding:8px;background:#edecff;border-radius:8px;font-size:11px}
      i{display:block;height:28px;background:white;border-radius:5px;border-left:4px solid #756ce8;box-shadow:0 1px 2px #332c6940}
      section:nth-child(2) i{border-color:#48a682}
    </style><main><div><span class="tag">Atlas / Interface</span><h1>Documentação<br>de produto</h1><p>Composição da capa e padrões<br>de navegação do workspace.</p></div><div class="board">
      <section><b>Em andamento</b><i></i><i></i><i></i></section><section><b>Em revisão</b><i></i><i></i></section>
    </div></main></html>`);
    return await preview.screenshot({ animations: "disabled" });
  } finally {
    await preview.close();
  }
}

export async function seedVisualWorkspace(page: Page, workspaceName = "Atlas Studio") {
  const token = readFileSync(join(process.env.AGENT_TRACE_E2E_DATA_DIR!, "host-token"), "utf8").trim();
  async function send<T>(path: string, method = "GET", data?: object, credential = token): Promise<T> {
    const response = await page.request.fetch(`/api/v1${path}`, {
      method,
      data,
      headers: { Authorization: `Bearer ${credential}` },
    });
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
    return response.json();
  }
  async function create(path: string, body: object) {
    return send<{ id: string; revision: number }>(path, "POST", body);
  }
  const designer = await send<{ token: string }>("/actors", "POST", { name: "Marina Costa" });
  const reviewer = await send<{ token: string; actor: { id: string } }>("/actors", "POST", { name: "Luís Almeida" });
  await create("/workspaces", { name: "Laboratório" });
  await create("/workspaces", { name: "Estúdio" });
  const workspace = await create("/workspaces", {
    name: workspaceName,
    description: "Interface, documentação e planejamento do produto.",
  });
  const workspaces = `/workspaces/${workspace.id}`;
  const board = await create(`${workspaces}/boards`, { title: "Lançamento · Produto" });
  const root = `${workspaces}/boards/${board.id}`;
  const archive = await create(`${workspaces}/boards`, { title: "Pesquisa" });
  const sparseRoot = `${workspaces}/boards/${archive.id}`;
  const ideas = await create(`${sparseRoot}/lists`, { title: "Ideias" });
  await create(`${sparseRoot}/lists`, { title: "Em avaliação" });
  await create(`${sparseRoot}/lists`, { title: "Validadas" });
  await create(`${sparseRoot}/lists/${ideas.id}/cards`, { title: "Entrevistar quem usa o quadro todo dia" });
  await create(`${workspaces}/boards`, { title: "Documentação" });

  const palettes = [
    ["Design system", "#6d60e4"],
    ["Frontend", "#327cb7"],
    ["Documentação", "#dc801c"],
    ["Qualidade", "#259770"],
    ["Prioritário", "#bc4b80"],
    ["Infraestrutura", "#6880bc"],
  ] as const;
  const labels = await Promise.all(
    palettes.map(([title, color]) => create(`${root}/catalog`, { kind: "label", title, color })),
  );
  const priority = await create(`${root}/catalog`, {
    kind: "field",
    title: "Prioridade",
    fieldType: "select",
    options: ["Alta", "Normal", "Baixa"],
  });
  const estimate = await create(`${root}/catalog`, {
    kind: "field",
    title: "Estimativa",
    fieldType: "number",
    options: [],
  });

  function manageCard(entry: { id: string; revision: number }) {
    const path = `${root}/cards/${entry.id}`;
    let revision = entry.revision;
    return {
      id: entry.id,
      path,
      details: () => send<CardDetails>(`${path}/details`),
      current: () => revision,
      async change(command: CardCommand, credential = token) {
        const card = await send<{ revision: number }>(`${path}/details`, "PATCH", { revision, command }, credential);
        revision = card.revision;
      },
      async upload(name: string, mimeType: string, buffer: Buffer) {
        const response = await page.request.post(`/api/v1${path}/attachments?revision=${revision}`, {
          headers: { Authorization: `Bearer ${token}` },
          multipart: { file: { name, mimeType, buffer } },
        });
        expect(response.status(), await response.text()).toBe(201);
        const { card, attachment } = await response.json();
        revision = card.revision;
        return attachment.id as string;
      },
    };
  }

  const cards = new Map<string, ReturnType<typeof manageCard>>();
  for (const [laneIndex, [lane, entries]] of work.entries()) {
    const list = await create(`${root}/lists`, { title: lane });
    for (const [index, title] of entries.entries()) {
      const collection = `${root}/lists/${list.id}/cards`;
      const card = manageCard(await create(collection, { title }));
      cards.set(title, card);
      if (index % 4 !== 3) {
        const label = labels[(laneIndex + index) % labels.length]!;
        await card.change({ type: "label.set", labelId: label.id, selected: true });
      }
      if (index % 4 === 2) {
        await card.change({
          type: "dates.set",
          startDate: null,
          dueDate: `2026-12-${String(7 + index).padStart(2, "0")}`,
        });
      }
      if (laneIndex === work.length - 1) {
        await send(`${collection}/${card.id}/complete`, "POST", { revision: card.current(), completed: true });
      }
    }
  }
  const main = cards.get("Consolidar o design system")!;
  const designCover = await coverImage(page);
  const featured = cards.get("Explorar capas para a documentação")!;
  const coverId = await featured.upload("capa-documentacao.png", "image/png", designCover);
  await featured.change({ type: "cover.set", value: { kind: "image", attachmentId: coverId } });

  await main.change({ type: "description.set", value: { format: "markdown", markdown } });
  for (const label of [labels[0]!, labels[4]!])
    await main.change({ type: "label.set", labelId: label.id, selected: true });
  await main.change({ type: "dates.set", startDate: "2026-12-01", dueDate: "2026-12-12" });
  await main.change({ type: "cover.set", value: { kind: "color", color: "#6860df" } });
  await main.change({ type: "field.set", fieldId: priority.id, value: "Alta" });
  await main.change({ type: "field.set", fieldId: estimate.id, value: 8 });
  await main.change({
    type: "dependency.create",
    targetId: cards.get("Revisar edição direta de propriedades")!.id,
    relationship: "blocks",
  });
  await main.change({ type: "dependency.create", targetId: featured.id, relationship: "relates" });
  for (const [title, items] of [
    ["Componentes", ["Ajustar os tokens", "Revisar os menus", "Validar edição inline"]],
    ["Validação", ["Testar com teclado", "Inspecionar no celular", "Conferir anexos e capa"]],
  ] as const) {
    await main.change({ type: "checklist.create", title });
    const checklistId = (await main.details()).checklists.find((entry) => entry.title === title)!.id;
    for (const [index, item] of items.entries()) {
      await main.change({ type: "checklistItem.create", checklistId, title: item });
      if (index !== items.length - 1) {
        const itemId = (await main.details()).checklists
          .find((entry) => entry.id === checklistId)!
          .items.find((entry) => entry.title === item)!.id;
        await main.change({ type: "checklistItem.edit", checklistId, itemId, title: item, completed: true });
      }
    }
  }
  await main.upload("referencia-visual.png", "image/png", designCover);
  await main.upload("roteiro-da-revisao.txt", "text/plain", Buffer.from("Quadro, edição, teclado e mídia."));
  await main.change(
    {
      type: "comment.create",
      body: "A estrutura do documento e o painel lateral já estão prontos para revisão. Luís, você pode conferir a navegação por teclado?",
      mentionIds: [reviewer.actor.id],
    },
    designer.token,
  );
  await main.change(
    {
      type: "comment.create",
      body: "Validei a alternância entre Markdown e texto rico. Vou conferir os estados de conflito e as ações do cartão em telas menores.",
      mentionIds: [],
    },
    reviewer.token,
  );
  return {
    token,
    workspaceName,
    boardTitle: "Lançamento · Produto",
    cardTitle: "Consolidar o design system",
  };
}
