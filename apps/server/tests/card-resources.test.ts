import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CardCommand } from "@agent-trace/contracts";
import { expect, it } from "vitest";
import { AgentTraceClient } from "../../../packages/client/src/index.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

it("serves compact projections, explicit expansions and scoped paginated card resources", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "agent-trace-card-reads-"));
  const app = await createApp({ dataDir, port: 0 });
  try {
    const root = await app.listen({ host: "127.0.0.1", port: 0 });
    const api = new AgentTraceClient(root, readHostToken(dataDir));
    const host = await api.me();
    const { id: workspaceId } = await api.createWorkspace({ name: "Project" });
    const { id: boardId } = await api.createKanbanItem({ workspaceId, kind: "board" }, "Board");
    const board = { workspaceId, boardId };
    const { id: listId } = await api.createKanbanItem({ ...board, kind: "list" }, "Inbox");
    const scope = { ...board, kind: "card", listId } as const;
    let card = await api.createKanbanItem(scope, "Ship the API");
    const target = await api.createKanbanItem(scope, "Check scope");
    const address = { ...board, cardId: card.id };
    const other = { ...board, cardId: target.id };

    async function command(change: CardCommand) {
      card = await api.changeCard(address, card.revision, change);
    }
    await command({ type: "description.set", value: { format: "markdown", markdown: "## Release notes" } });
    await command({ type: "checklist.create", title: "Verification" });
    const checklist = (await api.cardChecklists(address)).items[0]!;
    await command({ type: "checklistItem.create", checklistId: checklist.id, title: "First item" });
    await command({ type: "checklistItem.create", checklistId: checklist.id, title: "Second item" });
    const firstPage = await api.checklistItems(address, checklist.id, { limit: 1 });
    const secondPage = await api.checklistItems(address, checklist.id, { limit: 1, cursor: firstPage.nextCursor! });
    expect(firstPage.items[0]?.title).toBe("First item");
    expect(secondPage.items[0]?.title).toBe("Second item");
    expect(secondPage.nextCursor).toBeNull();
    const firstItem = firstPage.items[0]!;
    await command({
      type: "checklistItem.edit",
      checklistId: checklist.id,
      itemId: firstItem.id,
      title: firstItem.title,
      completed: true,
    });
    expect((await api.cardChecklist(address, checklist.id)).progress).toEqual({ completed: 1, total: 2 });
    expect(await api.checklistItem(address, checklist.id, firstItem.id)).toMatchObject({ completed: true });
    await expect(api.checklistItems(other, checklist.id)).rejects.toMatchObject({ status: 404 });
    await expect(api.checklistItems(address, checklist.id, { cursor: "0.invalid" })).rejects.toMatchObject({
      status: 400,
    });

    await command({ type: "comment.create", body: "First conversation", mentionIds: [host.id] });
    await command({ type: "comment.create", body: "Second conversation", mentionIds: [] });
    const comments = await api.cardComments(address, { limit: 1 });
    const remaining = await api.cardComments(address, { limit: 1, cursor: comments.nextCursor! });
    expect(remaining.nextCursor).toBeNull();
    const summaries = [...comments.items, ...remaining.items];
    for (const summary of summaries) expect(summary).not.toHaveProperty("body");
    const messages = await Promise.all(summaries.map(({ id }) => api.cardComment(address, id)));
    const first = messages.find(({ body }) => body === "First conversation")!;
    expect(first.mentions).toEqual([{ id: host.id, name: host.name }]);
    await expect(api.cardComment(other, first.id)).rejects.toMatchObject({ status: 404 });
    await command({ type: "comment.archive", commentId: first.id, archived: true });
    expect((await api.cardComments(address)).items).toHaveLength(1);
    expect((await api.cardComments(address, { status: "archived" })).items[0]?.id).toBe(first.id);
    expect((await api.cardComments(address, { status: "all" })).items).toHaveLength(2);

    const field = await api.createDefinition(board, { kind: "field", title: "Owner", fieldType: "text", options: [] });
    const label = await api.createDefinition(board, { kind: "label", title: "Review", color: "#334499" });
    await command({ type: "field.set", fieldId: field.id, value: "Dana" });
    await command({ type: "label.set", labelId: label.id, selected: true });
    expect((await api.definitions(board, "fields")).items.map(({ id }) => id)).toEqual([field.id]);
    expect((await api.definitions(address, "labels")).items.map(({ id }) => id)).toEqual([label.id]);
    expect((await api.definitions(address, "fields")).items[0]).not.toHaveProperty("value");
    expect((await api.definition(address, "fields", field.id)).value).toBe("Dana");
    await expect(api.definition(address, "labels", field.id)).rejects.toMatchObject({ status: 404 });
    expect(await api.definition(board, "labels", label.id)).toMatchObject({ id: label.id });
    await expect(api.definition(other, "fields", field.id)).rejects.toMatchObject({ status: 404 });

    await command({ type: "dependency.create", targetId: target.id, relationship: "relates" });
    const dependencies = await api.cardDependencies(address);
    expect(await api.cardDependency(address, dependencies.items[0]!.id)).toMatchObject({
      targetId: target.id,
      targetTitle: target.title,
    });
    const upload = await api.uploadAttachment(address, card.revision, new File(["bytes"], "evidence.txt"));
    expect((await api.cardAttachments(address)).items).toEqual([upload.attachment]);
    expect(await api.cardAttachment(address, upload.attachment.id)).toEqual(upload.attachment);
    expect(await (await api.downloadAttachment(address, upload.attachment.id)).text()).toBe("bytes");

    const compact = await api.card(address);
    expect(Object.keys(compact).sort()).toEqual(["card", "cover", "dueDate", "startDate"]);
    const expanded = await api.card(address, { include: "description,checklists" });
    expect(expanded.description?.markdown).toContain("Release notes");
    expect(expanded.checklists?.[0]?.items).toHaveLength(2);
    expect(expanded).not.toHaveProperty("comments");
    expect(await api.card(address, { view: "full" })).toEqual(await api.cardDetails(address));
    await expect(api.card(address, { include: "unknown" })).rejects.toMatchObject({ status: 400 });

    const specification = await (await fetch(`${root}/api/v1/openapi.json`)).json();
    expect(
      specification.paths["/api/v1/workspaces/{workspaceId}/boards/{boardId}/cards/{cardId}"].get.parameters,
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "include" }), expect.objectContaining({ name: "view" })]),
    );
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
