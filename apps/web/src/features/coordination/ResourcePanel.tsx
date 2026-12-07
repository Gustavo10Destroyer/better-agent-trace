import type { CoordinationParticipant, ReservationMode, ReservationResource } from "@agent-trace/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Plus, ShieldAlert, X } from "lucide-react";
import { useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { DialogPanel, IconButton, Menu, MenuItem } from "../../ui/primitives";
import { LoadMore, RequestError } from "../workspaces/Feedback";

const modeLabels = { shared: "Compartilhada", exclusive: "Exclusiva", advisory: "Informativa" };
const resourceLabels = {
  file: "Arquivo",
  directory: "Diretório",
  branch: "Branch",
  module: "Módulo",
  service: "Serviço",
  database: "Banco de dados",
  custom: "Personalizado",
};
const endLabels = {
  released: "Liberada",
  administrative: "Liberada pelo Host",
  expired: "Expirada",
  session_ended: "Sessão encerrada",
};
type View = "active" | "conflicts" | "history";
type Reservation = Awaited<ReturnType<typeof api.reservations>>["items"][number];
type Request = Awaited<ReturnType<typeof api.reservationAccessRequests>>["items"][number];
const expireTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function ResourcePanel({
  workspaceId,
  actorId,
  isHost,
  people,
  initial,
  readOnly,
  onClose,
}: {
  workspaceId: string;
  actorId: string;
  isHost: boolean;
  people: Map<string, CoordinationParticipant>;
  initial: View;
  readOnly: boolean;
  onClose: () => void;
}) {
  const [view, setView] = useState(initial);
  const [create, setCreate] = useState(false);
  const client = useQueryClient();
  const root = ["coordination", workspaceId, "resources"];
  const reservations = useCursorPage([...root, "leases", view], (cursor, signal) =>
    api.reservations(
      workspaceId,
      {
        cursor,
        state: view === "history" ? "history" : "active",
        conflicts: view === "conflicts" ? true : undefined,
      },
      signal,
    ),
  );
  const access = useCursorPage([...root, "requests"], (cursor, signal) =>
    api.reservationAccessRequests(workspaceId, { cursor }, signal),
  );
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: root }),
      client.invalidateQueries({ queryKey: ["coordination", workspaceId, "overview"] }),
    ]);
  }
  const items = reservations.data?.pages.flatMap(({ items }) => items) ?? [];
  const requests = access.data?.pages.flatMap(({ items }) => items) ?? [];
  return (
    <DialogPanel
      title="Reservas de recursos"
      className="coordination-inspector coordination-resource-panel"
      onClose={onClose}
      focusTitle
    >
      <div className="stack">
        <div className="row coordination-resource-tabs" aria-label="Visões de reservas">
          {(
            [
              ["active", "Ativas"],
              ["conflicts", "Conflitos"],
              ["history", "Histórico"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="action quiet"
              aria-pressed={view === id}
              onClick={() => setView(id)}
            >
              {label}
            </button>
          ))}
          {!readOnly && (
            <button
              type="button"
              className="action secondary"
              aria-expanded={create}
              onClick={() => setCreate(!create)}
            >
              <Plus /> Nova reserva
            </button>
          )}
        </div>
        {create && (
          <ReserveForm
            workspaceId={workspaceId}
            onSuccess={() => {
              setCreate(false);
              setView("active");
              void refresh();
            }}
          />
        )}
        {reservations.isSuccess && !items.length && (
          <p className="muted">
            {view === "conflicts"
              ? "Nenhum conflito registrado em suas reservas ativas."
              : view === "history"
                ? "Nenhuma reserva no histórico."
                : "Nenhuma reserva ativa."}
          </p>
        )}
        {items.map((reservation) => (
          <ReservationRow
            key={reservation.id}
            reservation={reservation}
            actorId={actorId}
            isHost={isHost}
            readOnly={readOnly || view === "history"}
            owner={people.get(reservation.actorId)?.name}
            onChange={refresh}
          />
        ))}
        <LoadMore
          available={reservations.hasNextPage}
          loading={reservations.isFetchingNextPage}
          onClick={reservations.fetchNextPage}
        />
        {requests.length > 0 && <h3>Solicitações de acesso</h3>}
        {requests.map((request) => (
          <AccessRow
            key={request.id}
            request={request}
            name={people.get(request.requesterId)?.name}
            canDecide={!readOnly && request.holderId === actorId}
            onChange={refresh}
          />
        ))}
        <LoadMore available={access.hasNextPage} loading={access.isFetchingNextPage} onClick={access.fetchNextPage} />
        <RequestError error={reservations.error ?? access.error} />
      </div>
    </DialogPanel>
  );
}

