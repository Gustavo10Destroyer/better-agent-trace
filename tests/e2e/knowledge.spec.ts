import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { AgentTraceClient } from "../../packages/client/src/index.js";

async function setup(page: Page, baseURL: string, name: string) {
  const token = readFileSync(join(process.env.AGENT_TRACE_E2E_DATA_DIR!, "host-token"), "utf8").trim();
  const api = new AgentTraceClient(baseURL, token);
  const workspace = await api.createWorkspace({ name });
  const workspaceId = workspace.id;
  const board = await api.createKanbanItem({ kind: "board", workspaceId }, "Entrega");
  const lanes = { kind: "list", workspaceId, boardId: board.id } as const;
  const todo = await api.createKanbanItem(lanes, "A fazer");
  const done = await api.createKanbanItem(lanes, "Concluído");
  const scope = { kind: "card", workspaceId, boardId: board.id, listId: todo.id } as const;
  await page.goto("/");
  await page.getByLabel("Credencial local").fill(token);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Workspaces", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
  await expect(page.getByRole("status").filter({ hasText: "Sincronizado" })).toBeVisible();
  return { api, workspaceId, boardId: board.id, scope, doneId: done.id };
}

async function capture(page: Page, file: string) {
  const dir = process.env.AGENT_TRACE_PHASE4_VISUAL_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({ path: join(dir, file), animations: "disabled" });
}

test("creates, filters and revises timeline records and follows workspace references", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 930 });
  await page.emulateMedia({ colorScheme: "light" });
  const { api, scope, workspaceId } = await setup(page, baseURL!, "Pesquisa de produto");
  const card = await api.createKanbanItem(scope, "Revisar a pesquisa");
  await api.createTrace(workspaceId, {
    kind: "hypothesis",
    title: "Validar a cobertura",
    body: "A amostra precisa de uma nova revisão.",
  });
  await api.createTrace(workspaceId, {
    kind: "conclusion",
    title: "Entrevistas organizadas",
    body: "As notas já estão agrupadas por tema.",
  });
  await Promise.all(
    ["Definir escopo do piloto", "Compartilhar roteiro", "Entrevistar o suporte", "Rever critérios de aceite"].map(
      (title) =>
        api.createTrace(workspaceId, {
          kind: "decision",
          title,
          body: "Decisão registrada durante a preparação da pesquisa.",
        }),
    ),
  );
  const nav = page.getByRole("navigation", { name: "Seções do workspace" });
  await nav.getByRole("button", { name: "Timeline" }).click();
  await page.getByRole("button", { name: "Novo registro" }).click();
  const form = page.locator("form.knowledge-entry");
  await form.getByLabel("Título").fill("Achados da pesquisa");
  await form
    .getByRole("textbox", { name: "Registro", exact: true })
    .fill("As entrevistas apontam dois fluxos para validar antes do lançamento.");
  await form.getByRole("button", { name: "Vincular referência" }).click();
  const picker = page.getByRole("dialog", { name: "Vincular referência" });
  await picker.getByRole("button", { name: /Revisar a pesquisa/ }).click();
  await form.getByRole("button", { name: "Salvar registro" }).click();
  const record = page.locator("article.knowledge-entry");
  await expect(record.getByRole("heading", { name: "Achados da pesquisa" })).toBeVisible();
  await record.getByRole("button", { name: "Ações do registro" }).click();
  await page.getByRole("menuitem", { name: "Editar registro" }).click();
  await form
    .getByRole("textbox", { name: "Registro", exact: true })
    .fill("A revisão cobriu os dois fluxos e registrou uma evidência no cartão.");
  await form.getByRole("button", { name: "Salvar registro" }).click();
  await expect(record.getByText(/A revisão cobriu/)).toBeVisible();
  await record.getByRole("button", { name: "Ações do registro" }).click();
  await page.getByRole("menuitem", { name: "Ver revisões" }).click();
  await record.getByText(/Revisão 1/).click();
  await expect(record.getByText(/As entrevistas apontam/)).toBeVisible();
  await capture(page, "12-timeline.png");

  await page.getByRole("searchbox", { name: "Buscar na timeline" }).fill("achados");
  await expect(page.locator(".record-list .record-row")).toHaveCount(1);
  await record
    .getByRole("button", { name: /Cartão Revisar a pesquisa/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Revisar a pesquisa" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Fechar cartão" }).click();

  await nav.getByRole("button", { name: "Checkpoints" }).click();
  await api.createCheckpoint(workspaceId, {
    objective: "Preparar a rodada de entrevistas",
    currentStatus: "As perguntas iniciais foram revisadas.",
    nextSteps: "Agendar as primeiras conversas.",
  });
  await page.getByRole("button", { name: "Novo checkpoint" }).click();
  await form.getByLabel("Objetivo").fill("Retomar a revisão");
  await form.getByLabel("Estado atual").fill("Evidência vinculada ao cartão.");
  await form.getByLabel("Próximos passos").fill("Apresentar os achados à equipe.");
  await form.getByLabel("Bloqueios").fill("Validação do roteiro.");
  await form.getByRole("button", { name: "Vincular referência" }).click();
  await picker.getByRole("combobox", { name: "Tipo de referência" }).selectOption("trace");
  await picker.getByRole("button", { name: "Achados da pesquisa" }).click();
  await form.getByRole("button", { name: "Salvar checkpoint" }).click();
  await expect(record.getByRole("heading", { name: "Retomar a revisão" })).toBeVisible();
  await expect(record.getByText("Apresentar os achados à equipe.")).toBeVisible();
  await capture(page, "13-checkpoints.png");

  await page.getByRole("button", { name: "Artefatos", exact: true }).click();
  await page.getByRole("button", { name: "Novo artefato" }).click();
  await form.getByLabel("Título").fill("Resumo de entrevistas");
  await form.getByLabel("Namespace").fill("pesquisa");
  await form.getByLabel("Tipo", { exact: true }).fill("resumo");
  await form.getByLabel("Identificador externo").fill("2026/interviews/round-2");
  await form.getByLabel("Metadados JSON").fill('{"entrevistas": 12}');
  await form.getByRole("button", { name: "Salvar artefato" }).click();
  await expect(record.getByRole("heading", { name: "Resumo de entrevistas" })).toBeVisible();

  await nav.getByRole("button", { name: "Quadros" }).click();
  await page.getByRole("button", { name: "Revisar a pesquisa", exact: true }).click();
  await dialog.getByRole("button", { name: "Adicionar conteúdo" }).click();
  await dialog.getByRole("menuitem", { name: "Vincular artefato" }).click();
  const assets = dialog.getByRole("region", { name: "Artefatos vinculados" });
  await assets.getByRole("button", { name: "Vincular referência" }).click();
  await dialog
    .getByRole("dialog", { name: "Vincular referência" })
    .getByRole("button", { name: "Resumo de entrevistas" })
    .click();
  await expect(assets.getByRole("button", { name: /Artefato Resumo de entrevistas/ })).toBeVisible();
  expect((await api.cardDetails({ workspaceId, boardId: scope.boardId, cardId: card.id })).artifacts).toHaveLength(1);
  await assets.getByRole("button", { name: /Artefato Resumo de entrevistas/ }).click();
  await expect(record.locator("pre")).toContainText('"entrevistas": 12');
  await capture(page, "17-artefato-vinculado.png");
});

