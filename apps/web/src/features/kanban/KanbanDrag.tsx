import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { CollisionDetection, DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/core";
import {
  SortableContext,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type {
  KanbanBoard,
  KanbanCard,
  KanbanItem,
  KanbanList,
  KanbanScope,
  KanbanSnapshot,
} from "@agent-trace/contracts";
import { CardBadge } from "../cards/CardBadge";
import { CreateItem } from "./ItemForms";

const dragAccessibility = {
  screenReaderInstructions: {
    draggable: "Use Espaço para pegar o item, as setas para mover, Espaço para soltar e Esc para cancelar.",
  },
  announcements: {
    onDragStart: ({ active }: DragStartEvent) => `Movendo ${active.data.current?.title ?? "item"}.`,
    onDragOver: ({ over }: DragOverEvent) =>
      over ? `Destino ${over.data.current?.title ?? "selecionado"}.` : undefined,
    onDragEnd: ({ active, over }: DragEndEvent) =>
      over
        ? `${active.data.current?.title ?? "Item"} solto em ${over.data.current?.title ?? "seu destino"}.`
        : "Movimento cancelado.",
    onDragCancel: () => "Movimento cancelado.",
  },
};

type Move = (item: KanbanItem, beforeId: string | null, destinationListId?: string) => void;
type Lane = KanbanSnapshot["lanes"][number];

function useDragSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

function styleFor(sortable: ReturnType<typeof useSortable>) {
  return { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition };
}

function Handle({ label, sortable }: { label: string; sortable: ReturnType<typeof useSortable> }) {
  return (
    <button
      type="button"
      className="drag-handle"
      ref={sortable.setActivatorNodeRef}
      {...sortable.attributes}
      {...sortable.listeners}
      aria-label={label}
    >
      <span aria-hidden="true">⠿</span>
    </button>
  );
}

function reorderBefore(items: KanbanItem[], activeId: string, overId: string): string | null | undefined {
  const from = items.findIndex((item) => item.id === activeId);
  const to = items.findIndex((item) => item.id === overId);
  if (from < 0 || to < 0 || from === to) return undefined;
  return (from < to ? items[to + 1]?.id : items[to]?.id) ?? null;
}

export function BoardNavigation({
  boards,
  selected,
  readOnly,
  onSelect,
  onMove,
}: {
  boards: KanbanBoard[];
  selected: string | undefined;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onMove: Move;
}) {
  const sensors = useDragSensors();
  return (
    <DndContext
      sensors={sensors}
      accessibility={dragAccessibility}
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        if (!over) return;
        const board = boards.find((item) => item.id === active.id);
        const beforeId = reorderBefore(boards, String(active.id), String(over.id));
        if (board && beforeId !== undefined && !readOnly) onMove(board, beforeId);
      }}
    >
      <SortableContext items={boards.map(({ id }) => id)} strategy={horizontalListSortingStrategy}>
        <nav className="board-navigation" aria-label="Quadros do workspace">
          {boards.map((board) => (
            <BoardLink
              key={board.id}
              board={board}
              selected={selected === board.id}
              readOnly={readOnly}
              onSelect={onSelect}
            />
          ))}
        </nav>
      </SortableContext>
    </DndContext>
  );
}

function BoardLink({
  board,
  selected,
  readOnly,
  onSelect,
}: {
  board: KanbanBoard;
  selected: boolean;
  readOnly: boolean;
  onSelect: (id: string) => void;
}) {
  const sortable = useSortable({ id: board.id, disabled: readOnly, data: { title: board.title } });
  return (
    <div
      ref={sortable.setNodeRef}
      style={styleFor(sortable)}
      className="board-link"
      data-selected={selected}
      data-dragging={sortable.isDragging}
    >
      {!readOnly && <Handle label={`Arrastar quadro ${board.title}`} sortable={sortable} />}
      <button type="button" aria-current={selected ? "page" : undefined} onClick={() => onSelect(board.id)}>
        {board.title}
      </button>
    </div>
  );
}

const laneCollision: CollisionDetection = (args) => {
  const isList = args.active.data.current?.kind === "list";
  const droppableContainers = args.droppableContainers.filter((container) => {
    const kind = container.data.current?.kind;
    return isList ? kind === "list" : kind === "card" || kind === "lane";
  });
  const options = { ...args, droppableContainers };
  if (!args.pointerCoordinates || isList) return closestCenter(options);
  const hits = pointerWithin(options);
  return hits.sort((a, b) => {
    const left = a.data?.droppableContainer.data.current?.kind === "card";
    const right = b.data?.droppableContainer.data.current?.kind === "card";
    return Number(right) - Number(left);
  });
};

function moveAfterDrag(event: DragEndEvent, lanes: Lane[], onMove: Move) {
  const { active, over } = event;
  if (!over || active.id === over.id) return;
  if (active.data.current?.kind === "list") {
    const lists = lanes.map(({ list }) => list);
    const list = lists.find((item) => item.id === active.id);
    const beforeId = reorderBefore(lists, String(active.id), String(over.id));
    if (list && beforeId !== undefined) onMove(list, beforeId);
    return;
  }

  const source = lanes.find(({ list }) => list.id === active.data.current?.listId);
  const card = source?.cards.find((item) => item.id === active.id);
  const target = lanes.find(({ list }) => list.id === over.data.current?.listId);
  if (!source || !card || !target) return;

  if (over.data.current?.kind === "lane") {
    if (source.list.id !== target.list.id || target.cards.at(-1)?.id !== card.id) onMove(card, null, target.list.id);
  } else if (source.list.id === target.list.id) {
    const beforeId = reorderBefore(source.cards, card.id, String(over.id));
    if (beforeId !== undefined) onMove(card, beforeId, target.list.id);
  } else {
    const index = target.cards.findIndex((item) => item.id === over.id);
    if (index === -1) return;
    const translated = active.rect.current.translated;
    const below = translated && translated.top + translated.height / 2 > over.rect.top + over.rect.height / 2;
    onMove(card, target.cards[index + (below ? 1 : 0)]?.id ?? null, target.list.id);
  }
}

