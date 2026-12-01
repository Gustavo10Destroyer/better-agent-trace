import type { WorkspaceConnection } from "@agent-trace/client";
import type { KanbanBoard, KanbanItem, KanbanScope, ReferenceView } from "@agent-trace/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Bookmark,
  BookmarkPlus,
  ChevronDown,
  Copy,
  Ellipsis,
  LayoutGrid,
  ListChecks,
  MousePointer2,
  Pencil,
  Search,
  SlidersHorizontal,
  X,
  Zap,
} from "lucide-react";
import { lazy, Suspense, useDeferredValue, useEffect, useState } from "react";
import { api } from "../../lib/api";
import { AutomationsPanel } from "../automations/AutomationsPanel";
import { IconButton, Menu, MenuItem, MenuSeparator, Popover } from "../../ui/primitives";
import { RequestError } from "../workspaces/Feedback";
import { AgentCursors } from "./AgentCursors";
import { ArchivePanel } from "./ArchivePanel";
import { BoardEditor, CreateItem } from "./ItemForms";
import { BoardNavigation, KanbanLanes } from "./KanbanDrag";
import { optimisticMove } from "./board-order";
import type { MoveTarget } from "./board-order";
import { useBoardMotion } from "./use-board-motion";
import { useWorkspaceFeed } from "../workspaces/WorkspaceFeed";
import { BulkToolbar } from "./BulkToolbar";
import { TemplatesDialog } from "./TemplatesDialog";
import type { TemplateMode } from "./TemplatesDialog";

const CardDetails = lazy(() =>
  import("../cards/CardDetailsPanel").then((module) => ({ default: module.CardDetailsPanel })),
);

const connectionLabels: Record<WorkspaceConnection, string> = {
  connecting: "Conectando…",
  live: "Sincronizado",
  reconnecting: "Reconectando…",
  resetting: "Atualizando quadro…",
  unauthorized: "Assinatura indisponível",
};

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("pt-BR");