test("shows notes from every workspace session and updates the open timeline live", async ({ page, baseURL }) => {
  const { api, workspaceId } = await setup(page, baseURL!, "Sessões da timeline");
  const first = await api.registerAgent({ name: "Agente de pesquisa" });
  const second = await api.registerAgent({ name: "Agente de revisão" });
  const research = new AgentTraceClient(baseURL!, first.token);
  const review = new AgentTraceClient(baseURL!, second.token);
  const oldSession = await research.startSession(workspaceId);
  const newSession = await review.startSession(workspaceId);
  const emptySession = await research.startSession(workspaceId);
  const note = (client: AgentTraceClient, title: string, sessionId?: string) =>
    client.createTrace(workspaceId, {
      kind: "discovery",
      title,
      body: "Observação de teste.",
      ...(sessionId ? { sessionId } : {}),
    });
  const checkpoint = (client: AgentTraceClient, objective: string, sessionId: string) =>
    client.createCheckpoint(workspaceId, { objective, currentStatus: "Registrado.", sessionId });
  await note(research, "Nota da sessão encerrada", oldSession.id);
  await checkpoint(research, "Checkpoint da sessão encerrada", oldSession.id);
  await research.endSession(workspaceId, oldSession.id, oldSession.revision);
  await Promise.all(
    Array.from({ length: 27 }, (_, index) => note(review, `Nota de revisão ${index + 1}`, newSession.id)),
  );
  await note(api, "Nota sem sessão");
  await checkpoint(review, "Checkpoint da sessão atual", newSession.id);
  const outside = await api.createWorkspace({ name: "Workspace fora da timeline" });
  await api.createTrace(outside.id, { kind: "discovery", title: "Nota de outro workspace", body: "Outro escopo." });

  const nav = page.getByRole("navigation", { name: "Seções do workspace" });
  await nav.getByRole("button", { name: "Timeline" }).click();
  const rows = page.getByRole("list", { name: "Registros da timeline" });
  const filter = page.getByRole("combobox", { name: "Sessão" });
  await expect(filter).toHaveValue("");
  await expect(filter.locator("option")).toHaveCount(4);
  await expect(filter.locator(`option[value="${oldSession.id}"]`)).toContainText("Encerrada");
  await expect(filter.locator(`option[value="${emptySession.id}"]`)).toHaveCount(1);
  await expect(rows.getByRole("button", { name: "Nota sem sessão" })).toBeVisible();
  await expect(rows.getByRole("button", { name: "Nota de outro workspace" })).toHaveCount(0);
  await capture(page, "session-timeline-desktop.png");

  const more = page.getByRole("button", { name: "Carregar mais registros" });
  await more.scrollIntoViewIfNeeded();
  await expect(rows.getByRole("button", { name: /Nota da sessão encerrada/ })).toBeVisible();
  await note(review, "Nota nova recebida em tempo real", newSession.id);
  await expect(rows.getByRole("button", { name: /Nota nova recebida em tempo real/ })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await filter.selectOption(oldSession.id);
  await expect(rows.getByRole("button")).toHaveCount(1);
  await expect(rows.getByRole("button", { name: /Nota da sessão encerrada/ })).toBeVisible();
  await filter.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(filter).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(rows.getByRole("button", { name: /Nota nova recebida em tempo real/ })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture(page, "session-timeline-mobile.png");

  await nav.getByRole("button", { name: "Checkpoints" }).click();
  await expect(page.getByRole("combobox", { name: "Sessão" })).toHaveValue("");
  await expect(page.getByRole("button", { name: /Checkpoint da sessão encerrada/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Checkpoint da sessão atual/ })).toBeVisible();
});

test("drags a card with the cursor and clicks the exact completion control", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const { api, workspaceId, scope, doneId } = await setup(page, baseURL!, "Precisão do cursor");
  const agent = await api.registerAgent({ name: "Mira" });
  const client = new AgentTraceClient(baseURL!, agent.token);
  const session = await client.startSession(workspaceId);
  const card = await client.createKanbanItem(scope, "Arrastar com precisão", undefined, session.id);
  const cursor = page.locator(".agent-cursor");
  const source = page.locator(`.kanban-card[data-flip-id="${card.id}"]`);
  const done = page.getByRole("region", { name: "Concluído" });
  await expect(cursor).toHaveAttribute("data-agent", agent.actor.id);
  await expect(cursor.locator(".agent-cursor-avatar-fallback")).toBeVisible();
  await expect(source).toBeVisible();
  await expect(cursor).not.toHaveAttribute("data-agent", /.+/);
  const color = await cursor.evaluate((element) => getComputedStyle(element).getPropertyValue("--agent-color").trim());
  expect(color).toMatch(/^hsl\(/);

  await client.moveKanbanItem(scope, card.id, card.revision, null, doneId, session.id);
  await expect(cursor).toHaveAttribute("data-phase", "drag");
  await expect(cursor).toHaveAttribute("data-source-x", /.+/);
  await expect(page.locator(".agent-cursor-drag")).toBeVisible();
  await expect(source).toHaveCSS("visibility", "hidden");
  await expect(done.getByRole("button", { name: "Arrastar com precisão", exact: true })).toHaveCount(0);
  const drag = await page.evaluate((cardId) => {
    const cardElement = document.querySelector(`.kanban-card[data-flip-id="${CSS.escape(cardId)}"]`)!;
    const cursorElement = document.querySelector(".agent-cursor")!;
    const box = cardElement.getBoundingClientRect();
    return {
      origin: {
        x: Number(cursorElement.getAttribute("data-source-x")),
        y: Number(cursorElement.getAttribute("data-source-y")),
      },
      center: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    };
  }, card.id);
  expect(Math.abs(drag.origin.x - drag.center.x)).toBeLessThan(0.06);
  expect(Math.abs(drag.origin.y - drag.center.y)).toBeLessThan(0.06);

  await expect(done.getByRole("button", { name: "Arrastar com precisão", exact: true })).toBeVisible();
  await expect(page.locator(".agent-cursor-drag")).toHaveCount(0);
  const completion = done.getByRole("button", { name: "Concluir cartão Arrastar com precisão" });
  const moved = await client.completeCard({ ...scope, listId: doneId }, card.id, card.revision + 1, true, session.id);
  expect(moved.completed).toBe(true);
  await expect(cursor).toHaveAttribute("data-target-x", /.+/);
  await expect(cursor).toHaveAttribute("data-phase", "click");
  const target = await cursor.evaluate((element) => ({
    x: Number(element.getAttribute("data-target-x")),
    y: Number(element.getAttribute("data-target-y")),
  }));
  const completionCenter = await completion.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  expect(Math.abs(target.x - completionCenter.x)).toBeLessThan(0.06);
  expect(Math.abs(target.y - completionCenter.y)).toBeLessThan(0.06);
});

test("projects a burst of agent mutations before the board syncs", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const { api, workspaceId, scope, doneId } = await setup(page, baseURL!, "Rajada do cursor");
  const agent = await api.registerAgent({ name: "Mira" });
  const client = new AgentTraceClient(baseURL!, agent.token);
  const session = await client.startSession(workspaceId);
  const cursor = page.locator(".agent-cursor");
  const done = page.getByRole("region", { name: "Concluído" });
  const todo = page.getByRole("region", { name: "A fazer" });
  await expect(cursor).not.toHaveAttribute("data-agent", /.+/);

  type BurstSample = {
    phase: string | null;
    action: string | null;
    entity: string | null;
    source: string | null;
    lanes: Record<string, string[]>;
  };
  await page.evaluate(() => {
    const samples: BurstSample[] = [];
    const board = document.querySelector(".kanban-view");
    const cursor = document.querySelector(".agent-cursor");
    let last = "";
    const tick = () => {
      const lanes: Record<string, string[]> = {};
      for (const lane of document.querySelectorAll("[data-list-id]")) {
        lanes[lane.getAttribute("data-list-id")!] = [...lane.querySelectorAll(".kanban-card")].map(
          (card) => card.getAttribute("data-flip-id") ?? "",
        );
      }
      const sample: BurstSample = {
        phase: cursor?.getAttribute("data-phase") ?? null,
        action: cursor?.getAttribute("data-visual-action") ?? null,
        entity: cursor?.getAttribute("data-visual-entity") ?? null,
        source: board?.getAttribute("data-agent-drag-source") ?? null,
        lanes,
      };
      const key = JSON.stringify(sample);
      if (key !== last) {
        last = key;
        samples.push(sample);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    (window as unknown as { __burstSamples: BurstSample[] }).__burstSamples = samples;
  });

  const first = await client.createKanbanItem(scope, "Rajada A", undefined, session.id);
  const firstMoved = await client.moveKanbanItem(scope, first.id, first.revision, null, doneId, session.id);
  await client.completeCard({ ...scope, listId: doneId }, first.id, firstMoved.revision, true, session.id);
  const second = await client.createKanbanItem(scope, "Rajada B", undefined, session.id);
  const secondMoved = await client.moveKanbanItem(scope, second.id, second.revision, null, doneId, session.id);
  await client.completeCard({ ...scope, listId: doneId }, second.id, secondMoved.revision, true, session.id);

  await expect(cursor).toHaveAttribute("data-agent", /.+/, { timeout: 10_000 });
  for (const card of [first, second]) {
    await expect(page.locator(`.kanban-card[data-flip-id="${card.id}"]`)).toHaveAttribute("data-completed", "true", {
      timeout: 30_000,
    });
  }
  await expect(cursor).not.toHaveAttribute("data-agent", /.+/, { timeout: 30_000 });
  const samples = await page.evaluate(() => (window as unknown as { __burstSamples: BurstSample[] }).__burstSamples);
  expect(samples.length).toBeGreaterThan(0);

  const creations = samples.filter((sample) => sample.action === "card.created" && sample.phase === "approach");
  expect(creations.length).toBeGreaterThan(0);
  for (const sample of creations) {
    expect(Object.values(sample.lanes).flat()).not.toContain(sample.entity);
  }

  const drags = samples.filter(
    (sample) =>
      sample.action === "card.moved" && ["pickup", "drag", "release"].includes(sample.phase ?? "") && sample.source,
  );
  expect(drags.length).toBeGreaterThan(0);
  for (const sample of drags) {
    expect(sample.lanes[doneId] ?? []).not.toContain(sample.source);
  }

  expect(samples.filter((sample) => sample.action === "card.completion_changed").length).toBeGreaterThan(0);
  for (const card of [first, second]) {
    await expect(done.getByRole("button", { name: card.title, exact: true })).toHaveCount(1);
    await expect(todo.getByRole("button", { name: card.title, exact: true })).toHaveCount(0);
  }
});

test("shows scoped presence and animates agent events independently of API mutations", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const { api, workspaceId, scope, doneId } = await setup(page, baseURL!, "Presença de agentes");
  const people = await Promise.all(["Iara", "André"].map((name) => api.registerAgent({ name })));
  const peers = people.map(({ token }) => new AgentTraceClient(baseURL!, token));
  const otherWorkspace = await api.createWorkspace({ name: "Pesquisa interna" });
  const outsider = await api.registerAgent({ name: "Agente de pesquisa interna" });
  await new AgentTraceClient(baseURL!, outsider.token).startSession(otherWorkspace.id);
  const unsubscribers: (() => void)[] = [];
  const cursor = page.locator(".agent-cursor");
  const nav = page.getByRole("navigation", { name: "Seções do workspace" });
  try {
    const { sequence } = await api.workspaceCursor(workspaceId);
    for (const peer of peers) {
      unsubscribers.push(
        peer.watchWorkspace(workspaceId, {
          after: sequence,
          onEvents: () => undefined,
          onReset: async () => (await peer.workspaceCursor(workspaceId)).sequence,
        }),
      );
    }
    const sessions = await Promise.all(peers.map((peer) => peer.startSession(workspaceId)));
    await nav.getByRole("button", { name: "Agentes" }).click();
    const iara = page.locator(".agent-row").filter({ hasText: "Iara" });
    const andre = page.locator(".agent-row").filter({ hasText: "André" });
    await expect(iara.getByText("Conectado", { exact: true })).toBeVisible();
    await expect(andre.getByText("Conectado", { exact: true })).toBeVisible();
    await expect(iara.getByText(new RegExp(`Sessão ${sessions[0]!.id.slice(0, 8)}`))).toBeVisible();
    await expect(andre.getByText(new RegExp(`Sessão ${sessions[1]!.id.slice(0, 8)}`))).toBeVisible();
    await expect(page.locator(".agent-row")).toHaveCount(2);
    await capture(page, "14-agentes-escuro.png");
    await nav.getByRole("button", { name: "Quadros" }).click();
    await expect(page.getByRole("heading", { name: "Entrega" })).toBeVisible();
    await api.createKanbanItem(scope, "Trabalho humano");
    await expect(page.getByRole("button", { name: "Trabalho humano", exact: true })).toBeVisible();
    await expect(cursor).not.toHaveAttribute("data-agent", /.+/);

    const first = await peers[0]!.createKanbanItem(scope, "Trabalho de Iara", undefined, sessions[0]!.id);
    await expect(cursor).toHaveAttribute("data-agent", people[0]!.actor.id);
    await expect(cursor).toBeVisible();
    await capture(page, "15-cursor-agente.png");
    const second = await peers[1]!.createKanbanItem(scope, "Trabalho de André", undefined, sessions[1]!.id);
    expect(second.title).toBe("Trabalho de André");
    await expect(cursor).toHaveAttribute("data-agent", people[1]!.actor.id);
    await expect(page.getByRole("button", { name: "Trabalho de André", exact: true })).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(cursor).not.toHaveAttribute("data-agent", /.+/);
    await peers[0]!.moveKanbanItem(scope, first.id, first.revision, null, doneId, sessions[0]!.id);
    await expect(
      page.getByRole("region", { name: "Concluído" }).getByRole("button", { name: "Trabalho de Iara", exact: true }),
    ).toBeVisible();
    await expect(cursor).not.toHaveAttribute("data-agent", /.+/);

    await page.emulateMedia({ reducedMotion: "no-preference" });
    const toggle = page.getByRole("button", { name: "Cursores de agentes" });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await peers[1]!.completeCard(scope, second.id, second.revision, true, sessions[1]!.id);
    const completed = page.getByRole("button", { name: "Trabalho de André", exact: true });
    await expect(page.locator('.kanban-card[data-completed="true"]').filter({ has: completed })).toBeVisible();
    await expect(cursor).not.toHaveAttribute("data-agent", /.+/);

    await nav.getByRole("button", { name: "Agentes" }).click();
    unsubscribers[0]?.();
    await expect(iara.getByText("Desconectado", { exact: true })).toBeVisible();
    await peers[0]!.endSession(workspaceId, sessions[0]!.id, sessions[0]!.revision);
    await expect(iara.getByText(/Encerrada/)).toBeVisible();
    await expect(andre.getByText("Conectado", { exact: true })).toBeVisible();
    await andre.getByRole("button", { name: "Ver registros" }).click();
    await expect(page.getByRole("heading", { name: "Timeline" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Autor", exact: true })).toHaveValue(people[1]!.actor.id);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(nav.getByRole("button", { name: "Configurações do workspace" })).toBeInViewport();
    await capture(page, "16-timeline-mobile-escuro.png");
  } finally {
    for (const close of unsubscribers) close();
  }
});
