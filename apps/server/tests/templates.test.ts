import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { AgentTraceClient } from "../../../packages/client/src/index.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

it("copies board and list structure and applies immutable, workspace-scoped templates", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "trace-templates-"));
  const app = await createApp({ dataDir, port: 0 });
  try {
    const api = new AgentTraceClient(await app.listen({ host: "127.0.0.1", port: 0 }), readHostToken(dataDir));
    const { id: workspaceId } = await api.createWorkspace({ name: "Templates" });
    const boardScope = { workspaceId, kind: "board" } as const;
    const board = await api.createKanbanItem(boardScope, "Origem");
    const address = { workspaceId, boardId: board.id };
    const lists = { ...address, kind: "list" } as const;
    const lane = await api.createKanbanItem(lists, "Em revisão");
    const later = await api.createKanbanItem(lists, "Depois");
    const laneCards = { ...address, kind: "card", listId: lane.id } as const;
    let card = await api.createKanbanItem(laneCards, "Primeiro");
    const peer = await api.createKanbanItem(laneCards, "Segundo");
    const follow = await api.createKanbanItem({ ...laneCards, listId: later.id }, "Terceiro");
    const label = await api.createDefinition(address, { kind: "label", title: "Revisão", color: "#667788" });
    const rule = await api.createAutomation(address, {
      title: "Identificar cartões de revisão",
      enabled: true,
      definition: {
        trigger: { type: "card_moved", listId: lane.id },
        conditions: [{ type: "list", listId: lane.id }],
        actions: [{ type: "label", labelId: label.id, selected: true }],
      },
    });
    const artifact = await api.createArtifact(workspaceId, {
      namespace: "test",
      type: "report",
      externalId: "a",
      title: "Evidência",
    });
    const bytes = new TextEncoder().encode("Conteúdo copiado");
    const addr = { ...address, cardId: card.id };
    const uploaded = await api.uploadAttachment(addr, card.revision, new File([bytes], "original.txt"));
    const sourceLink = new URL(api.attachmentUrl(addr, uploaded.attachment.id)).pathname;
    card = uploaded.card;
    card = await api.changeCard(addr, card.revision, { type: "label.set", labelId: label.id, selected: true });
    card = await api.changeCard(addr, card.revision, { type: "artifact.set", artifactId: artifact.id, selected: true });
    card = await api.changeCard(addr, card.revision, {
      type: "dependency.create",
      targetId: peer.id,
      relationship: "blocks",
    });
    card = await api.changeCard(addr, card.revision, {
      type: "dependency.create",
      targetId: follow.id,
      relationship: "relates",
    });
    card = await api.changeCard(addr, card.revision, {
      type: "description.set",
      value: { format: "markdown", markdown: `Original. [Anexo](${sourceLink})` },
    });
    card = await api.completeCard(laneCards, card.id, card.revision, true);
    const template = await api.saveTemplate(workspaceId, {
      title: "Quadro padrão",
      revision: board.revision,
      source: { kind: "board", boardId: board.id },
    });
    const cardTemplate = await api.saveTemplate(workspaceId, {
      title: "Cartão padrão",
      revision: card.revision,
      source: { kind: "card", boardId: board.id, cardId: card.id },
    });
    await api.editKanbanItem(laneCards, card.id, card.revision, "Mudou na origem");

    const duplicate = await api.duplicateCollection(address, { title: "Cópia", revision: board.revision });
    const copied = await api.kanbanSnapshot(workspaceId, duplicate.id);
    expect(copied.lanes.map(({ list }) => list.title)).toEqual(["Em revisão", "Depois"]);
    const a = copied.lanes[0]!.cards[0]!;
    expect(a).toMatchObject({ title: "Mudou na origem", completed: true });
    const copiedAddress = { workspaceId, boardId: duplicate.id, cardId: a.id };
    const output = await api.cardDetails(copiedAddress);
    expect(output.labelIds).toHaveLength(1);
    expect(output.labelIds[0]).not.toBe(label.id);
    const copiedRule = (await api.automations({ workspaceId, boardId: duplicate.id })).items[0]!;
    expect(copiedRule.id).not.toBe(rule.id);
    expect(copiedRule).toMatchObject({
      enabled: false,
      definition: {
        trigger: { type: "card_moved", listId: copied.lanes[0]!.list.id },
        conditions: [{ type: "list", listId: copied.lanes[0]!.list.id }],
        actions: [{ type: "label", labelId: output.labelIds[0], selected: true }],
      },
    });
    expect(output.artifacts?.[0]?.id).toBe(artifact.id);
    expect(output.attachments[0]?.id).not.toBe(uploaded.attachment.id);
    const copiedLink = new URL(api.attachmentUrl(copiedAddress, output.attachments[0]!.id)).pathname;
    expect(output.description?.markdown).toContain(copiedLink);
    const download = await api.downloadAttachment(copiedAddress, output.attachments[0]!.id);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(bytes);
    expect(new Set(output.dependencies.map(({ targetId }) => targetId))).toEqual(
      new Set([copied.lanes[0]!.cards[1]!.id, copied.lanes[1]!.cards[0]!.id]),
    );

    const duplicatedLane = await api.duplicateCollection(
      address,
      { title: "Lista copiada", revision: lane.revision },
      { listId: lane.id },
    );
    const laneCopies = (await api.kanbanSnapshot(workspaceId, board.id)).lanes.find(
      ({ list }) => list.id === duplicatedLane.id,
    )!;
    const laneCopy = await api.cardDetails({ ...address, cardId: laneCopies.cards[0]!.id });
    expect(new Set(laneCopy.dependencies.map(({ targetId }) => targetId))).toEqual(
      new Set([laneCopies.cards[1]!.id, follow.id]),
    );

    const key = crypto.randomUUID();
    const instantiate = { title: "A partir de modelo", revision: template.revision };
    const fromTemplate = await api.applyTemplate(workspaceId, template.id, instantiate, key);
    expect(await api.applyTemplate(workspaceId, template.id, instantiate, key)).toEqual(fromTemplate);
    const newlyCreated = await api.kanbanSnapshot(workspaceId, fromTemplate.id);
    const recreated = newlyCreated.lanes[0]!.cards[0]!;
    expect(recreated).toMatchObject({ title: "Primeiro", completed: false });
    expect((await api.automations({ workspaceId, boardId: fromTemplate.id })).items[0]).toMatchObject({
      enabled: false,
      definition: { trigger: { type: "card_moved", listId: newlyCreated.lanes[0]!.list.id } },
    });
    const single = await api.applyTemplate(workspaceId, cardTemplate.id, {
      title: "Reuso",
      revision: cardTemplate.revision,
      destination: { boardId: duplicate.id, listId: copied.lanes[0]!.list.id },
    });
    const singleDetails = await api.cardDetails({ ...copiedAddress, cardId: single.id });
    expect(singleDetails.labelIds).toEqual(output.labelIds);
    expect(singleDetails.dependencies).toEqual([]);
    const foreign = await api.createWorkspace({ name: "Outro workspace" });
    await expect(api.template(foreign.id, cardTemplate.id)).rejects.toMatchObject({ status: 404 });
    await api.archiveTemplate(workspaceId, template.id, template.revision, true);
    expect((await api.templates(workspaceId, { status: "archived" })).items[0]?.id).toBe(template.id);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
