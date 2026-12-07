import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { connectAgent } from "../../packages/test-support/src/connected-agent.js";
import { AgentTrace } from "../../packages/sdk/src/sdk.js";

async function enter(page: Page, token: string, workspace: string) {
  await page.goto("/");
  await page.getByLabel("Credencial local").fill(token);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Workspaces" })
    .getByRole("button", { name: workspace, exact: true })
    .click();
  await page.getByRole("button", { name: "Coordination", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Coordination", exact: true })).toBeVisible();
}

function hostCredential() {
  return readFileSync(join(process.env.AGENT_TRACE_E2E_DATA_DIR!, "host-token"), "utf8").trim();
}

test("rejects an offline recipient, preserves the draft and delivers to the connected agent", async ({
  page,
  baseURL,
}) => {
  const token = hostCredential();
  const host = new AgentTrace({ baseUrl: baseURL!, token });
  const workspace = await host.workspaces.create({ name: "Ateliê de produção" });
  const reviewer = await host.client.createParticipant({
    name: "Agente de revisão",
    type: "agent",
    integration: "OpenCode",
    memberships: [{ workspaceId: workspace.id, role: "editor" }],
  });
  const { token: agentToken } = await host.client.issueParticipantCredential(reviewer.id, reviewer.revision);
  const agent = new AgentTrace({ baseUrl: baseURL!, token: agentToken });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 960 });
  await enter(page, token, workspace.name);
  const chat = page.getByRole("region", { name: "Comunicação", exact: true });
  await page.getByRole("button", { name: `Mensagem para ${reviewer.name}`, exact: true }).click();
  const composer = chat.getByRole("textbox", { name: "Mensagem", exact: true });
  await composer.fill("@ag");
  await expect(chat.getByRole("list", { name: "Sugestões de menção" })).toBeVisible();
  await composer.press("Enter");
  await composer.press("End");
  await composer.press("Space");
  await composer.pressSequentially("Pode revisar a entrega?");
  await chat.getByRole("combobox", { name: "Prioridade da mensagem" }).selectOption("high");
  await chat.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(chat.getByRole("alert")).toContainText("O agente destinatário está offline");
  await expect(composer).toHaveValue(/Pode revisar a entrega/);
  expect((await agent.messages.inbox(workspace.id)).items).toEqual([]);
  const stop = await connectAgent(agent.client, workspace.id);
  let intercepted = false;
  await page.route("**/conversations/*/messages", async (route) => {
    if (route.request().method() !== "POST" || intercepted) {
      await route.continue();
      return;
    }
    intercepted = true;
    const committed = await route.fetch();
    expect(committed.status()).toBe(201);
    await route.abort();
  });
  await chat.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(chat.getByRole("alert")).toContainText("Não foi possível concluir");
  await expect(composer).toHaveValue(/Pode revisar a entrega/);
  await chat.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(composer).toHaveValue("");
  await expect(chat.getByText(/Pode revisar a entrega/)).toBeVisible();
  const inbox = await agent.messages.inbox(workspace.id, { pending: true, includeBody: true });
  expect(inbox.items).toHaveLength(1);
  const received = inbox.items[0]!;
  expect(received).toMatchObject({
    stage: "pending",
    mentioned: true,
    message: { mentionIds: [reviewer.id], priority: "high" },
  });
  await chat.getByRole("button", { name: "Responder", exact: true }).click();
  await agent.messages.reply(workspace.id, received.message.conversationId, received.id, {
    markdown: '**Revisão recebida.**\n\n```ts\nconst status = "ready";\n```',
  });
  await agent.messages.acknowledge(workspace.id, received.id);
  await expect(chat.getByText("Revisão recebida.", { exact: true })).toBeVisible();
  await expect(chat.locator(".syntax-token").first()).toBeVisible();
  await chat.getByRole("button", { name: "Marcar como lida" }).click();
  await expect(chat.getByRole("button", { name: "Marcar como lida" })).toHaveCount(0);
  expect(errors).toEqual([]);
  stop();

  const directory = process.env.AGENT_TRACE_COORDINATION_VISUAL_DIR;
  if (directory) {
    mkdirSync(directory, { recursive: true });
    await page.screenshot({ path: join(directory, "coordination-chat-light.png"), animations: "disabled" });
    await page.getByRole("button", { name: "Alterar tema" }).click();
    await page.getByRole("menuitemradio", { name: "Escuro", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await chat.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(directory, "coordination-chat-mobile-dark.png"), animations: "disabled" });
  }
});