export function KanbanLanes({
  board,
  lanes,
  readOnly,
  onMove,
  onEdit,
  onComplete,
  onCreated,
}: {
  board: KanbanBoard;
  lanes: Lane[];
  readOnly: boolean;
  onMove: Move;
  onEdit: (item: KanbanItem) => void;
  onComplete: (card: KanbanCard) => void;
  onCreated: (item: KanbanItem) => void;
}) {
  const sensors = useDragSensors();
  return (
    <DndContext
      sensors={sensors}
      accessibility={dragAccessibility}
      collisionDetection={laneCollision}
      onDragEnd={(event) => {
        if (!readOnly) moveAfterDrag(event, lanes, onMove);
      }}
    >
      <SortableContext items={lanes.map(({ list }) => list.id)} strategy={horizontalListSortingStrategy}>
        <div className="kanban-lanes">
          {lanes.map((lane) => (
            <LaneColumn
              key={lane.list.id}
              lane={lane}
              boardId={board.id}
              readOnly={readOnly}
              onEdit={onEdit}
              onComplete={onComplete}
              onCreated={onCreated}
            />
          ))}
          {!readOnly && (
            <div className="kanban-new-lane">
              <CreateItem
                scope={{ workspaceId: board.workspaceId, kind: "list", boardId: board.id }}
                onCreated={onCreated}
              />
            </div>
          )}
        </div>
      </SortableContext>
    </DndContext>
  );
}

function LaneColumn({
  lane,
  boardId,
  readOnly,
  onEdit,
  onComplete,
  onCreated,
}: {
  lane: Lane;
  boardId: string;
  readOnly: boolean;
  onEdit: (item: KanbanItem) => void;
  onComplete: (card: KanbanCard) => void;
  onCreated: (item: KanbanItem) => void;
}) {
  const { list, cards } = lane;
  const sortable = useSortable({ id: list.id, disabled: readOnly, data: { kind: "list", title: list.title } });
  const drop = useDroppable({
    id: `lane:${list.id}`,
    disabled: readOnly,
    data: { kind: "lane", listId: list.id, title: list.title },
  });
  const scope: KanbanScope = { workspaceId: list.workspaceId, kind: "card", boardId, listId: list.id };

  return (
    <section
      className="kanban-lane"
      aria-label={list.title}
      ref={sortable.setNodeRef}
      style={styleFor(sortable)}
      data-dragging={sortable.isDragging}
    >
      <div className="kanban-lane-heading">
        {!readOnly && <Handle label={`Arrastar lista ${list.title}`} sortable={sortable} />}
        <h3>{list.title}</h3>
        <span className="kanban-count" aria-label={`${cards.length} cartões`}>
          {cards.length}
        </span>
        {!readOnly && (
          <button
            type="button"
            className="action quiet"
            aria-label={`Editar lista ${list.title}`}
            onClick={() => onEdit(list)}
          >
            Editar
          </button>
        )}
      </div>
      <SortableContext items={cards.map(({ id }) => id)} strategy={verticalListSortingStrategy}>
        <ul className="kanban-cards" ref={drop.setNodeRef} data-over={drop.isOver}>
          {cards.map((card) => (
            <CardRow
              key={card.id}
              card={card}
              list={list}
              readOnly={readOnly}
              onEdit={onEdit}
              onComplete={onComplete}
            />
          ))}
        </ul>
      </SortableContext>
      {!readOnly && <CreateItem scope={scope} onCreated={onCreated} />}
    </section>
  );
}

function CardRow({
  card,
  list,
  readOnly,
  onEdit,
  onComplete,
}: {
  card: KanbanCard;
  list: KanbanList;
  readOnly: boolean;
  onEdit: (card: KanbanCard) => void;
  onComplete: (card: KanbanCard) => void;
}) {
  const sortable = useSortable({
    id: card.id,
    disabled: readOnly,
    data: { kind: "card", listId: list.id, title: card.title },
  });
  return (
    <li
      className="kanban-card"
      ref={sortable.setNodeRef}
      style={styleFor(sortable)}
      data-dragging={sortable.isDragging}
      data-completed={card.completed}
    >
      <CardBadge card={card} list={list} />
      <div className="card-primary-row">
        {!readOnly && <Handle label={`Arrastar cartão ${card.title}`} sortable={sortable} />}
        {readOnly ? (
          <span className="kanban-card-title">{card.title}</span>
        ) : (
          <button className="kanban-card-title" type="button" onClick={() => onEdit(card)}>
            {card.title}
          </button>
        )}
        {readOnly && card.completed && <span aria-label="Concluído">✓</span>}
        {!readOnly && (
          <button
            type="button"
            className="kanban-complete"
            aria-pressed={card.completed}
            aria-label={`Concluir cartão ${card.title}`}
            onClick={() => onComplete(card)}
          >
            {card.completed ? "✓" : "○"}
          </button>
        )}
      </div>
    </li>
  );
}
