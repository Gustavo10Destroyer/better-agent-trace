import { useState } from "react";
import type { ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  AudioWaveform,
  CircleAlert,
  CircleDashed,
  ChevronDown,
  ChevronRight,
  Clock3,
  GitPullRequest,
  Layers3,
  ListChecks,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  ShieldAlert,
  UsersRound,
} from "lucide-react";
import { DialogPanel, IconButton, Menu, MenuItem, TooltipProvider } from "../../ui/primitives";
import { ThemeControl } from "../../ui/ThemeControl";
import { Avatar } from "./Avatar";
import { Communication } from "./Communication";
import { messages, people, tasks } from "./fixtures";
import type { Channel, Person, Task } from "./fixtures";
import "@fontsource-variable/inter";
import "@fontsource-variable/manrope";
import "../../ui/tokens.css";
import "../../ui/primitives.css";
import "./prototype.css";

const views = ["Em curso", "Task Pool", "Bloqueadas"] as const;
type View = (typeof views)[number];
type Inspector =
  | { type: "task"; id: string }
  | { type: "person"; person: Person }
  | { type: "conflict" }
  | { type: "create" }
  | { type: "assign"; person: Person };

function InspectorPanel(props: Omit<ComponentProps<typeof DialogPanel>, "focusTitle" | "className">) {
  return <DialogPanel className="ct-inspector" focusTitle {...props} />;
}

const statusIcons = {
  Disponível: CircleDashed,
  "Em andamento": Activity,
  Bloqueada: CircleAlert,
  "Em revisão": GitPullRequest,
};

function TaskRow({ task, open }: { task: Task; open: () => void }) {
  const Icon = statusIcons[task.state];
  const owner = people.find(({ id }) => id === task.owner);
  const Priority = task.priority === "Alta" ? ArrowUp : task.priority === "Baixa" ? ArrowDown : null;
  return (
    <button className="ct-task" type="button" onClick={open}>
      <span className="ct-task-icon" data-status={task.state} title={task.state}>
        <Icon />
      </span>
      <span className="ct-task-copy">
        <strong>{task.title}</strong>
        <small>
          {task.id} <span>·</span> {task.workspace === "Atlas" ? task.board : task.workspace} <span>·</span>{" "}
          {task.updated}
        </small>
      </span>
      <span className="ct-priority" data-priority={task.priority}>
        {Priority && <Priority />} {task.priority}
      </span>
      <span className="ct-owner">
        {owner ? (
          <>
            <Avatar person={owner} />
            <span>{owner.name}</span>
          </>
        ) : (
          <span>Sem titular</span>
        )}
      </span>
      <span className="ct-progress">
        {task.state === "Disponível" ? (
          <span>Disponível</span>
        ) : (
          <>
            <progress value={task.progress} max={100} aria-label="Progresso" />
            <span>{task.progress}%</span>
          </>
        )}
      </span>
      <ChevronRight className="ct-row-arrow" />
    </button>
  );
}