test("creates a task on the existing Kanban and opens its full card from the hub", async ({ page, baseURL }) => {
  const token = hostCredential();
  const host = new AgentTrace({ baseUrl: baseURL!, token });
  const workspace = await host.workspaces.create({ name: "Fila de coordenação" });
  const board = await host.client.createKanbanItem({ workspaceId: workspace.id, kind: "board" }, "Entregas");
  const lane = await host.client.createKanbanItem(
    { workspaceId: workspace.id, kind: "list", boardId: board.id },
    "Próximas",
  );
  await enter(page, token, workspace.name);
  await page.getByRole("button", { name: "Nova tarefa", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Nova tarefa" });
  await create.getByRole("textbox", { name: "Título do cartão" }).fill("Documentar o fluxo");
  await expect(create.getByRole("combobox", { name: "Lista" })).toHaveValue(lane.id);
  await create.getByRole("button", { name: "Criar tarefa", exact: true }).click();
  const card = page.locator(".detail-dialog");
  await expect(card.getByRole("heading", { name: "Propriedades" })).toBeVisible();
  await card.getByRole("button", { name: "Fechar cartão" }).click();
  await page.getByRole("button", { name: /Task Pool/ }).click();
  await expect(page.getByRole("button", { name: /Documentar o fluxo/ })).toBeVisible();
  const task = (await host.tasks.list(workspace.id)).items[0]!;
  expect((await host.client.kanbanSnapshot(workspace.id, board.id)).lanes[0]?.cards[0]?.id).toBe(task.cardId);
  await page.getByRole("button", { name: /Documentar o fluxo/ }).click();
  const operations = card.getByRole("region", { name: "Coordenação do cartão" });
  await operations.getByRole("button", { name: "Assumir tarefa", exact: true }).click();
  await operations.getByRole("button", { name: "Iniciar", exact: true }).click();
  await expect(operations.getByText("Em andamento", { exact: true })).toBeVisible();
  await operations.getByRole("button", { name: "Ações da tarefa" }).click();
  await page.getByRole("menuitem", { name: "Registrar bloqueio" }).click();
  await operations.getByRole("textbox", { name: "Justificativa" }).fill("Aguardando os registros.");
  await operations.getByRole("button", { name: "Registrar bloqueio" }).click();
  await expect(operations.getByText("Aguardando os registros.", { exact: true })).toBeVisible();
  await operations.getByRole("button", { name: "Retomar", exact: true }).click();
  await expect(operations.getByText("Em andamento", { exact: true })).toBeVisible();
  await operations.getByRole("button", { name: "Ações da tarefa" }).click();
  await page.getByRole("menuitem", { name: "Concluir", exact: true }).click();
  await operations.getByRole("textbox", { name: "Resultado" }).fill("Documentação revisada.");
  await operations.getByRole("button", { name: "Concluir", exact: true }).click();
  await expect(operations.getByText("Concluída", { exact: true })).toBeVisible();
  expect((await host.tasks.get(workspace.id, task.cardId)).result).toBe("Documentação revisada.");
  await operations.getByRole("button", { name: "Conversa do cartão" }).click();
  await expect(card).toBeHidden();
  const chat = page.getByRole("region", { name: "Comunicação", exact: true });
  await expect(chat.getByRole("button", { name: "Escolher conversa" })).toContainText(task.title);
});

test("sends a collective mention and keeps a busy workspace legible on desktop and mobile", async ({
  page,
  baseURL,
}) => {
  const token = hostCredential();
  const host = new AgentTrace({ baseUrl: baseURL!, token });
  const workspace = await host.workspaces.create({ name: "Oficina de coordenação" });
  const board = await host.client.createKanbanItem({ workspaceId: workspace.id, kind: "board" }, "Produção");
  const lane = await host.client.createKanbanItem(
    { workspaceId: workspace.id, kind: "list", boardId: board.id },
    "Trabalho",
  );
  const people = await Promise.all(
    ["Arquitetura", "Acessibilidade", "Certificação", "Dados", "Design", "Entrega", "Qualidade", "Pesquisa"].map(
      (name) =>
        host.client.createParticipant({
          name,
          type: "agent",
          integration: name === "Arquitetura" ? "Codex" : "OpenCode",
          memberships: [{ workspaceId: workspace.id, role: "editor" }],
        }),
    ),
  );
  const agents = await Promise.all(
    people.slice(0, 2).map(async (person) => {
      const credentials = await host.client.issueParticipantCredential(person.id, person.revision);
      return new AgentTrace({ baseUrl: baseURL!, token: credentials.token });
    }),
  );
  const [first, second] = [agents[0]!, agents[1]!];
  const channel = await host.channels.create(workspace.id, { kind: "channel", name: "coordenação" });
  await Promise.all(agents.map((agent) => agent.channels.join(workspace.id, channel.id)));
  const session = await first.sessions.start(workspace.id);
  await first.sessions.reportStatus(workspace.id, session.id, {
    state: "working",
    source: { integration: "Codex" },
    revision: 0,
  });
  const tasks = await Promise.all(
    [
      "Revisar o contrato de eventos",
      "Verificar contraste dos popovers",
      "Planejar a migração dos dados",
      "Mapear os pontos de extensão",
      "Documentar o formato dos checkpoints",
      "Ajustar foco da lista de canais",
      "Preparar as capturas para revisão",
      "Validar a retomada após reconexão",
      "Revisar a acessibilidade do composer",
      "Organizar os cenários distribuídos",
      "Conferir links dos cartões",
      "Validar permissões de conversa",
    ].map((title, index) =>
      host.tasks.create(workspace.id, {
        boardId: board.id,
        listId: lane.id,
        title,
        priority: index % 3 === 0 ? "urgent" : index % 2 === 0 ? "high" : "normal",
      }),
    ),
  );
  for (const task of tasks.slice(0, 2)) {
    const claimed = await first.tasks.claim(workspace.id, task.cardId, {
      sessionId: session.id,
      revision: task.revision,
    });
    await first.tasks.command(workspace.id, task.cardId, {
      action: "start",
      revision: claimed.revision,
      sessionId: session.id,
      leaseId: claimed.lease!.id,
    });
  }
  await second.messages.send(workspace.id, channel.id, { markdown: "A primeira revisão está disponível." });
  await first.messages.send(workspace.id, channel.id, {
    markdown: "Vou confirmar os detalhes do contrato de eventos.",
  });
  const cursor = await first.coordination.sync(workspace.id);
  const disconnectSecond = await connectAgent(second.client, workspace.id);
  const unwatch = first.client.watchWorkspace(workspace.id, {
    after: cursor.public.sequence,
    sessionId: session.id,
    onEvents() {},
    onReset: async () => (await first.coordination.sync(workspace.id)).public.sequence,
  });
  try {
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.emulateMedia({ colorScheme: "dark" });
    await enter(page, token, workspace.name);
    const chat = page.getByRole("region", { name: "Comunicação", exact: true });
    await expect(
      page.locator(".coordination-metrics > div").filter({ hasText: "Agentes conectados" }).locator("strong"),
    ).toHaveText("2");
    await expect(page.getByRole("region", { name: "Tarefas", exact: true })).toContainText(
      "Revisar o contrato de eventos",
    );
    await chat.getByRole("button", { name: "Escolher conversa" }).click();
    await page.getByRole("menuitem", { name: "coordenação", exact: true }).click();
    await expect(chat.getByText("A primeira revisão está disponível.")).toBeVisible();
    const composer = chat.getByRole("textbox", { name: "Mensagem", exact: true });
    await composer.fill("@a");
    await chat.getByRole("button", { name: "all", exact: true }).click();
    await composer.press("End");
    await composer.pressSequentially("Revisão amanhã de manhã.");
    await chat.getByRole("button", { name: "Enviar", exact: true }).click();
    await expect(chat.getByText(/Revisão amanhã de manhã/)).toBeVisible();
    for (const agent of agents) {
      const inbox = await agent.messages.inbox(workspace.id, { mentions: true, pending: true });
      expect(inbox.items).toMatchObject([{ mentioned: true, message: { mentionAll: true } }]);
    }
    await page
      .getByRole("region", { name: "Participantes", exact: true })
      .getByRole("button", { name: /Arquitetura Codex Trabalhando/ })
      .click();
    const participant = page.getByRole("dialog", { name: "Arquitetura" });
    await expect(participant.getByRole("button", { name: "Revisar o contrato de eventos" })).toBeVisible();
    await participant.getByRole("button", { name: "Atribuir tarefa" }).click();
    await participant.getByRole("searchbox", { name: "Buscar tarefa disponível" }).fill("Mapear os pontos");
    await participant.getByRole("button", { name: "Mapear os pontos de extensão" }).click();
    await expect
      .poll(async () => (await host.tasks.get(workspace.id, tasks[3]!.cardId)).assignedActorId)
      .toBe(people[0]!.id);
    await page.keyboard.press("Escape");

    const directory = process.env.AGENT_TRACE_COORDINATION_VISUAL_DIR;
    if (directory) {
      mkdirSync(directory, { recursive: true });
      await page.screenshot({ path: join(directory, "coordination-dense-desktop-dark.png"), animations: "disabled" });
      await page.getByRole("button", { name: "Alterar tema" }).click();
      await page.getByRole("menuitemradio", { name: "Claro", exact: true }).click();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: join(directory, "coordination-dense-mobile-light.png"), animations: "disabled" });
    }
  } finally {
    unwatch();
    disconnectSecond();
  }
});