export function KanbanView({
  workspaceId,
  workspaceName,
  actorId,
  readOnly,
  linkedCard,
  initialBoardId,
  initialListId,
  initialArchive,
  initialTemplate,
}: {
  workspaceId: string;
  workspaceName: string;
  actorId: string;
  readOnly: boolean;
  linkedCard?: ReferenceView | undefined;
  initialBoardId?: string | undefined;
  initialListId?: string | undefined;
  initialArchive?: "boards" | "lists" | undefined;
  initialTemplate?: { id: string; archived: boolean } | undefined;
}) {
  const [selection, select] = useState(linkedCard?.boardId ?? initialBoardId);
  const [editing, setEditing] = useState<KanbanBoard>();
  const [templates, setTemplates] = useState<TemplateMode | undefined>(initialTemplate ? "browse" : undefined);
  const [automationBoard, setAutomationBoard] = useState<string>();
  const [bulkSelection, setBulkSelection] = useState<Set<string>>();
  const [opened, setOpened] = useState<{ id: string; focusTitle?: boolean } | undefined>(
    linkedCard && { id: linkedCard.id },
  );
  const [showArchive, setShowArchive] = useState(Boolean(initialArchive));
  const [showCursors, setShowCursors] = useState(() => {
    try {
      return localStorage.getItem("agent-trace.agent-cursors") !== "off";
    } catch {
      return true;
    }
  });
  const [search, setSearch] = useState("");
  const [completion, setCompletion] = useState("all");
  const [labelId, setLabelId] = useState("");
  const [moving, setMoving] = useState<MoveTarget>();
  const deferredSearch = useDeferredValue(search.trim());
  const client = useQueryClient();
  const queryKey = ["kanban", workspaceId];
  const snapshot = useQuery({
    queryKey: [...queryKey, "snapshot", selection],
    queryFn: ({ signal }) => api.kanbanSnapshot(workspaceId, selection, signal),
    placeholderData: keepPreviousData,
  });
  const { connection } = useWorkspaceFeed();
  const refresh = () => client.invalidateQueries({ queryKey }, { cancelRefetch: false });
  const mutation = useMutation({ mutationFn: (execute: () => Promise<KanbanItem>) => execute(), onSettled: refresh });
  const view = snapshot.data && (moving ? optimisticMove(snapshot.data, moving) : snapshot.data);
  const motion = useBoardMotion(view, !showArchive);
  const activeBoardId = view?.board?.id;
  useEffect(() => {
    if (!initialListId || initialArchive || activeBoardId !== initialBoardId || snapshot.isPlaceholderData) return;
    const list = motion.root.current?.querySelector<HTMLElement>(`[data-list-id="${CSS.escape(initialListId)}"]`);
    list?.scrollIntoView({ block: "nearest", inline: "nearest" });
    list?.focus({ preventScroll: true });
  }, [activeBoardId, initialArchive, initialBoardId, initialListId, motion.root, snapshot.isPlaceholderData]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        document.querySelector('[role="dialog"][data-state="open"], [role="menu"]') ||
        (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]"))
      )
        return;
      if (event.key === "/") {
        const search = motion.root.current?.querySelector<HTMLInputElement>(".board-search input");
        if (!search) return;
        event.preventDefault();
        search.focus();
      }
      if (event.key.toLowerCase() === "n" && !bulkSelection) {
        const create = motion.root.current?.querySelector<HTMLButtonElement>(".lane-composer .create-inline");
        if (!create) return;
        event.preventDefault();
        create.click();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [bulkSelection, motion.root]);

  if (!view)
    return snapshot.isError ? (
      <RequestError error={snapshot.error} onRetry={snapshot.refetch} />
    ) : (
      <p className="page-state muted" role="status">
        Carregando quadros…
      </p>
    );

  const { board, boards, lanes } = view;
  const lists = lanes.map(({ list }) => list);
  const cards = lanes.flatMap((lane) => lane.cards);
  const labels = [
    ...new Map(cards.flatMap((card) => card.preview?.labels ?? []).map((label) => [label.id, label])).values(),
  ].sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
  const scope: KanbanScope = { workspaceId, kind: "board" };
  const frozen = readOnly || snapshot.isPlaceholderData;
  const activeFilters = Number(completion !== "all") + Number(Boolean(labelId));
  const filtered = Boolean(deferredSearch || activeFilters);
  const term = normalize(deferredSearch);
  const shown = filtered
    ? lanes.map((lane) => ({
        ...lane,
        cards: lane.cards.filter(
          (card) =>
            (!term ||
              normalize(card.title).includes(term) ||
              card.id.startsWith(term) ||
              card.preview?.labels.some((label) => normalize(label.title).includes(term))) &&
            (completion === "all" || card.completed === (completion === "done")) &&
            (!labelId || card.preview?.labels.some((label) => label.id === labelId)),
        ),
      }))
    : lanes;

  function scopeOf(item: KanbanItem): KanbanScope {
    if (item.kind === "board") return scope;
    if (item.kind === "list") return { workspaceId, kind: "list", boardId: item.parentId };
    if (!board) throw new Error("A selected board is required for card changes.");
    return { workspaceId, kind: "card", boardId: board.id, listId: item.parentId };
  }

  async function run(execute: () => Promise<KanbanItem>) {
    if (mutation.isPending) return false;
    try {
      await mutation.mutateAsync(execute);
      return true;
    } catch {
      return false;
    }
  }

  async function move(item: KanbanItem, beforeId: string | null, destinationListId?: string) {
    if (mutation.isPending || moving) return;
    motion.capture();
    setMoving({ item, beforeId, destinationListId });
    const moved = await run(() =>
      api.moveKanbanItem(scopeOf(item), item.id, item.revision, beforeId, destinationListId),
    );
    if (!moved) motion.capture();
    setMoving(undefined);
  }
  const rename = (item: KanbanItem, title: string) =>
    run(() => api.editKanbanItem(scopeOf(item), item.id, item.revision, title));
  const archive = (item: KanbanItem) => run(() => api.archiveKanbanItem(scopeOf(item), item.id, item.revision, true));

  function duplicate(item: KanbanItem) {
    if (!board) return;
    const title =
      item.title
        .slice(0, 190)
        .replace(/\p{Surrogate}$/u, "")
        .trimEnd() + " (cópia)";
    const address = { workspaceId, boardId: board.id };
    void run(async () => {
      const key = crypto.randomUUID();
      const copy =
        item.kind === "card"
          ? await api.duplicateCard({ ...address, cardId: item.id }, item.revision, title, key)
          : await api.duplicateCollection(
              address,
              { revision: item.revision, title },
              { key, ...(item.kind === "list" ? { listId: item.id } : {}) },
            );
      if (copy.kind === "board") created(copy);
      return copy;
    });
  }

  function created(item: KanbanItem) {
    if (item.kind === "board") {
      select(item.id);
      setShowArchive(false);
    }
    void refresh();
  }

  function selectBoard(id: string) {
    select(id);
    setSearch("");
    setCompletion("all");
    setLabelId("");
    setShowArchive(false);
    setBulkSelection(undefined);
  }

  const initialCard = opened?.id === linkedCard?.id ? linkedCard : undefined;
  const detailBoardId = initialCard?.boardId ?? board?.id;
  const detailBoardTitle = initialCard?.boardTitle ?? board?.title;
  const checked = bulkSelection && new Set(cards.filter(({ id }) => bulkSelection.has(id)).map(({ id }) => id));
  const visibleIds = shown.flatMap((lane) => lane.cards.map(({ id }) => id));

  return (
    <section className="kanban-view" ref={motion.root} aria-label="Kanban">
      <div className="board-top">
        <div className="board-title-row">
          <div className="board-identity">
            <span className="board-glyph">
              <LayoutGrid />
            </span>
            <div className="board-name">
              <h2 tabIndex={-1}>{board?.title ?? "Quadros"}</h2>
              {board && (
                <p>
                  {lists.length} {lists.length === 1 ? "lista" : "listas"} <span>·</span> {cards.length}{" "}
                  {cards.length === 1 ? "cartão" : "cartões"}
                </p>
              )}
            </div>
            {board && !frozen && (
              <Menu
                trigger={
                  <IconButton label="Ações do quadro">
                    <Ellipsis />
                  </IconButton>
                }
              >
                <MenuItem
                  icon={<Pencil />}
                  onSelect={() => {
                    mutation.reset();
                    setEditing(board);
                  }}
                >
                  Editar quadro
                </MenuItem>
                <MenuItem icon={<Copy />} onSelect={() => duplicate(board)}>
                  Duplicar quadro
                </MenuItem>
                <MenuItem icon={<BookmarkPlus />} onSelect={() => setTemplates({ source: board, boardId: board.id })}>
                  Salvar como template
                </MenuItem>
                <MenuSeparator />
                <MenuItem danger icon={<Archive />} onSelect={() => void archive(board)}>
                  Arquivar quadro
                </MenuItem>
              </Menu>
            )}
          </div>
          <span className="service-status" role="status">
            <span className={connection === "live" ? "service-dot online" : "service-dot"} />
            {connectionLabels[connection]}
          </span>
        </div>
        <div className="board-nav-row">
          <BoardNavigation
            boards={boards}
            selected={board?.id}
            readOnly={frozen}
            onSelect={selectBoard}
            onMove={move}
          />
          {!frozen && (
            <div className="row">
              <IconButton label="Templates" onClick={() => setTemplates("browse")}>
                <Bookmark />
              </IconButton>
              <CreateItem scope={scope} onCreated={created} primary />
            </div>
          )}
        </div>
      </div>
      <div className="kanban-toolbar">
        <span className="board-view-label">
          <LayoutGrid /> Kanban
        </span>
        <div className="board-tools">
          {board && !showArchive && (
            <>
              <label className="board-search">
                <Search />
                <input
                  type="search"
                  aria-label="Buscar cartões"
                  placeholder="Buscar cartões"
                  value={search}
                  onChange={(event) => setSearch(event.currentTarget.value)}
                />
              </label>
              <Popover
                label="Filtros do quadro"
                align="end"
                trigger={
                  <button className="action secondary filter-trigger" data-active={activeFilters > 0}>
                    <SlidersHorizontal /> Filtros{" "}
                    {activeFilters > 0 ? <span className="filter-number">{activeFilters}</span> : <ChevronDown />}
                  </button>
                }
              >
                <div className="stack filter-popover">
                  <label className="field">
                    Conclusão
                    <select value={completion} onChange={(event) => setCompletion(event.currentTarget.value)}>
                      <option value="all">Todos os cartões</option>
                      <option value="open">Em aberto</option>
                      <option value="done">Concluídos</option>
                    </select>
                  </label>
                  <label className="field">
                    Etiqueta
                    <select value={labelId} onChange={(event) => setLabelId(event.currentTarget.value)}>
                      <option value="">Todas as etiquetas</option>
                      {labels.map((label) => (
                        <option key={label.id} value={label.id}>
                          {label.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  {activeFilters > 0 && (
                    <button
                      className="action quiet"
                      onClick={() => {
                        setCompletion("all");
                        setLabelId("");
                      }}
                    >
                      <X /> Limpar filtros
                    </button>
                  )}
                </div>
              </Popover>
            </>
          )}
          <IconButton
            label="Automações do quadro"
            disabled={!board || showArchive || snapshot.isPlaceholderData}
            onClick={() => setAutomationBoard(board?.id)}
          >
            <Zap />
          </IconButton>
          <IconButton
            label="Selecionar cartões"
            aria-pressed={Boolean(checked)}
            disabled={frozen || showArchive || !board}
            onClick={() => setBulkSelection(checked ? undefined : new Set())}
          >
            <ListChecks />
          </IconButton>
          <IconButton
            label="Cursores de agentes"
            aria-pressed={showCursors}
            onClick={() => {
              const next = !showCursors;
              setShowCursors(next);
              try {
                localStorage.setItem("agent-trace.agent-cursors", next ? "on" : "off");
              } catch {
                /* In-memory setting still applies. */
              }
            }}
          >
            <MousePointer2 />
          </IconButton>
          <button
            className="action quiet archive-trigger"
            aria-pressed={showArchive}
            onClick={() => {
              setBulkSelection(undefined);
              setShowArchive(!showArchive);
            }}
          >
            <Archive /> <span>Arquivo</span>
          </button>
        </div>
      </div>
      {checked && board && !frozen && !showArchive && (
        <BulkToolbar
          key={board.id}
          workspaceId={workspaceId}
          boardId={board.id}
          cards={cards.filter(({ id }) => checked.has(id))}
          lists={lists}
          visibleIds={visibleIds}
          onSelect={() => setBulkSelection(new Set(visibleIds.slice(0, 100)))}
          onExit={() => setBulkSelection(undefined)}
          onRefresh={refresh}
        />
      )}
      <RequestError
        error={snapshot.error ?? mutation.error}
        onRetry={async () => {
          mutation.reset();
          await refresh();
        }}
      />
      {showArchive ? (
        <ArchivePanel
          key={board?.id ?? "workspace"}
          workspaceId={workspaceId}
          board={board}
          lists={lists}
          readOnly={frozen}
          initialTarget={board?.id === initialBoardId ? initialArchive : undefined}
          onChanged={refresh}
        />
      ) : board ? (
        <KanbanLanes
          key={board.id}
          board={board}
          lanes={shown}
          readOnly={frozen}
          filtered={filtered || Boolean(checked)}
          onDragStart={motion.stop}
          onMove={move}
          onOpen={(card, focusTitle = false) => setOpened({ id: card.id, focusTitle })}
          onComplete={(card) => {
            const target = scopeOf(card);
            if (target.kind === "card")
              void run(() => api.completeCard(target, card.id, card.revision, !card.completed));
          }}
          onArchive={(item) => void archive(item)}
          onRename={rename}
          onDuplicate={duplicate}
          onSaveTemplate={(card) => setTemplates({ source: card, boardId: board.id })}
          selection={frozen ? undefined : checked}
          onSelectCard={({ id }) =>
            setBulkSelection((current) => {
              if (!current) return current;
              const next = new Set([...current].filter((item) => cards.some((card) => card.id === item)));
              if (next.has(id)) next.delete(id);
              else if (next.size < 100) next.add(id);
              return next;
            })
          }
          onCreated={created}
        />
      ) : (
        <div className="board-empty">
          <span className="board-glyph">
            <LayoutGrid />
          </span>
          <h2>Nenhum quadro neste workspace</h2>
          {!frozen && <p className="muted">Crie um quadro para organizar seus cartões em listas.</p>}
        </div>
      )}
      {board && (
        <AgentCursors
          boardId={board.id}
          root={motion.root}
          active={
            showCursors &&
            connection === "live" &&
            !showArchive &&
            !opened &&
            !editing &&
            !templates &&
            automationBoard !== board.id &&
            !checked &&
            !snapshot.isPlaceholderData
          }
          captureLayout={motion.capture}
        />
      )}
      {editing && (
        <BoardEditor
          board={editing}
          error={mutation.error}
          onClose={() => setEditing(undefined)}
          onSave={(title) => rename(editing, title)}
        />
      )}
      {templates && (
        <TemplatesDialog
          workspaceId={workspaceId}
          current={board ? { board, lists } : undefined}
          initial={initialTemplate}
          readOnly={frozen}
          mode={templates}
          onClose={() => setTemplates(undefined)}
          onCreated={(item) => {
            setTemplates(undefined);
            created(item);
          }}
        />
      )}
      {board && automationBoard === board.id && (
        <AutomationsPanel
          workspaceId={workspaceId}
          board={board}
          lists={lists}
          readOnly={frozen}
          onClose={() => setAutomationBoard(undefined)}
        />
      )}
      {opened && detailBoardId && detailBoardTitle && (
        <Suspense
          fallback={
            <p className="page-state muted" role="status">
              Carregando cartão…
            </p>
          }
        >
          <CardDetails
            key={opened.id}
            address={{ workspaceId, boardId: detailBoardId, cardId: opened.id }}
            boardName={detailBoardTitle}
            workspaceName={workspaceName}
            cards={board?.id === detailBoardId ? cards : []}
            lists={board?.id === detailBoardId ? lists : []}
            actorId={actorId}
            readOnly={readOnly || Boolean(initialCard?.archived)}
            focusTitle={opened.focusTitle}
            onOpen={(card) => setOpened({ id: card.id })}
            onClose={() => setOpened(undefined)}
          />
        </Suspense>
      )}
    </section>
  );
}