function App() {
  const sample = new URLSearchParams(location.search).get("sample");
  const sparse = sample === "empty";
  const [pool, setPool] = useState<Task[]>(() => {
    if (sparse) return [];
    if (sample !== "dense") return tasks;
    return [
      ...tasks,
      ...Array.from({ length: 30 }, (_, index): Task => ({
        ...tasks[index % 6]!,
        id: `QA-${index + 1}`,
        title: `${tasks[index % 6]!.title} · ambiente ${index + 1}`,
      })),
    ];
  });
  const [view, setView] = useState<View>("Em curso");
  const [global, setGlobal] = useState(false);
  const [query, setQuery] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [allPeople, setAllPeople] = useState(false);
  const [conflict, setConflict] = useState(!sparse);
  const [inspector, setInspector] = useState<Inspector>();
  const [channel, setChannel] = useState<Channel>("coordenação");
  const [expanded, setExpanded] = useState(false);
  const [unread, setUnread] = useState(!sparse);
  const [notice, setNotice] = useState("");
  const participants = sparse ? people.filter(({ id }) => id === "rafa") : people;
  const agents = participants.filter((person) => person.integration !== "Humano");
  const atlasTasks = pool.filter(({ workspace }) => workspace === "Atlas");
  const available = atlasTasks.filter(({ state }) => state === "Disponível").length;
  const running = atlasTasks.filter(({ state }) => state === "Em andamento").length;
  const blocked = atlasTasks.filter(({ state }) => state === "Bloqueada").length;
  const inFlight = atlasTasks.length - available;
  const filtered = pool.filter((task) => {
    if ((!global || view !== "Task Pool") && task.workspace !== "Atlas") return false;
    if (view === "Task Pool" && task.state !== "Disponível") return false;
    if (view === "Bloqueadas" && task.state !== "Bloqueada") return false;
    if (view === "Em curso" && task.state === "Disponível") return false;
    return `${task.title} ${task.id} ${task.board}`.toLocaleLowerCase().includes(query.toLocaleLowerCase());
  });
  const selected = inspector?.type === "task" ? pool.find(({ id }) => id === inspector.id) : undefined;

  function showMessages(next: Channel) {
    setChannel(next);
    if (next === "menções") setUnread(false);
    if (window.matchMedia("(max-width: 1040px)").matches) {
      requestAnimationFrame(() => document.getElementById("communications")?.scrollIntoView({ block: "start" }));
    }
  }

  function changeView(next: View) {
    setView(next);
    setQuery("");
  }

  function assign(task: Task, person: Person) {
    setPool((items) =>
      items.map((item) =>
        item.id === task.id ? { ...item, owner: person.id, state: "Em andamento", updated: "agora" } : item,
      ),
    );
    setNotice(`${task.id} atribuído a ${person.name}.`);
  }

  return (
    <div className="ct-app">
      <a className="ct-skip" href="#coordination">
        Pular para o conteúdo
      </a>
      <aside className="ct-sidebar" aria-label="Navegação">
        <div className="ct-brand">
          <span>
            <Activity />
          </span>
          <strong>Agent Trace</strong>
        </div>
        <div className="ct-side-body">
          <div className="ct-workspace">
            <span className="ct-workspace-tile">A</span>
            <span>
              <strong>Atlas</strong>
              <small>Workspace</small>
            </span>
          </div>
          <nav aria-label="Coordination">
            <a className="ct-nav-active" href="#coordination" aria-current="page">
              <AudioWaveform /> Coordination
            </a>
            <a href="#tasks">
              <ListChecks /> Tarefas
            </a>
            <a href="#people">
              <UsersRound /> Participantes
            </a>
            <a href="#communications">
              <MessageSquare /> Comunicação
            </a>
            {conflict && (
              <button type="button" onClick={() => setInspector({ type: "conflict" })}>
                <ShieldAlert /> Conflitos <span className="ct-count">1</span>
              </button>
            )}
          </nav>
        </div>
        <footer className="ct-sidebar-footer">
          <span>Protótipo · Dados de exemplo</span>
          <div>
            <Avatar person={people[3]} />
            <strong>Rafa Lima</strong>
            <ThemeControl />
          </div>
        </footer>
      </aside>
      <main id="coordination" className="ct-main" tabIndex={-1}>
        <header className="ct-topbar">
          <div>
            <span>Atlas</span>
            <ChevronRight />
            <strong>Coordination</strong>
          </div>
          <div className="ct-top-actions">
            <a href="#communications" className="ct-mobile-chat">
              <MessageSquare /> Conversas
            </a>
            <div className="ct-mobile-theme">
              <ThemeControl />
            </div>
          </div>
        </header>
        <div className="ct-heading">
          <div>
            <h1>Coordination</h1>
            <p className="ct-mobile-demo">Dados de exemplo</p>
          </div>
          <button type="button" className="ct-primary" onClick={() => setInspector({ type: "create" })}>
            <Plus /> Nova tarefa
          </button>
        </div>
        <div className="ct-grid" data-expanded={expanded}>
          <div className="ct-work">
            <section className="ct-metrics" aria-label="Visão geral">
              <div>
                <span>
                  <UsersRound /> Agentes conectados
                </span>
                <strong>
                  {agents.filter(({ online }) => online).length}
                  <small> / {agents.length}</small>
                </strong>
              </div>
              <div>
                <span>
                  <Layers3 /> Disponíveis
                </span>
                <strong>{available}</strong>
              </div>
              <div>
                <span>
                  <Activity /> Em execução
                </span>
                <strong>{running}</strong>
              </div>
              <div>
                <span>
                  <CircleAlert /> Bloqueadas
                </span>
                <strong>{blocked}</strong>
              </div>
            </section>
            {conflict && (
              <button className="ct-conflict" type="button" onClick={() => setInspector({ type: "conflict" })}>
                <span className="ct-conflict-icon">
                  <ShieldAlert />
                </span>
                <span>
                  <strong>1 conflito de recursos</strong>
                  <small>
                    Noah solicitou acesso a <code>packages/client/</code>
                  </small>
                </span>
                <span className="ct-conflict-action">
                  Inspecionar <ArrowRight />
                </span>
              </button>
            )}
            <section className="ct-section" id="tasks">
              <div className="ct-section-head">
                <h2>Tarefas</h2>
                <IconButton
                  label="Filtrar tarefas"
                  aria-expanded={filterOpen}
                  onClick={() => setFilterOpen(!filterOpen)}
                >
                  <Search />
                </IconButton>
              </div>
              <div className="ct-tabs" aria-label="Visão das tarefas">
                {views.map((item, index) => (
                  <button type="button" key={item} aria-pressed={view === item} onClick={() => changeView(item)}>
                    {item}
                    <span>
                      {
                        [
                          inFlight,
                          global ? pool.filter(({ state }) => state === "Disponível").length : available,
                          blocked,
                        ][index]
                      }
                    </span>
                  </button>
                ))}
                {view === "Task Pool" && (
                  <Menu
                    trigger={
                      <button className="ct-scope" type="button">
                        {global ? "Todos os workspaces" : "Atlas"} <ChevronDown />
                      </button>
                    }
                  >
                    <MenuItem onSelect={() => setGlobal(false)}>Atlas</MenuItem>
                    <MenuItem onSelect={() => setGlobal(true)}>Todos os workspaces</MenuItem>
                  </Menu>
                )}
              </div>
              {filterOpen && (
                <input
                  className="ct-filter"
                  type="search"
                  placeholder="Buscar por título, ID ou quadro"
                  aria-label="Buscar tarefas"
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setQuery("");
                      setFilterOpen(false);
                    }
                  }}
                />
              )}
              {filtered.length ? (
                <div className="ct-task-list">
                  {filtered.map((task) => (
                    <TaskRow key={task.id} task={task} open={() => setInspector({ type: "task", id: task.id })} />
                  ))}
                </div>
              ) : (
                <div className="ct-empty">
                  <CircleDashed />
                  <div>
                    <strong>{query ? "Nenhuma tarefa encontrada" : "Nenhuma tarefa nesta visão"}</strong>
                    <p>
                      {query
                        ? "Busque por outro título, ID ou quadro."
                        : "As tarefas aparecem aqui conforme entram no fluxo de coordenação."}
                    </p>
                  </div>
                </div>
              )}
            </section>
            <section className="ct-section" id="people">
              <div className="ct-section-head">
                <h2>
                  Participantes <span>{participants.length}</span>
                </h2>
                {participants.length > 4 && (
                  <button
                    className="ct-link-button"
                    type="button"
                    aria-expanded={allPeople}
                    onClick={() => setAllPeople(!allPeople)}
                  >
                    {allPeople ? "Mostrar menos" : "Ver todos"} <ChevronRight />
                  </button>
                )}
              </div>
              {agents.length > 0 && (
                <div className="ct-operational" aria-label="Estados operacionais">
                  {[
                    ["Trabalhando", "active"],
                    ["Ocioso", "neutral"],
                    ["Bloqueado", "danger"],
                    ["Aguardando", "waiting"],
                  ].map(([state, tone]) => (
                    <span key={state} data-tone={tone}>
                      <i />
                      {state} <strong>{agents.filter((person) => person.state === state).length}</strong>
                    </span>
                  ))}
                </div>
              )}
              <div className="ct-people-list">
                {participants.slice(0, allPeople ? undefined : 4).map((person) => (
                  <div className="ct-person" key={person.id}>
                    <button
                      type="button"
                      className="ct-person-main"
                      onClick={() => setInspector({ type: "person", person })}
                    >
                      <Avatar person={person} presence />
                      <span className="ct-person-name">
                        <strong>{person.name}</strong>
                        <small>
                          {person.integration}
                          {person.host && ` · ${person.host}`}
                        </small>
                      </span>
                      <span className="ct-person-status" data-status={person.state}>
                        {person.state === "Sem estado" ? (person.online ? "Conectado" : "Desconectado") : person.state}
                        {person.since && <small>{person.since}</small>}
                      </span>
                      <span className="ct-person-task">{person.task || "—"}</span>
                    </button>
                    <Menu
                      trigger={
                        <IconButton label={`Ações de ${person.name}`}>
                          <MoreHorizontal />
                        </IconButton>
                      }
                    >
                      {person.id !== "rafa" && (
                        <MenuItem icon={<MessageSquare />} onSelect={() => showMessages(person.id)}>
                          Enviar mensagem
                        </MenuItem>
                      )}
                      <MenuItem icon={<ListChecks />} onSelect={() => setInspector({ type: "assign", person })}>
                        Atribuir tarefa
                      </MenuItem>
                      <MenuItem icon={<Activity />} onSelect={() => setInspector({ type: "person", person })}>
                        Inspecionar atividade
                      </MenuItem>
                    </Menu>
                  </div>
                ))}
              </div>
            </section>
          </div>
          <Communication
            channel={channel}
            onChannel={showMessages}
            expanded={expanded}
            onExpand={() => setExpanded(!expanded)}
            participants={participants}
            initial={
              sparse
                ? []
                : sample === "dense"
                  ? [
                      ...messages,
                      ...Array.from({ length: 24 }, (_, index) => ({
                        ...messages[index % 6]!,
                        id: `qa-message-${index + 1}`,
                        channel: "coordenação" as const,
                        text: `${messages[index % 6]!.text} (ambiente ${index + 1})`,
                      })),
                    ]
                  : messages
            }
            unread={unread}
            openTask={(id) => setInspector({ type: "task", id })}
          />
        </div>
        <div className="ct-notice" role="status">
          {notice}
        </div>
      </main>
      {inspector?.type === "person" && (
        <InspectorPanel title={inspector.person.name} onClose={() => setInspector(undefined)}>
          <div className="ct-inspect-profile">
            <Avatar person={inspector.person} presence />
            <div>
              <strong>{inspector.person.integration}</strong>
              <p>{inspector.person.host || "Participante do workspace"}</p>
            </div>
          </div>
          <dl className="ct-properties">
            <div>
              <dt>Conectividade</dt>
              <dd>{inspector.person.online ? "Conectado" : "Desconectado"}</dd>
            </div>
            <div>
              <dt>Estado operacional</dt>
              <dd>
                {inspector.person.state}
                {inspector.person.since && ` · ${inspector.person.since}`}
              </dd>
            </div>
            <div>
              <dt>Tarefa atual</dt>
              <dd>
                {inspector.person.task ? (
                  <button
                    className="ct-link-button"
                    type="button"
                    onClick={() => setInspector({ type: "task", id: inspector.person.task })}
                  >
                    {inspector.person.task} <ArrowRight />
                  </button>
                ) : (
                  "Nenhuma"
                )}
              </dd>
            </div>
            <div>
              <dt>Recursos reservados</dt>
              <dd>
                {inspector.person.resources.length
                  ? inspector.person.resources.map((path) => <code key={path}>{path}</code>)
                  : "Nenhum"}
              </dd>
            </div>
          </dl>
          <div className="ct-inspect-actions">
            {inspector.person.id !== "rafa" && (
              <button
                className="ct-primary"
                type="button"
                onClick={() => {
                  showMessages(inspector.person.id);
                  setInspector(undefined);
                }}
              >
                <MessageSquare /> Enviar mensagem
              </button>
            )}
            <button
              className="ct-secondary"
              type="button"
              onClick={() => setInspector({ type: "assign", person: inspector.person })}
            >
              Atribuir tarefa
            </button>
          </div>
        </InspectorPanel>
      )}
      {inspector?.type === "assign" && (
        <InspectorPanel title={`Atribuir tarefa a ${inspector.person.name}`} onClose={() => setInspector(undefined)}>
          {atlasTasks
            .filter(({ state }) => state === "Disponível")
            .map((task) => (
              <button
                className="ct-assignment ct-secondary"
                type="button"
                key={task.id}
                onClick={() => {
                  assign(task, inspector.person);
                  setInspector(undefined);
                  changeView("Em curso");
                }}
              >
                <ListChecks /> {task.title}
              </button>
            ))}
          {available === 0 && <p>Nenhuma tarefa disponível no Atlas.</p>}
        </InspectorPanel>
      )}
      {selected && (
        <InspectorPanel title={selected.title} onClose={() => setInspector(undefined)}>
          <p className="ct-inspect-meta">
            {selected.id} · {selected.workspace} / {selected.board}
          </p>
          <p>{selected.summary}</p>
          <dl className="ct-properties">
            <div>
              <dt>Estado</dt>
              <dd>{selected.state}</dd>
            </div>
            <div>
              <dt>Prioridade</dt>
              <dd>{selected.priority}</dd>
            </div>
            <div>
              <dt>Responsável</dt>
              <dd>{people.find(({ id }) => id === selected.owner)?.name ?? "Sem responsável"}</dd>
            </div>
            <div>
              <dt>Progresso</dt>
              <dd>{selected.progress}%</dd>
            </div>
            <div>
              <dt>Dependências</dt>
              <dd>
                {selected.dependencies?.length
                  ? selected.dependencies.map((id) => (
                      <button
                        key={id}
                        className="ct-link-button"
                        type="button"
                        onClick={() => setInspector({ type: "task", id })}
                      >
                        {id} <ArrowRight />
                      </button>
                    ))
                  : "Nenhuma"}
              </dd>
            </div>
            <div>
              <dt>
                <Clock3 /> Última atividade
              </dt>
              <dd>{selected.updated}</dd>
            </div>
          </dl>
          {selected.checkpoint && (
            <div className="ct-checkpoint">
              <strong>Último checkpoint</strong>
              <p>{selected.checkpoint}</p>
            </div>
          )}
          {selected.state === "Disponível" && (
            <button
              className="ct-primary"
              type="button"
              onClick={() => {
                assign(selected, people[3]);
                setInspector(undefined);
                changeView("Em curso");
              }}
            >
              Assumir tarefa
            </button>
          )}
        </InspectorPanel>
      )}
      {inspector?.type === "conflict" && (
        <InspectorPanel title="Conflito de recursos" onClose={() => setInspector(undefined)}>
          <p>
            Noah solicitou acesso a <code>packages/client/</code> para trabalhar em{" "}
            <button
              className="ct-link-button"
              type="button"
              onClick={() => setInspector({ type: "task", id: "AT-147" })}
            >
              AT-147
            </button>
            .
          </p>
          <dl className="ct-properties">
            <div>
              <dt>Reserva</dt>
              <dd>Exclusiva · Íris</dd>
            </div>
            <div>
              <dt>Recurso sobreposto</dt>
              <dd>
                <code>packages/client/src/workspace-stream.ts</code>
              </dd>
            </div>
            <div>
              <dt>Expiração</dt>
              <dd>Em 7 min</dd>
            </div>
          </dl>
          <p>A reserva comunica uma intenção entre participantes que seguem o protocolo.</p>
          <div className="ct-inspect-actions">
            <button
              className="ct-primary"
              type="button"
              onClick={() => {
                showMessages("iris");
                setInspector(undefined);
              }}
            >
              <MessageSquare /> Falar com Íris
            </button>
            <button
              className="ct-secondary"
              type="button"
              onClick={() => {
                setConflict(false);
                setInspector(undefined);
                setNotice("Conflito dispensado nesta visualização.");
              }}
            >
              Dispensar aviso
            </button>
          </div>
        </InspectorPanel>
      )}
      {inspector?.type === "create" && (
        <InspectorPanel title="Nova tarefa" onClose={() => setInspector(undefined)}>
          <form
            className="ct-create"
            onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              const title = String(fields.get("title") ?? "").trim();
              if (!title) return;
              const id = `AT-${160 + pool.length}`;
              setPool([
                ...pool,
                {
                  id,
                  title,
                  board: "Plataforma",
                  workspace: "Atlas",
                  state: "Disponível",
                  priority: "Normal",
                  progress: 0,
                  updated: "agora",
                  summary: String(fields.get("summary") ?? ""),
                },
              ]);
              setInspector(undefined);
              changeView("Task Pool");
              setNotice(`${id} disponível no Task Pool.`);
            }}
          >
            <label>
              Título
              <input name="title" required maxLength={200} />
            </label>
            <label>
              Resumo
              <textarea name="summary" rows={3} />
            </label>
            <p>Cartão em Atlas / Plataforma. Disponível no Task Pool.</p>
            <button className="ct-primary" type="submit">
              <Plus /> Criar cartão
            </button>
          </form>
        </InspectorPanel>
      )}
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing prototype root.");
createRoot(root).render(
  <TooltipProvider delayDuration={350}>
    <App />
  </TooltipProvider>,
);
