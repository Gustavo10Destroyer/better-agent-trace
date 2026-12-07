import type { Actor, SearchResult, Workspace } from "@agent-trace/contracts";
import { ApiRequestError } from "@agent-trace/client";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Activity, FolderSearch, LogOut, PanelLeft, Plus, Search, Users, X } from "lucide-react";
import { IconButton } from "../../ui/primitives";
import { ThemeControl } from "../../ui/ThemeControl";
import { api, useCursorPage } from "../../lib/api";
import { SearchDialog } from "../search/SearchDialog";
import { resultView } from "../knowledge/navigation";
import { Participants } from "../participants/Participants";
import { RequestError, LoadMore } from "./Feedback";
import { WorkspaceOverview } from "./WorkspaceOverview";
import { WorkspaceFeed } from "./WorkspaceFeed";
import { useWorkspaceSelection } from "./selection";

export function WorkspaceShell({
  actor,
  signingOut,
  signOutError,
  onSignOut,
}: {
  actor: Actor;
  signingOut: boolean;
  signOutError: unknown;
  onSignOut: () => void;
}) {
  const savedId = useWorkspaceSelection((state) => state.id);
  const filter = useWorkspaceSelection((state) => state.filter);
  const remember = useWorkspaceSelection((state) => state.select);
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState(false);
  const [navigation, setNavigation] = useState(false);
  const navigationPanel = useRef<HTMLElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [destination, setDestination] = useState<{ request: string; result: SearchResult }>();
  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    function closeOnWide(event: MediaQueryListEvent) {
      if (!event.matches) setNavigation(false);
    }
    query.addEventListener("change", closeOnWide);
    return () => query.removeEventListener("change", closeOnWide);
  }, []);
  useEffect(() => {
    if (!navigation) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = navigationPanel.current;
    const focusable = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((element) => element.getClientRects().length > 0);
    focusable()[0]?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setNavigation(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items.at(-1)!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      trigger?.focus();
    };
  }, [navigation]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k" ||
        document.querySelector('[role="dialog"][data-state="open"]') ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)
      )
        return;
      event.preventDefault();
      setSearchOpen(true);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const queryClient = useQueryClient();
  const listing = useCursorPage(["workspaces", filter], (cursor, signal) =>
    api.workspaces({ status: filter, cursor }, signal),
  );
  const items = listing.data?.pages.flatMap((page) => page.items) ?? [];
  const selectedId = savedId ?? items[0]?.id;
  const selected = useQuery({
    queryKey: ["workspace", selectedId, "detail"],
    queryFn: selectedId && !creating ? ({ signal }) => api.workspace(selectedId, signal) : skipToken,
    retry: false,
  });
  const firstVisibleWorkspace = items[0]?.id ?? null;
  useEffect(() => {
    if (
      actor.limitedToWorkspaces &&
      selected.error instanceof ApiRequestError &&
      selected.error.status === 404 &&
      savedId
    )
      remember(firstVisibleWorkspace === savedId ? null : firstVisibleWorkspace, filter);
  }, [actor.limitedToWorkspaces, selected.error, savedId, firstVisibleWorkspace, remember, filter]);

  function show(id: string, view: "active" | "archived" = "active") {
    remember(id, view);
    setNavigation(false);
    setCreating(false);
    setManaging(false);
    setDestination(undefined);
  }

  function afterCreate(workspace: Workspace) {
    queryClient.setQueryData(["workspace", workspace.id, "detail"], workspace);
    show(workspace.id);
    void queryClient.invalidateQueries({ queryKey: ["workspaces"] });
  }

  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">
        Pular para o conteúdo
      </a>
      <header className="mobile-bar" inert={navigation || undefined}>
        <IconButton
          label="Abrir navegação"
          aria-expanded={navigation}
          aria-controls="workspace-navigation"
          onClick={() => setNavigation(true)}
        >
          <PanelLeft />
        </IconButton>
        <span>Agent Trace</span>
        <IconButton label="Busca global" className="mobile-search" onClick={() => setSearchOpen(true)}>
          <Search />
        </IconButton>
      </header>
      {navigation && <div className="mobile-scrim" aria-hidden="true" onClick={() => setNavigation(false)} />}
      <aside
        className="sidebar"
        id="workspace-navigation"
        ref={navigationPanel}
        data-mobile-open={navigation}
        aria-label="Navegação"
      >
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <Activity />
          </span>
          <span>Agent Trace</span>
          <IconButton className="mobile-close" label="Fechar menu" onClick={() => setNavigation(false)}>
            <X />
          </IconButton>
        </div>
        <button className="action quiet sidebar-search" type="button" onClick={() => setSearchOpen(true)}>
          <span>
            <Search /> Busca global
          </span>
          <kbd aria-hidden="true">{navigator.platform.startsWith("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
        </button>
        {actor.isHost && (
          <button
            type="button"
            className="action quiet sidebar-search"
            aria-current={managing ? "page" : undefined}
            onClick={() => {
              setManaging(true);
              setCreating(false);
              setNavigation(false);
            }}
          >
            <span>
              <Users /> Participantes
            </span>
          </button>
        )}
        <nav className="workspace-nav" aria-label="Workspaces">
          <div className="sidebar-heading">
            <span>Workspaces</span>
            {!actor.limitedToWorkspaces && (
              <IconButton
                label="Criar workspace"
                onClick={() => {
                  setCreating(true);
                  setManaging(false);
                  setNavigation(false);
                }}
              >
                <Plus />
              </IconButton>
            )}
          </div>
          <div className="filter-set" aria-label="Filtro de workspaces" role="group">
            {(["active", "archived"] as const).map((status) => (
              <button
                key={status}
                aria-pressed={filter === status}
                onClick={() => {
                  if (status === filter && !creating) return;
                  if (status !== filter) remember(null, status);
                  setCreating(false);
                }}
              >
                {status === "active" ? "Ativos" : "Arquivados"}
              </button>
            ))}
          </div>
          {listing.isPending && <p className="muted">Carregando workspaces…</p>}
          {listing.isSuccess && items.length === 0 && (
            <p className="muted">Nenhum workspace {filter === "active" ? "ativo" : "arquivado"}.</p>
          )}
          <ul className="workspace-links">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  title={item.name}
                  aria-current={!creating && !managing && selectedId === item.id ? "page" : undefined}
                  onClick={() => show(item.id, filter)}
                >
                  <span className="workspace-glyph" aria-hidden="true">
                    {Array.from(item.name)[0]?.toLocaleUpperCase("pt-BR")}
                  </span>
                  <span>{item.name}</span>
                </button>
              </li>
            ))}
          </ul>
          <RequestError error={listing.error} onRetry={listing.refetch} />
          <LoadMore
            available={listing.hasNextPage}
            loading={listing.isFetchingNextPage}
            onClick={listing.fetchNextPage}
          />
        </nav>
        <ResolveDirectory onResolve={show} />
        <div className="sidebar-footer">
          <div className="sidebar-controls">
            <HostProfile actor={actor} />
            <ThemeControl />
          </div>
          <button className="action quiet sign-out" type="button" onClick={onSignOut} disabled={signingOut}>
            <LogOut /> Desconectar
          </button>
          <RequestError error={signOutError} />
        </div>
      </aside>
      <main className="workspace-content" id="main-content" tabIndex={-1} inert={navigation || undefined}>
        {managing && actor.isHost ? (
          <div className="workspace-stack">
            {selected.data ? (
              <WorkspaceFeed key={selected.data.id} workspaceId={selected.data.id}>
                <Participants workspaceName={selected.data.name} />
              </WorkspaceFeed>
            ) : (
              <Participants />
            )}
          </div>
        ) : creating ? (
          <CreateWorkspace onCreated={afterCreate} onCancel={() => setCreating(false)} />
        ) : selected.data ? (
          <WorkspaceOverview
            key={selected.data.id}
            workspace={selected.data}
            actorId={actor.id}
            isHost={Boolean(actor.isHost)}
            initial={
              destination?.result.workspaceId === selected.data.id
                ? { request: destination.request, view: resultView(destination.result) }
                : undefined
            }
            onArchive={(workspace) => show(workspace.id, workspace.archivedAt ? "archived" : "active")}
          />
        ) : selected.error ? (
          <section className="panel">
            <h1>Workspace indisponível</h1>
            <RequestError error={selected.error} onRetry={selected.refetch} />
          </section>
        ) : selectedId || listing.isPending ? (
          <p className="muted" role="status">
            Carregando workspace…
          </p>
        ) : (
          <section className="panel workspace-empty">
            <h1>
              {filter === "active"
                ? actor.limitedToWorkspaces
                  ? "Nenhum workspace associado"
                  : "Crie seu primeiro workspace"
                : "Workspaces arquivados"}
            </h1>
            {filter === "active" && !actor.limitedToWorkspaces ? (
              <>
                <p className="muted">Reúna os diretórios de um projeto e acompanhe as sessões de trabalho.</p>
                <button type="button" className="action primary" onClick={() => setCreating(true)}>
                  Novo workspace
                </button>
              </>
            ) : filter === "archived" ? (
              <p className="muted">Os workspaces arquivados ficam disponíveis para restauração.</p>
            ) : (
              <p className="muted">Peça ao Host acesso a um workspace.</p>
            )}
          </section>
        )}
      </main>
      {searchOpen && (
        <SearchDialog
          workspaceId={selectedId}
          onClose={() => setSearchOpen(false)}
          onOpen={(result) => {
            show(result.workspaceId, result.workspaceArchived ? "archived" : "active");
            setDestination({ request: crypto.randomUUID(), result });
            setSearchOpen(false);
          }}
        />
      )}
    </div>
  );
}

