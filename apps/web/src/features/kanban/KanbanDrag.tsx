import {
  DndContext,
  DragOverlay,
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
import { memo, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  Circle,
  CircleCheck,
  Copy,
  Ellipsis,
  GripVertical,
  LayoutGrid,
  Pencil,
  BookmarkPlus,
} from "lucide-react";
import { IconButton, InlineTitle, Menu, MenuItem, MenuLabel, MenuSeparator } from "../../ui/primitives";
import { CSS } from "@dnd-kit/utilities";
import type {
  KanbanBoard,
  KanbanCard,
  KanbanItem,
  KanbanList,
  KanbanScope,
  KanbanSnapshot,
} from "@agent-trace/contracts";
import { CardBadge, CardCover } from "../cards/CardBadge";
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
  return { transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition };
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
      <GripVertical aria-hidden="true" />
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
        <LayoutGrid /> {board.title}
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

type Actions = {
  onOpen: (card: KanbanCard, focusTitle?: boolean) => void;
  onComplete: (card: KanbanCard) => void;
  onArchive: (item: KanbanCard | KanbanList) => void;
  onRename: (list: KanbanList, title: string) => Promise<boolean>;
  onDuplicate: (item: KanbanCard | KanbanList) => void;
  onSaveTemplate: (card: KanbanCard) => void;
  selection?: ReadonlySet<string> | undefined;
  onSelectCard: (card: KanbanCard) => void;
  onCreated: (item: KanbanItem) => void;
  onMove: Move;
};

type Destination = { id: string; edge: "start" | "end" };
type HandlerActions = Omit<Actions, "selection">;

function useStableActions(actions: HandlerActions): HandlerActions {
  const latest = useRef(actions);
  latest.current = actions;
  return useMemo(
    () => ({
      onOpen: (card, focusTitle) => latest.current.onOpen(card, focusTitle),
      onComplete: (card) => latest.current.onComplete(card),
      onArchive: (item) => latest.current.onArchive(item),
      onRename: (list, title) => latest.current.onRename(list, title),
      onDuplicate: (item) => latest.current.onDuplicate(item),
      onSaveTemplate: (card) => latest.current.onSaveTemplate(card),
      onSelectCard: (card) => latest.current.onSelectCard(card),
      onCreated: (item) => latest.current.onCreated(item),
      onMove: (item, beforeId, destinationListId) => latest.current.onMove(item, beforeId, destinationListId),
    }),
    [],
  );
}

function targetEdge(target: Destination | undefined, cardId: string) {
  return target?.id === cardId ? target.edge : undefined;
}

function sameLists(left: KanbanList[], right: KanbanList[]) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function dropEdge(active: DragOverEvent["active"], over: NonNullable<DragOverEvent["over"]>): Destination["edge"] {
  const source = active.rect.current.translated;
  if (!source) return "start";
  const list = active.data.current?.kind === "list";
  const beyond = list
    ? source.left + source.width / 2 > over.rect.left + over.rect.width / 2
    : source.top + source.height / 2 > over.rect.top + over.rect.height / 2;
  return beyond || over.data.current?.kind === "lane" ? "end" : "start";
}

export function KanbanLanes({
  board,
  lanes,
  readOnly,
  filtered,
  onDragStart,
  ...actions
}: {
  board: KanbanBoard;
  lanes: Lane[];
  readOnly: boolean;
  filtered: boolean;
  onDragStart: () => void;
} & Actions) {
  const sensors = useDragSensors();
  const [drag, setDrag] = useState<string>();
  const [target, setTarget] = useState<Destination>();
  const sourceList = lanes.find(({ list }) => list.id === drag)?.list;
  const sourceLane = lanes.find(({ cards }) => cards.some(({ id }) => id === drag));
  const sourceCard = sourceLane?.cards.find(({ id }) => id === drag);
  const lists = useMemo(() => lanes.map(({ list }) => list), [lanes]);
  const { selection, ...handlers } = actions;
  const stable = useStableActions(handlers);
  function mark({ active, over }: DragOverEvent) {
    if (!over || active.id === over.id) {
      setTarget(undefined);
      return;
    }
    let edge = dropEdge(active, over);
    const siblings =
      active.data.current?.kind === "list"
        ? lists
        : active.data.current?.listId === over.data.current?.listId && over.data.current?.kind === "card"
          ? lanes.find(({ list }) => list.id === active.data.current?.listId)?.cards
          : undefined;
    if (siblings)
      edge =
        siblings.findIndex(({ id }) => id === active.id) < siblings.findIndex(({ id }) => id === over.id)
          ? "end"
          : "start";
    setTarget({ id: String(over.id), edge });
  }
  function reset() {
    setTarget(undefined);
    setDrag(undefined);
  }
  return (
    <DndContext
      sensors={filtered ? [] : sensors}
      autoScroll={{ threshold: { x: 0.12, y: 0.14 } }}
      accessibility={dragAccessibility}
      collisionDetection={laneCollision}
      onDragStart={({ active }) => {
        onDragStart();
        setDrag(String(active.id));
      }}
      onDragMove={mark}
      onDragOver={mark}
      onDragCancel={reset}
      onDragEnd={(event) => {
        reset();
        if (!readOnly) moveAfterDrag(event, lanes, actions.onMove);
      }}
    >
      <SortableContext items={lists.map(({ id }) => id)} strategy={horizontalListSortingStrategy}>
        <div className="kanban-lanes" data-drag-active={Boolean(drag)}>
          {lanes.map((lane, index) => (
            <LaneColumn
              key={lane.list.id}
              lane={lane}
              lists={lists}
              index={index}
              boardId={board.id}
              readOnly={readOnly}
              filtered={filtered}
              target={target}
              selection={selection}
              {...stable}
            />
          ))}
          {!readOnly && (
            <div className="kanban-new-lane">
              <CreateItem
                scope={{ workspaceId: board.workspaceId, kind: "list", boardId: board.id }}
                onCreated={actions.onCreated}
              />
            </div>
          )}
        </div>
      </SortableContext>
      {createPortal(
        <DragOverlay dropAnimation={null} className="drag-preview">
          {sourceCard && sourceLane ? (
            <div className="kanban-card drag-card-preview" aria-hidden="true">
              <CardCover card={sourceCard} list={sourceLane.list} />
              <div className="card-body">
                <strong>{sourceCard.title}</strong>
                <CardBadge card={sourceCard} />
              </div>
            </div>
          ) : (
            sourceList && (
              <div className="drag-list-preview" aria-hidden="true">
                <GripVertical />
                {sourceList.title}
              </div>
            )
          )}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}

function LaneColumn({
  lane,
  lists,
  index,
  boardId,
  readOnly,
  filtered,
  target,
  ...actions
}: {
  lane: Lane;
  lists: KanbanList[];
  index: number;
  boardId: string;
  readOnly: boolean;
  filtered: boolean;
  target: Destination | undefined;
} & Actions) {
  const { list, cards } = lane;
  const sortable = useSortable({
    id: list.id,
    disabled: readOnly || filtered,
    data: { kind: "list", title: list.title },
  });
  const drop = useDroppable({
    id: `lane:${list.id}`,
    disabled: readOnly || filtered,
    data: { kind: "lane", listId: list.id, title: list.title },
  });
  const scope: KanbanScope = { workspaceId: list.workspaceId, kind: "card", boardId, listId: list.id };
  const empty = cards.length === 0 && <li className="lane-empty">{filtered ? "Nenhum resultado" : "Nenhum cartão"}</li>;

  return (
    <section
      className="kanban-lane"
      aria-label={list.title}
      ref={sortable.setNodeRef}
      style={styleFor(sortable)}
      data-dragging={sortable.isDragging}
      data-drop={target?.id === list.id ? target.edge : undefined}
    >
      <div className="lane-surface" data-board-motion data-flip-id={list.id} data-list-id={list.id} tabIndex={-1}>
        <div className="kanban-lane-heading">
          <span className="lane-marker" data-tone={index % 5} aria-hidden="true">
            <Circle />
          </span>
          <h3 aria-label={list.title}>
            <InlineTitle
              value={list.title}
              label={`Renomear lista ${list.title}`}
              onSave={readOnly ? undefined : (title) => actions.onRename(list, title)}
            />
          </h3>
          <span className="kanban-count">
            {cards.length}
            <span className="sr-only"> {cards.length === 1 ? "cartão" : "cartões"}</span>
          </span>
          {!readOnly && (
            <>
              {!filtered && <Handle label={`Arrastar lista ${list.title}`} sortable={sortable} />}
              <Menu
                trigger={
                  <IconButton label={`Ações da lista ${list.title}`}>
                    <Ellipsis />
                  </IconButton>
                }
              >
                <MenuItem
                  icon={<ArrowUp />}
                  disabled={index === 0}
                  onSelect={() => actions.onMove(list, lists[index - 1]?.id ?? null)}
                >
                  Mover para a esquerda
                </MenuItem>
                <MenuItem
                  icon={<ArrowDown />}
                  disabled={index === lists.length - 1}
                  onSelect={() => actions.onMove(list, lists[index + 2]?.id ?? null)}
                >
                  Mover para a direita
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon={<Copy />} onSelect={() => actions.onDuplicate(list)}>
                  Duplicar lista
                </MenuItem>
                <MenuItem icon={<Archive />} danger onSelect={() => actions.onArchive(list)}>
                  Arquivar lista
                </MenuItem>
              </Menu>
            </>
          )}
        </div>
        {filtered ? (
          <ul className="kanban-cards" ref={drop.setNodeRef} data-over={target?.id === `lane:${list.id}`}>
            {cards.map((card) => (
              <CardRow
                key={card.id}
                card={card}
                list={list}
                lists={lists}
                readOnly={readOnly}
                target={target}
                {...actions}
              />
            ))}
            {empty}
          </ul>
        ) : (
          <SortableContext items={cards.map(({ id }) => id)} strategy={verticalListSortingStrategy}>
            <ul className="kanban-cards" ref={drop.setNodeRef} data-over={target?.id === `lane:${list.id}`}>
              {cards.map((card) => (
                <SortableCardRow
                  key={card.id}
                  card={card}
                  list={list}
                  lists={lists}
                  readOnly={readOnly}
                  target={target}
                  {...actions}
                />
              ))}
              {empty}
            </ul>
          </SortableContext>
        )}
        {!readOnly && (
          <div className="lane-composer">
            <CreateItem scope={scope} onCreated={actions.onCreated} />
          </div>
        )}
      </div>
    </section>
  );
}

type CardRowProps = {
  card: KanbanCard;
  list: KanbanList;
  lists: KanbanList[];
  readOnly: boolean;
  target: Destination | undefined;
} & Actions;

type SortableCard = ReturnType<typeof useSortable>;

const CardRow = memo(function CardRow({
  card,
  list,
  lists,
  readOnly,
  target,
  onOpen,
  onComplete,
  onArchive,
  onDuplicate,
  onSaveTemplate,
  onMove,
  selection,
  onSelectCard,
  sortable,
}: CardRowProps & { sortable?: SortableCard }) {
  return (
    <li
      className="card-sortable"
      ref={sortable?.setNodeRef}
      style={sortable ? styleFor(sortable) : undefined}
      data-dragging={sortable?.isDragging}
      data-drop={target?.id === card.id ? target.edge : undefined}
    >
      <div
        className="kanban-card"
        data-board-motion
        data-flip-id={card.id}
        data-completed={card.completed}
        data-selected={selection?.has(card.id)}
      >
        <CardCover card={card} list={list} />
        <div className="card-body">
          <div className="card-primary-row">
            {readOnly && card.completed && (
              <span className="card-completion" role="img" aria-label="Concluído">
                <CircleCheck />
              </span>
            )}
            {!readOnly && selection && (
              <input
                type="checkbox"
                className="card-select"
                aria-label={`Selecionar cartão ${card.title}`}
                checked={selection.has(card.id)}
                disabled={!selection.has(card.id) && selection.size >= 100}
                onChange={() => onSelectCard(card)}
              />
            )}
            {!readOnly && !selection && (
              <IconButton
                className="card-completion"
                label={`Concluir cartão ${card.title}`}
                aria-pressed={card.completed}
                onClick={() => onComplete(card)}
              >
                {card.completed ? <CircleCheck /> : <Circle />}
              </IconButton>
            )}
            <button
              className="kanban-card-title"
              type="button"
              onClick={() => (selection ? onSelectCard(card) : onOpen(card))}
            >
              {card.title}
            </button>
          </div>
          <CardBadge card={card} />
        </div>
        {!readOnly && !selection && (
          <div className="card-quick-actions">
            {sortable && <Handle label={`Arrastar cartão ${card.title}`} sortable={sortable} />}
            <Menu
              trigger={
                <IconButton label={`Ações do cartão ${card.title}`}>
                  <Ellipsis />
                </IconButton>
              }
            >
              <MenuItem icon={<Pencil />} onSelect={() => onOpen(card, true)}>
                Editar título
              </MenuItem>
              <MenuItem icon={<Copy />} onSelect={() => onDuplicate(card)}>
                Duplicar cartão
              </MenuItem>
              <MenuItem icon={<BookmarkPlus />} onSelect={() => onSaveTemplate(card)}>
                Salvar como template
              </MenuItem>
              <MenuItem icon={<Check />} onSelect={() => onComplete(card)}>
                {card.completed ? "Reabrir cartão" : "Concluir cartão"}
              </MenuItem>
              {lists.length > 1 && (
                <>
                  <MenuSeparator />
                  <MenuLabel>Mover para</MenuLabel>
                  {lists
                    .filter(({ id }) => id !== list.id)
                    .map((lane) => (
                      <MenuItem key={lane.id} icon={<ArrowRight />} onSelect={() => onMove(card, null, lane.id)}>
                        {lane.title}
                      </MenuItem>
                    ))}
                </>
              )}
              <MenuSeparator />
              <MenuItem icon={<Archive />} danger onSelect={() => onArchive(card)}>
                Arquivar cartão
              </MenuItem>
            </Menu>
          </div>
        )}
      </div>
    </li>
  );
}, sameCardRow);

function SortableCardRow(props: CardRowProps) {
  const sortable = useSortable({
    id: props.card.id,
    disabled: props.readOnly || Boolean(props.selection),
    data: { kind: "card", listId: props.list.id, title: props.card.title },
  });
  return <CardRow {...props} sortable={sortable} />;
}

function transformKey(sortable: SortableCard | undefined) {
  const transform = sortable?.transform;
  return transform ? `${transform.x}:${transform.y}:${transform.scaleX}:${transform.scaleY}` : "";
}

function sameCardRow(
  previous: CardRowProps & { sortable?: SortableCard },
  next: CardRowProps & { sortable?: SortableCard },
) {
  return (
    Boolean(previous.sortable) === Boolean(next.sortable) &&
    previous.sortable?.isDragging === next.sortable?.isDragging &&
    previous.sortable?.transition === next.sortable?.transition &&
    transformKey(previous.sortable) === transformKey(next.sortable) &&
    previous.card === next.card &&
    previous.list === next.list &&
    previous.readOnly === next.readOnly &&
    previous.selection === next.selection &&
    targetEdge(previous.target, previous.card.id) === targetEdge(next.target, next.card.id) &&
    sameLists(previous.lists, next.lists) &&
    previous.onOpen === next.onOpen &&
    previous.onComplete === next.onComplete &&
    previous.onArchive === next.onArchive &&
    previous.onDuplicate === next.onDuplicate &&
    previous.onSaveTemplate === next.onSaveTemplate &&
    previous.onMove === next.onMove &&
    previous.onSelectCard === next.onSelectCard
  );
}
