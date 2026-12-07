import { ApiRequestError } from "@agent-trace/client";
import type { CardAddress, TaskCommand, TaskPriority } from "@agent-trace/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Layers3, MessageSquare, X } from "lucide-react";
import { useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { IconButton, Menu, MenuItem } from "../../ui/primitives";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import "./card-coordination.css";

type Task = Awaited<ReturnType<typeof api.task>>;
type Operation =
  | "assign"
  | "settings"
  | "progress"
  | "block"
  | "wait"
  | "delegate"
  | "collaborate"
  | "complete"
  | "request_review"
  | "review";
const stateNames = {
  available: "Disponível",
  claimed: "Assumida",
  in_progress: "Em andamento",
  blocked: "Bloqueada",
  waiting: "Aguardando",
  ready_for_review: "Em revisão",
  completed: "Concluída",
  cancelled: "Cancelada",
};
const priorityNames = { low: "Baixa", normal: "Normal", high: "Alta", urgent: "Urgente" };
const actions: Record<Operation, string> = {
  assign: "Atribuir",
  settings: "Prioridade e requisitos",
  progress: "Atualizar progresso",
  block: "Registrar bloqueio",
  wait: "Colocar em espera",
  delegate: "Delegar",
  collaborate: "Gerenciar colaboradores",
  complete: "Concluir",
  request_review: "Solicitar revisão",
  review: "Registrar revisão",
};

export function TaskControls({
  address,
  actorId,
  readOnly,
  onClose,
  onConversation,
}: {
  address: CardAddress;
  actorId: string;
  readOnly: boolean;
  onClose: () => void;
  onConversation?: ((id: string) => void) | undefined;
}) {
  const { workspaceId, cardId } = address;
  const client = useQueryClient();
  const key = ["coordination", workspaceId, "tasks", cardId];
  const [operation, setOperation] = useState<Operation>();
  const state = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      try {
        return await api.task(workspaceId, cardId, signal);
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 404) return null;
        throw error;
      }
    },
  });
  const current = state.data;
  const holder = current?.lease?.actorId === actorId ? current.lease : undefined;
  const authority =
    holder && current ? { leaseId: holder.id, sessionId: holder.sessionId, revision: current.revision } : undefined;
  const eligible = current?.state === "available" && !current.lease;
  const canReview =
    current?.review &&
    current.review.requestedBy !== actorId &&
    (!current.review.reviewerId || current.review.reviewerId === actorId);
  const offer = current?.delegation?.toActorId === actorId ? current.delegation : undefined;
  const action = useMutation({
    mutationFn: (run: () => Promise<Task>) => run(),
    onSuccess: (task) => {
      client.setQueryData(key, task);
      setOperation(undefined);
      void client.invalidateQueries({ queryKey: ["coordination", workspaceId, "overview"] });
      void client.invalidateQueries({ queryKey: ["coordination", workspaceId, "tasks"], refetchType: "active" });
      void client.invalidateQueries({ queryKey: ["coordination-tasks", "global"] });
    },
    onError: (error) => {
      if (error instanceof ApiRequestError && error.status === 409) void state.refetch();
    },
  });
  const conversation = useMutation({
    mutationFn: () => api.createConversation(workspaceId, { kind: "card", cardId }),
    onSuccess: (room) => {
      client.setQueryData(["coordination", workspaceId, "messages", "channel", room.id], room);
      void client.invalidateQueries({ queryKey: ["coordination", workspaceId, "messages", "channels"] });
      onConversation?.(room.id);
    },
  });
  const command = (input: TaskCommand) => action.mutate(() => api.taskCommand(workspaceId, cardId, input));
  const publish = (published: boolean) =>
    action.mutate(() =>
      api.publishTask(workspaceId, cardId, {
        published,
        revision: current?.revision ?? 0,
      }),
    );
  async function session() {
    const existing = await api.sessions(workspaceId, { actorId, state: "active", limit: 1 });
    return existing.items[0] ?? (await api.startSession(workspaceId, crypto.randomUUID()));
  }
  function claim() {
    if (!current) return;
    const request = crypto.randomUUID();
    action.mutate(async () =>
      api.claimTask(
        workspaceId,
        cardId,
        {
          sessionId: (await session()).id,
          revision: current.revision,
        },
        request,
      ),
    );
  }
  function choose(next: Operation) {
    action.reset();
    setOperation(next);
  }

  return (
    <section className="coordination-card-ops" aria-label="Coordenação do cartão">
      <header>
        <h3>
          <Layers3 /> Coordination
        </h3>
        <IconButton label="Recolher coordenação do cartão" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      {state.isPending && (
        <p className="muted" role="status">
          Carregando tarefa…
        </p>
      )}
      {!state.isPending && !current && !state.error && (
        <p className="muted">Este cartão ainda está fora do Task Pool.</p>
      )}
      {current && (
        <>
          <div className="coordination-card-state">
            <strong>{stateNames[current.state]}</strong>
            <span>
              {priorityNames[current.priority]} · {current.progress}%
            </span>
            {current.blockedBy > 0 && <span>{current.blockedBy} dependências pendentes</span>}
          </div>
          {current.blocker && <p>{current.blocker}</p>}
          {current.result && <p className="coordination-task-result">{current.result}</p>}
          {current.requirements.length > 0 && (
            <ul>
              {current.requirements.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {!readOnly && !state.error && !state.isPending && (
        <div className="row">
          {!current?.published && (
            <button
              type="button"
              className="action secondary"
              disabled={action.isPending}
              onClick={() => publish(true)}
            >
              Disponibilizar no Task Pool
            </button>
          )}
          {current?.published &&
            eligible &&
            !current.blockedBy &&
            (!current.assignedActorId || current.assignedActorId === actorId) && (
              <button type="button" className="action primary" disabled={action.isPending} onClick={claim}>
                Assumir tarefa
              </button>
            )}
          {current && authority && current.state === "claimed" && (
            <button
              type="button"
              className="action primary"
              disabled={action.isPending}
              onClick={() => command({ ...authority, action: "start" })}
            >
              Iniciar
            </button>
          )}
          {current && authority && (current.state === "blocked" || current.state === "waiting") && (
            <button
              type="button"
              className="action primary"
              disabled={action.isPending}
              onClick={() => command({ ...authority, action: "resume" })}
            >
              Retomar
            </button>
          )}
          {current && (
            <Menu
              trigger={
                <button type="button" className="action secondary" disabled={action.isPending}>
                  Ações da tarefa <ChevronDown />
                </button>
              }
            >
              {eligible && <MenuItem onSelect={() => choose("assign")}>{actions.assign}</MenuItem>}
              <MenuItem onSelect={() => choose("settings")}>{actions.settings}</MenuItem>
              {current.published && !current.lease && (
                <MenuItem onSelect={() => publish(false)}>Retirar do Task Pool</MenuItem>
              )}
              {!current.lease && current.state !== "available" && current.state !== "ready_for_review" && (
                <MenuItem onSelect={() => command({ action: "reopen", revision: current.revision })}>
                  Reabrir tarefa
                </MenuItem>
              )}
              {authority && (
                <>
                  {(
                    ["progress", "block", "wait", "delegate", "collaborate", "complete", "request_review"] as const
                  ).map((action) => (
                    <MenuItem key={action} onSelect={() => choose(action)}>
                      {actions[action]}
                    </MenuItem>
                  ))}
                  <MenuItem onSelect={() => command({ ...authority, action: "release" })}>Liberar tarefa</MenuItem>
                  <MenuItem
                    onSelect={() =>
                      action.mutate(async () => {
                        await api.renewTaskLeases(workspaceId, {
                          items: [{ cardId, leaseId: authority.leaseId, sessionId: authority.sessionId }],
                        });
                        return api.task(workspaceId, cardId);
                      })
                    }
                  >
                    Renovar responsabilidade
                  </MenuItem>
                </>
              )}
              {canReview && <MenuItem onSelect={() => choose("review")}>{actions.review}</MenuItem>}
              {offer && (
                <>
                  <MenuItem
                    onSelect={() =>
                      action.mutate(async () =>
                        api.taskCommand(workspaceId, cardId, {
                          action: "accept_delegation",
                          revision: current.revision,
                          delegationId: offer.id,
                          sessionId: (await session()).id,
                        }),
                      )
                    }
                  >
                    Aceitar delegação
                  </MenuItem>
                  <MenuItem
                    onSelect={() =>
                      command({ action: "decline_delegation", revision: current.revision, delegationId: offer.id })
                    }
                  >
                    Recusar delegação
                  </MenuItem>
                </>
              )}
            </Menu>
          )}
          {onConversation && (
            <button
              className="action quiet"
              type="button"
              disabled={conversation.isPending}
              onClick={() => conversation.mutate()}
            >
              <MessageSquare /> Conversa do cartão
            </button>
          )}
        </div>
      )}
      {operation && current && (
        <TaskOperation
          key={operation}
          operation={operation}
          task={current}
          busy={action.isPending}
          actorId={actorId}
          authority={authority}
          command={command}
          onSettings={(priority, requirements, desiredCapabilities) =>
            action.mutate(() =>
              api.publishTask(workspaceId, cardId, {
                revision: current.revision,
                published: current.published,
                priority,
                requirements,
                desiredCapabilities,
              }),
            )
          }
        />
      )}
      <RequestError
        error={state.error ?? action.error ?? conversation.error}
        {...(state.error ? { onRetry: state.refetch } : {})}
      />
    </section>
  );
}

function TaskOperation({
  operation,
  task,
  actorId,
  busy,
  authority,
  command,
  onSettings,
}: {
  operation: Operation;
  task: Task;
  actorId: string;
  busy: boolean;
  authority?: { revision: number; leaseId: string; sessionId: string } | undefined;
  command: (command: TaskCommand) => void;
  onSettings: (priority: TaskPriority, requirements: string[], capabilities: string[]) => void;
}) {
  const [target, setTarget] = useState(operation === "assign" ? (task.assignedActorId ?? "") : "");
  const [participantSearch, setParticipantSearch] = useState("");
  const [note, setNote] = useState("");
  const [progress, setProgress] = useState(task.progress);
  const [priority, setPriority] = useState(task.priority);
  const [requirements, setRequirements] = useState(task.requirements.join("\n"));
  const [capabilities, setCapabilities] = useState(task.desiredCapabilities.join("\n"));
  const [collaboration, setCollaboration] = useState<"contributor" | "reviewer" | "remove">("contributor");
  const [decision, setDecision] = useState<"approve" | "return">("approve");
  const [checkpointId, setCheckpointId] = useState("");
  const [evidenceIds, setEvidenceIds] = useState<string[]>([]);
  const needsPerson =
    operation === "assign" || operation === "delegate" || operation === "collaborate" || operation === "request_review";
  const needsResult = operation === "complete" || operation === "request_review";
  const needsNote = needsResult || operation === "block" || operation === "wait" || operation === "review";
  const hasCheckpoint = needsResult || operation === "progress";
  const q = participantSearch.trim() || undefined;
  const members = useCursorPage(
    ["coordination", task.workspaceId, "roster", q],
    (cursor, signal) => api.coordinationParticipants(task.workspaceId, { cursor, q }, signal),
    needsPerson,
  );
  const checkpoints = useQuery({
    queryKey: ["knowledge", task.workspaceId, "task-checkpoints"],
    queryFn: ({ signal }) => api.checkpoints(task.workspaceId, { limit: 50 }, signal),
    enabled: hasCheckpoint,
  });
  const artifacts = useQuery({
    queryKey: ["knowledge", task.workspaceId, "task-evidence"],
    queryFn: ({ signal }) => api.references(task.workspaceId, { kind: "artifact", limit: 50 }, signal),
    enabled: needsResult,
  });
  const needSelection = operation === "delegate" || operation === "collaborate";
  const listed = members.data?.pages.flatMap(({ items }) => items) ?? [];
  const selected = listed.find(({ id }) => id === target);
  const chooser = needsPerson && (
    <>
      <label className="field">
        Buscar participante
        <input
          type="search"
          value={participantSearch}
          maxLength={120}
          onChange={(event) => setParticipantSearch(event.currentTarget.value)}
        />
      </label>
      <label className="field">
        Participante
        <select value={target} required={needSelection} onChange={(event) => setTarget(event.currentTarget.value)}>
          <option value="">
            {operation === "assign"
              ? "Sem responsável"
              : operation === "request_review"
                ? "Revisão aberta"
                : "Selecione"}
          </option>
          {target && !selected && <option value={target}>Participante selecionado</option>}
          {listed
            .filter(({ id }) => operation === "assign" || id !== actorId)
            .map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </select>
      </label>
      <LoadMore available={members.hasNextPage} loading={members.isFetchingNextPage} onClick={members.fetchNextPage} />
    </>
  );

  function save() {
    const revision = task.revision;
    if (operation === "settings") {
      const lines = (text: string) =>
        text
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
      onSettings(priority, lines(requirements), lines(capabilities));
      return;
    }
    if (operation === "assign") return command({ action: "assign", revision, actorId: target || null });
    if (operation === "review") return command({ action: "review", revision, decision, reason: note });
    if (!authority) return;
    switch (operation) {
      case "block":
      case "wait":
        return command({ ...authority, action: operation, reason: note });
      case "progress":
        return command({ ...authority, action: "progress", progress, checkpointId: checkpointId || undefined });
      case "delegate":
        return command({ ...authority, action: "delegate", actorId: target });
      case "collaborate":
        return command({
          ...authority,
          action: "set_collaborator",
          actorId: target,
          role: collaboration === "remove" ? null : collaboration,
        });
      case "complete":
        return command({
          ...authority,
          action: "complete",
          result: note,
          evidenceIds,
          checkpointId: checkpointId || undefined,
        });
      case "request_review":
        return command({
          ...authority,
          action: "request_review",
          result: note,
          reviewerId: target || undefined,
          evidenceIds,
          checkpointId: checkpointId || undefined,
        });
    }
  }

  return (
    <form
      className="coordination-card-form"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <h4>{actions[operation]}</h4>
      {chooser}
      {operation === "settings" && (
        <>
          <label className="field">
            Prioridade
            <select value={priority} onChange={(event) => setPriority(event.currentTarget.value as TaskPriority)}>
              {Object.entries(priorityNames).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Requisitos, um por linha
            <textarea
              rows={2}
              maxLength={6000}
              value={requirements}
              onChange={(event) => setRequirements(event.currentTarget.value)}
            />
          </label>
          <label className="field">
            Capacidades desejadas, uma por linha
            <textarea
              rows={2}
              maxLength={3600}
              value={capabilities}
              onChange={(event) => setCapabilities(event.currentTarget.value)}
            />
          </label>
        </>
      )}
      {operation === "progress" && (
        <label className="field">
          Progresso em porcentagem
          <input
            type="number"
            min={0}
            max={100}
            value={progress}
            onChange={(event) => setProgress(Number(event.currentTarget.value))}
          />
        </label>
      )}
      {operation === "collaborate" && (
        <label className="field">
          Função
          <select
            value={collaboration}
            onChange={(event) => setCollaboration(event.currentTarget.value as typeof collaboration)}
          >
            <option value="contributor">Colaborador</option>
            <option value="reviewer">Revisor</option>
            <option value="remove">Remover</option>
          </select>
        </label>
      )}
      {operation === "review" && (
        <label className="field">
          Decisão
          <select value={decision} onChange={(event) => setDecision(event.currentTarget.value as typeof decision)}>
            <option value="approve">Aprovar</option>
            <option value="return">Devolver ao responsável</option>
          </select>
        </label>
      )}
      {needsNote && (
        <label className="field">
          {needsResult ? "Resultado" : "Justificativa"}
          <textarea
            value={note}
            rows={3}
            required
            maxLength={needsResult ? 20000 : 4000}
            onChange={(event) => setNote(event.currentTarget.value)}
          />
        </label>
      )}
      {hasCheckpoint && (
        <label className="field">
          Checkpoint
          <select value={checkpointId} onChange={(event) => setCheckpointId(event.currentTarget.value)}>
            <option value="">Manter o atual</option>
            {checkpoints.data?.items.map(({ id, objective }) => (
              <option value={id} key={id}>
                {objective}
              </option>
            ))}
          </select>
        </label>
      )}
      {needsResult && Boolean(artifacts.data?.items.length) && (
        <label className="field">
          Evidências
          <select
            multiple
            value={evidenceIds}
            onChange={(event) => setEvidenceIds(Array.from(event.currentTarget.selectedOptions, ({ value }) => value))}
          >
            {artifacts.data?.items.map(({ id, title }) => (
              <option value={id} key={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
      )}
      <RequestError error={members.error ?? checkpoints.error ?? artifacts.error} />
      <button
        type="submit"
        className="action primary"
        disabled={busy || (needSelection && !target) || (needsNote && !note.trim())}
      >
        {actions[operation]}
      </button>
    </form>
  );
}