function CreateWorkspace({ onCreated, onCancel }: { onCreated: (workspace: Workspace) => void; onCancel: () => void }) {
  const action = useMutation({
    mutationFn: (input: { name: string; description: string; key: string }) =>
      api.createWorkspace({ name: input.name, description: input.description }, input.key),
    onSuccess: onCreated,
  });
  return (
    <section className="panel">
      <h1>Novo workspace</h1>
      <form
        className="stack form"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          action.mutate({
            name: String(fields.get("name")),
            description: String(fields.get("description")),
            key: crypto.randomUUID(),
          });
        }}
      >
        <label className="field">
          Nome do workspace
          <input name="name" required maxLength={120} />
        </label>
        <label className="field">
          Descrição
          <textarea name="description" rows={4} maxLength={32_000} />
        </label>
        <div className="row">
          <button className="action primary" disabled={action.isPending}>
            Criar
          </button>
          <button className="action quiet" type="button" onClick={onCancel} disabled={action.isPending}>
            Cancelar
          </button>
        </div>
        <RequestError error={action.error} />
      </form>
    </section>
  );
}

function ResolveDirectory({ onResolve }: { onResolve: (id: string) => void }) {
  const resolve = useMutation({
    mutationFn: (path: string) => api.resolveWorkspace(path),
    onSuccess: (result) => onResolve(result.workspace.id),
  });
  return (
    <details className="sidebar-disclosure">
      <summary>
        <FolderSearch /> Localizar por diretório
      </summary>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          resolve.mutate(String(new FormData(event.currentTarget).get("path")));
        }}
      >
        <label className="field">
          Diretório de trabalho
          <input name="path" required maxLength={4096} spellCheck={false} />
        </label>
        <button className="action secondary" disabled={resolve.isPending}>
          Localizar
        </button>
        <RequestError error={resolve.error} />
      </form>
    </details>
  );
}

