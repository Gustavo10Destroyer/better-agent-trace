import { bulkCardsResultSchema, cardSchema } from "@agent-trace/contracts";
import type { Actor, BoardAddress, BulkCardsInput } from "@agent-trace/contracts";
import type { AgentTraceDb } from "../infra/database.js";
import type { CardDetailService } from "./card-details.js";
import { requireBoard, requireCard } from "./card-scope.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { createOnce } from "./idempotency.js";
import type { Kanban } from "./kanban.js";

export class BulkCards {
  constructor(
    private readonly db: AgentTraceDb,
    private readonly kanban: Kanban,
    private readonly details: CardDetailService,
  ) {}

  apply(actor: Actor, address: BoardAddress, input: BulkCardsInput, key?: string) {
    const { workspaceId, boardId } = address;
    return this.db.transaction(
      (tx) =>
        createOnce(
          tx,
          { actorId: actor.id, scope: `bulk:${workspaceId}:${boardId}`, key, input },
          bulkCardsResultSchema.parse,
          () => {
            requireBoard(tx, address, true);
            if (new Set(input.cards.map(({ id }) => id)).size !== input.cards.length)
              throw new DomainError(400, "BULK_DUPLICATE_CARD", "Select each card only once.");
            const originals = input.cards.map(({ id, revision }) => {
              const card = requireCard(tx, { ...address, cardId: id }, true);
              checkRevision(card, revision);
              return card;
            });
            const action = input.action;
            const cards = originals.map((card) => {
              const scope = { ...address, kind: "card", listId: card.parentId } as const;
              switch (action.type) {
                case "move":
                  return this.kanban.move(actor.id, scope, card.id, card.revision, null, action.listId);
                case "complete":
                  return this.kanban.complete(actor.id, scope, card.id, card.revision, action.completed);
                case "archive":
                  return this.kanban.archive(actor.id, scope, card.id, card.revision, true);
                case "label":
                  return this.details.command(actor, { ...address, cardId: card.id }, card.revision, {
                    type: "label.set",
                    labelId: action.labelId,
                    selected: action.selected,
                  });
              }
            });
            appendEvent(tx, {
              workspaceId,
              actorId: actor.id,
              entityId: boardId,
              occurredAt: new Date().toISOString(),
              type: "board.bulk_changed",
              payload: { boardId, action: action.type, count: cards.length },
            });
            return { cards: cards.map((card) => cardSchema.parse(card)) };
          },
        ),
      { behavior: "immediate" },
    );
  }
}