test("negotiates a reservation in the browser and reflects the holder decision live", async ({ page, baseURL }) => {
  const token = hostCredential();
  const host = new AgentTrace({ baseUrl: baseURL!, token });
  const workspace = await host.workspaces.create({ name: "Recursos compartilhados" });
  const holder = await host.client.createParticipant({
    name: "Agente de infraestrutura",
    type: "agent",
    memberships: [{ workspaceId: workspace.id, role: "editor" }],
  });
  const issued = await host.client.issueParticipantCredential(holder.id, holder.revision);
  const agent = new AgentTrace({ baseUrl: baseURL!, token: issued.token });
  const session = await agent.sessions.start(workspace.id);
  const lease = await agent.resources.reserve(workspace.id, {
    sessionId: session.id,
    mode: "exclusive",
    resources: [{ kind: "service", key: "api-dev" }],
  });
  await enter(page, token, workspace.name);
  await page.getByRole("button", { name: "Reservas", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Reservas de recursos" });
  const row = panel.getByRole("article").filter({ hasText: "api-dev" });
  await row.getByRole("button", { name: "Ações" }).click();
  await page.getByRole("menuitem", { name: "Solicitar acesso" }).click();
  await row.getByRole("textbox", { name: "Motivo do acesso" }).fill("Preciso testar a resposta do serviço.");
  await row.getByRole("button", { name: "Solicitar acesso" }).click();
  await expect(panel.getByText("Preciso testar a resposta do serviço.")).toBeVisible();
  const requests = await agent.resources.accessRequests(workspace.id);
  expect(requests.items).toMatchObject([{ reservationId: lease.id, state: "pending" }]);
  await agent.resources.decideAccess(workspace.id, requests.items[0]!.id, { decision: "approved" });
  await expect(panel.getByText("Aprovada", { exact: true })).toBeVisible();
  await agent.resources.release(workspace.id, lease.id);
  await expect(row).toHaveCount(0);

  await panel.getByRole("button", { name: "Nova reserva" }).click();
  await panel.getByRole("combobox", { name: "Tipo", exact: true }).selectOption("service");
  await panel.getByRole("textbox", { name: "Recurso", exact: true }).fill("api-dev");
  await panel.getByRole("button", { name: "Verificar conflitos", exact: true }).click();
  await expect(panel.getByRole("status")).toHaveText("Nenhuma sobreposição registrada.");
  await panel.getByRole("button", { name: "Reservar lote", exact: true }).click();
  await expect(row).toBeVisible();
  expect((await host.resources.list(workspace.id)).items[0]?.resources).toEqual([{ kind: "service", key: "api-dev" }]);
});