function HostProfile({ actor }: { actor: Actor }) {
  const queryClient = useQueryClient();
  const edit = useMutation({
    mutationFn: ({ name, avatar }: { name: string; avatar: string | null }) =>
      api.editActor({ name, avatar, revision: actor.revision }),
    onSuccess: (host) => {
      queryClient.setQueryData(["actor"], host);
      void queryClient.invalidateQueries({ queryKey: ["workspace"] });
    },
  });

  return (
    <details className="sidebar-disclosure profile">
      <summary>
        <span className="avatar-avatar" aria-hidden="true">
          {Array.from(actor.name)[0]?.toLocaleUpperCase("pt-BR")}
        </span>
        {actor.name}
      </summary>
      <form
        className="stack"
        key={actor.revision}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          edit.mutate({ name: String(data.get("name")), avatar: String(data.get("avatar")).trim() || null });
        }}
      >
        <label className="field">
          Nome do perfil
          <input name="name" defaultValue={actor.name} required maxLength={120} />
        </label>
        <label className="field">
          URL do avatar
          <input name="avatar" type="url" defaultValue={actor.avatar ?? ""} maxLength={2048} />
        </label>
        <button className="action secondary" disabled={edit.isPending}>
          Salvar perfil
        </button>
        <RequestError error={edit.error} onRetry={() => queryClient.invalidateQueries({ queryKey: ["actor"] })} />
      </form>
    </details>
  );
}