function ReservationRow({
  reservation,
  actorId,
  isHost,
  readOnly,
  owner,
  onChange,
}: {
  reservation: Reservation;
  actorId: string;
  isHost: boolean;
  readOnly: boolean;
  owner?: string | undefined;
  onChange: () => Promise<void>;
}) {
  const [operation, setOperation] = useState<"request" | "release">();
  const [reason, setReason] = useState("");
  const mine = actorId === reservation.actorId;
  const canRelease = mine || isHost;
  const mutate = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => {
      setOperation(undefined);
      setReason("");
      void onChange();
    },
  });
  return (
    <article className="coordination-reservation">
      <header>
        <div>
          <strong>{owner ?? "Participante"}</strong>
          <span>
            {modeLabels[reservation.mode]} ·{" "}
            {reservation.endReason
              ? endLabels[reservation.endReason]
              : `Até ${expireTime.format(new Date(reservation.expiresAt))}`}
          </span>
        </div>
        {!readOnly && !reservation.endedAt && (
          <Menu
            trigger={
              <button className="action quiet" type="button" disabled={mutate.isPending}>
                Ações <ChevronDown />
              </button>
            }
          >
            {!mine && <MenuItem onSelect={() => setOperation("request")}>Solicitar acesso</MenuItem>}
            {mine && (
              <MenuItem
                onSelect={() => mutate.mutate(() => api.renewReservation(reservation.workspaceId, reservation.id))}
              >
                Renovar
              </MenuItem>
            )}
            {canRelease && <MenuItem onSelect={() => setOperation("release")}>Liberar reserva</MenuItem>}
          </Menu>
        )}
      </header>
      <ul>
        {reservation.resources.map((resource) => (
          <li key={JSON.stringify(resource)}>
            <span>{resourceLabels[resource.kind]}</span> <code>{resource.key}</code>
          </li>
        ))}
      </ul>
      {reservation.detail && <p>{reservation.detail}</p>}
      {operation && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (operation === "request")
              mutate.mutate(() => api.requestReservationAccess(reservation.workspaceId, reservation.id, { reason }));
            else
              mutate.mutate(() =>
                api.releaseReservation(reservation.workspaceId, reservation.id, { reason: reason.trim() || undefined }),
              );
          }}
        >
          <label className="field">
            {operation === "request" ? "Motivo do acesso" : "Motivo da liberação"}
            <textarea
              value={reason}
              onChange={(event) => setReason(event.currentTarget.value)}
              rows={2}
              maxLength={500}
              required={operation === "request" || !mine}
            />
          </label>
          <div className="row">
            <button className="action primary" type="submit" disabled={mutate.isPending}>
              {operation === "request" ? "Solicitar acesso" : "Confirmar liberação"}
            </button>
            <button className="action quiet" type="button" onClick={() => setOperation(undefined)}>
              Cancelar
            </button>
          </div>
        </form>
      )}
      <RequestError error={mutate.error} />
    </article>
  );
}

