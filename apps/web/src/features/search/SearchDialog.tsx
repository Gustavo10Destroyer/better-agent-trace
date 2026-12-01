import type { SearchKind, SearchQuery, SearchResult } from "@agent-trace/contracts";
import { ArrowUpRight, Search } from "lucide-react";
import { useDeferredValue, useRef, useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { DialogPanel } from "../../ui/primitives";
import { LoadMore, RequestError } from "../workspaces/Feedback";

const kinds: Record<SearchKind, string> = {
  workspace: "Workspace",
  board: "Quadro",
  list: "Lista",
  card: "Cartão",
  trace: "Registro",
  checkpoint: "Checkpoint",
  artifact: "Artefato",
  template: "Template",
};

export function SearchDialog({
  workspaceId,
  onClose,
  onOpen,
}: {
  workspaceId?: string | undefined;
  onClose: () => void;
  onOpen: (result: SearchResult) => void;
}) {
  const [input, setInput] = useState("");
  const q = useDeferredValue(input.trim());
  const [scope, setScope] = useState(workspaceId);
  const [boardId, setBoard] = useState("");
  const [kind, setKind] = useState<SearchKind>();
  const [status, setStatus] = useState<SearchQuery["status"]>("active");
  const [completion, setCompletion] = useState<SearchQuery["completion"]>();
  const results = useRef<HTMLUListElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const query = { q, workspaceId: scope, boardId: boardId || undefined, kind, status, completion };
  const found = useCursorPage(
    ["search", query],
    (cursor, signal) => api.search({ ...query, cursor }, signal),
    Boolean(q),
  );
  const boards = useCursorPage(
    ["kanban", scope, "search-boards"],
    (cursor, signal) => api.kanbanItems({ kind: "board", workspaceId: scope! }, { cursor }, signal),
    Boolean(scope),
  );
  const items = found.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <DialogPanel title="Busca global" className="search-dialog" onClose={onClose}>
      <div
        className="stack"
        onKeyDown={(event) => {
          const focused = event.target as HTMLElement;
          const inResults = results.current?.contains(focused);
          if (focused !== search.current && !inResults) return;
          if (event.key === "Enter" && focused === search.current && items[0]) {
            event.preventDefault();
            onOpen(items[0]);
          }
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          const buttons = Array.from(results.current?.querySelectorAll("button") ?? []);
          const current = buttons.indexOf(focused as HTMLButtonElement);
          const index = current + (event.key === "ArrowDown" ? 1 : -1);
          if (!buttons.length || (current < 0 && event.key === "ArrowUp")) return;
          event.preventDefault();
          (buttons[index] ?? (index < 0 ? search.current : buttons.at(-1)))?.focus();
        }}
      >
        <label className="board-search search-query">
          <Search />
          <input
            autoFocus
            ref={search}
            type="search"
            maxLength={200}
            aria-label="Buscar em todo o Agent Trace"
            placeholder="Buscar títulos, descrições e registros"
            value={input}
            onChange={(event) => setInput(event.currentTarget.value)}
          />
        </label>
        <div className="search-filters">
          {workspaceId && (
            <label className="field">
              Workspace
              <select
                value={scope ?? ""}
                onChange={(event) => {
                  setScope(event.currentTarget.value || undefined);
                  setBoard("");
                }}
              >
                <option value={workspaceId}>Workspace atual</option>
                <option value="">Todos os workspaces</option>
              </select>
            </label>
          )}
          {scope && (
            <div>
              <label className="field">
                Quadro
                <select value={boardId} onChange={(event) => setBoard(event.currentTarget.value)}>
                  <option value="">Todos os quadros</option>
                  {boards.data?.pages
                    .flatMap((page) => page.items)
                    .map(({ id, title }) => (
                      <option key={id} value={id}>
                        {title}
                      </option>
                    ))}
                </select>
              </label>
              {boards.hasNextPage && (
                <button className="action quiet" type="button" onClick={() => void boards.fetchNextPage()}>
                  Mais quadros
                </button>
              )}
            </div>
          )}
          <label className="field">
            Tipo
            <select
              value={kind ?? ""}
              onChange={(event) => {
                setKind((event.currentTarget.value || undefined) as SearchKind | undefined);
                setCompletion(undefined);
              }}
            >
              <option value="">Todos os tipos</option>
              {Object.entries(kinds).map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Estado
            <select value={status} onChange={(event) => setStatus(event.currentTarget.value as SearchQuery["status"])}>
              <option value="active">Ativos</option>
              <option value="archived">Arquivados</option>
              <option value="all">Todos</option>
            </select>
          </label>
          {kind === "card" && (
            <label className="field">
              Conclusão
              <select
                value={completion ?? ""}
                onChange={(event) =>
                  setCompletion((event.currentTarget.value || undefined) as SearchQuery["completion"])
                }
              >
                <option value="">Todos os cartões</option>
                <option value="open">Em aberto</option>
                <option value="done">Concluídos</option>
              </select>
            </label>
          )}
        </div>
        {q && found.isPending && (
          <p className="muted" role="status">
            Buscando…
          </p>
        )}
        {q && found.isSuccess && !items.length && (
          <p className="muted" role="status">
            Nenhum resultado encontrado.
          </p>
        )}
        <ul ref={results} className="record-list search-results">
          {items.map((item) => (
            <li key={item.id}>
              <button type="button" className="record-row" onClick={() => onOpen(item)}>
                <span className="record-main">
                  <strong>{item.title}</strong>
                  <span className="muted">
                    {[kinds[item.kind], item.workspaceTitle, item.boardTitle !== item.title && item.boardTitle]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {item.archived && <span className="status-pill">Arquivado</span>}
                <ArrowUpRight />
              </button>
            </li>
          ))}
        </ul>
        <RequestError error={found.error ?? (scope ? boards.error : null)} onRetry={found.refetch} />
        <LoadMore available={found.hasNextPage} loading={found.isFetchingNextPage} onClick={found.fetchNextPage} />
        <p className="search-shortcuts muted">
          <kbd>↑</kbd> <kbd>↓</kbd> Navegar <kbd>Enter</kbd> Abrir <kbd>Esc</kbd> Fechar
        </p>
      </div>
    </DialogPanel>
  );
}