function AccessRow({
  request,
  name,
  canDecide,
  onChange,
}: {
  request: Request;
  name?: string | undefined;
  canDecide: boolean;
  onChange: () => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const action = useMutation({
    mutationFn: (decision: "approved" | "declined") =>
      api.decideReservationAccess(request.workspaceId, request.id, {
        decision,
        note: note.trim() || undefined,
      }),
    onSuccess: onChange,
  });
  return (
    <article className="coordination-reservation">
      <header>
        <div>
          <strong>{name ?? "Participante"}</strong>
          <span>
            {request.state === "pending"
              ? "Aguardando decisão"
              : request.state === "approved"
                ? "Aprovada"
                : "Recusada"}
          </span>
        </div>
      </header>
      <p>{request.reason}</p>
      {request.note && <p className="muted">{request.note}</p>}
      {canDecide && request.state === "pending" && (
        <>
          <label className="field">
            Nota sobre a decisão
            <input value={note} maxLength={500} onChange={(event) => setNote(event.currentTarget.value)} />
          </label>
          <div className="row">
            <button
              type="button"
              className="action primary"
              disabled={action.isPending}
              onClick={() => action.mutate("approved")}
            >
              Aprovar acesso
            </button>
            <button
              type="button"
              className="action secondary"
              disabled={action.isPending}
              onClick={() => action.mutate("declined")}
            >
              Recusar
            </button>
          </div>
        </>
      )}
      <RequestError error={action.error} />
    </article>
  );
}

type Entry = { id: string; kind: ReservationResource["kind"]; key: string; repositoryId: string };
const blank = (): Entry => ({ id: crypto.randomUUID(), kind: "file", key: "", repositoryId: "" });
function repositoryResource(kind: ReservationResource["kind"]) {
  return kind === "file" || kind === "directory" || kind === "branch" || kind === "module";
}

function ReserveForm({ workspaceId, onSuccess }: { workspaceId: string; onSuccess: () => void }) {
  const [entries, setEntries] = useState<Entry[]>(() => [blank()]);
  const [mode, setMode] = useState<ReservationMode>("exclusive");
  const repositories = useCursorPage(["coordination", workspaceId, "resources", "repositories"], (cursor, signal) =>
    api.coordinationRepositories(workspaceId, { cursor }, signal),
  );
  const list = repositories.data?.pages.flatMap(({ items }) => items) ?? [];
  const preview = useMutation({
    mutationFn: (resources: ReservationResource[]) => api.resourceConflicts(workspaceId, { mode, resources }),
  });
  const reserve = useMutation({
    mutationFn: (resources: ReservationResource[]) =>
      api.reserveResources(workspaceId, { mode, resources }, crypto.randomUUID()),
    onSuccess,
  });
  const resources = entries.map(({ kind, key, repositoryId }): ReservationResource =>
    repositoryResource(kind)
      ? { kind: kind as "file" | "directory" | "branch" | "module", repositoryId, key }
      : { kind: kind as "service" | "database" | "custom", key },
  );
  const ready = entries.every(
    ({ kind, key, repositoryId }) => key.trim() && (!repositoryResource(kind) || repositoryId),
  );
  function update(id: string, patch: Partial<Entry>) {
    preview.reset();
    setEntries(entries.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  }
  return (
    <form
      className="stack coordination-resource-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) reserve.mutate(resources);
      }}
    >
      <label className="field">
        Modalidade
        <select
          value={mode}
          onChange={(event) => {
            setMode(event.currentTarget.value as ReservationMode);
            preview.reset();
          }}
        >
          {Object.entries(modeLabels).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {entries.map((entry) => (
        <div className="coordination-resource-fields" key={entry.id}>
          <label className="field">
            Tipo
            <select
              value={entry.kind}
              onChange={(event) =>
                update(entry.id, {
                  kind: event.currentTarget.value as Entry["kind"],
                })
              }
            >
              {Object.entries(resourceLabels).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {repositoryResource(entry.kind) && (
            <label className="field">
              Repositório
              <select
                value={entry.repositoryId}
                required
                onChange={(event) => update(entry.id, { repositoryId: event.currentTarget.value })}
              >
                <option value="">Selecione</option>
                {list.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            Recurso
            <input
              value={entry.key}
              required
              maxLength={512}
              onChange={(event) => update(entry.id, { key: event.currentTarget.value })}
            />
          </label>
          {entries.length > 1 && (
            <IconButton
              label="Remover recurso do lote"
              onClick={() => {
                setEntries(entries.filter(({ id }) => id !== entry.id));
                preview.reset();
              }}
            >
              <X />
            </IconButton>
          )}
        </div>
      ))}
      <LoadMore
        available={repositories.hasNextPage}
        loading={repositories.isFetchingNextPage}
        onClick={repositories.fetchNextPage}
      />
      <div className="row">
        <button
          type="button"
          className="action quiet"
          disabled={entries.length >= 50}
          onClick={() => {
            setEntries([...entries, blank()]);
            preview.reset();
          }}
        >
          <Plus /> Acrescentar recurso
        </button>
        <button
          type="button"
          className="action secondary"
          disabled={!ready || preview.isPending}
          onClick={() => preview.mutate(resources)}
        >
          <ShieldAlert /> Verificar conflitos
        </button>
        <button type="submit" className="action primary" disabled={!ready || reserve.isPending}>
          Reservar lote
        </button>
      </div>
      {preview.data && (
        <p role="status">
          {preview.data.conflicts.length
            ? `${preview.data.conflicts.length}${preview.data.truncated ? "+" : ""} sobreposições, ${preview.data.conflicts.filter(({ blocking }) => blocking).length} com bloqueio.`
            : "Nenhuma sobreposição registrada."}
        </p>
      )}
      <RequestError error={repositories.error ?? preview.error ?? reserve.error} />
    </form>
  );
}
