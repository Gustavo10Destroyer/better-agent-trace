import type { CreateParticipant, EditParticipant, Participant, WorkspaceRole } from "@agent-trace/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Copy,
  Ellipsis,
  History,
  KeyRound,
  Pencil,
  Plus,
  Shield,
  UserRound,
  UserRoundCheck,
  UserRoundX,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { api, useCursorPage } from "../../lib/api";
import { DialogPanel, IconButton, Menu, MenuItem, MenuSeparator } from "../../ui/primitives";
import { KnowledgeFrame, knowledgeDate } from "../knowledge/KnowledgeControls";
import { AgentHistory } from "../knowledge/AgentHistory";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import { useOptionalWorkspaceFeed } from "../workspaces/WorkspaceFeed";
import "./participants.css";

const participantsKey = ["participants"];
type Kind = Participant["type"];
type Edit = { type: Kind; participant?: Participant };
type Access = Participant["memberships"][number];

function displayDate(value: string | null) {
  return value ? knowledgeDate.format(new Date(value)) : "Sem registro";
}

export function Participants({ workspaceName }: { workspaceName?: string }) {
  const [tab, setTab] = useState<Kind>("agent");
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyButton = useRef<HTMLButtonElement>(null);
  const [edit, setEdit] = useState<Edit>();
  const [confirm, setConfirm] = useState<{ participant: Participant; action: "issue" | "revoke" | "deactivate" }>();
  const [credential, setCredential] = useState<{ name: string; token: string }>();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const feed = useOptionalWorkspaceFeed();
  const queryClient = useQueryClient();
  const listing = useCursorPage([...participantsKey, tab], (cursor, signal) =>
    api.participants(tab, { cursor }, signal),
  );
  const profiles = listing.data?.pages.flatMap(({ items }) => items) ?? [];
  const online = new Set(feed?.agents.map(({ id }) => id));
  const presenceSignature = [...online].sort().join(",");
  const connection = feed?.connection;
  useEffect(() => {
    if (connection === "live") void queryClient.invalidateQueries({ queryKey: participantsKey });
  }, [connection, presenceSignature, queryClient]);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: participantsKey });
    void queryClient.invalidateQueries({ queryKey: ["actors"] });
  };
  const action = useMutation({
    mutationFn: async ({
      participant,
      operation,
    }: {
      participant: Participant;
      operation: "issue" | "revoke" | "deactivate" | "activate";
    }) => {
      const { id, revision } = participant;
      switch (operation) {
        case "issue": {
          const { token } = await api.issueParticipantCredential(id, revision);
          setCopied(false);
          setCopyFailed(false);
          setCredential({ name: participant.name, token });
          break;
        }
        case "revoke":
          await api.revokeParticipantCredential(id, revision);
          break;
        default:
          await api.setParticipantActive(id, revision, operation === "activate");
      }
    },
    onSuccess: () => {
      setConfirm(undefined);
      refresh();
    },
  });

  if (historyOpen)
    return (
      <AgentHistory
        onBack={() => {
          setHistoryOpen(false);
          requestAnimationFrame(() => historyButton.current?.focus());
        }}
      />
    );

  return (
    <KnowledgeFrame
      title="Participantes"
      description={workspaceName ? `Presença em ${workspaceName}` : "Pessoas, integrações e acesso aos workspaces"}
      actions={
        <>
          {tab === "agent" && (
            <button ref={historyButton} type="button" className="action secondary" onClick={() => setHistoryOpen(true)}>
              <History /> Histórico de ações
            </button>
          )}
          <button type="button" className="action primary" onClick={() => setEdit({ type: tab })}>
            <Plus /> {tab === "agent" ? "Novo agente" : "Novo usuário"}
          </button>
        </>
      }
      controls={
        <nav className="workspace-tabs" aria-label="Tipos de participantes">
          <button
            className="action quiet"
            type="button"
            aria-current={tab === "agent" ? "page" : undefined}
            onClick={() => setTab("agent")}
          >
            <Bot /> Agentes
          </button>
          <button
            className="action quiet"
            type="button"
            aria-current={tab === "human" ? "page" : undefined}
            onClick={() => setTab("human")}
          >
            <UserRound /> Humanos
          </button>
        </nav>
      }
      list={
        <>
          <RequestError error={listing.error} onRetry={listing.refetch} />
          {!confirm && <RequestError error={action.error} onRetry={listing.refetch} />}
          {listing.isPending && (
            <p className="knowledge-empty muted" role="status">
              Carregando participantes…
            </p>
          )}
          {listing.isSuccess && !profiles.length && (
            <p className="knowledge-empty muted">Nenhum participante cadastrado.</p>
          )}
          <ul className="record-list participants-list">
            {profiles.map((participant) => {
              const { id, name, type, avatar, deactivatedAt, isHost, hasCredential } = participant;
              const present = connection === "live" && online.has(id);
              const status = deactivatedAt
                ? "Desativado"
                : type === "human"
                  ? "Ativo"
                  : connection === "live"
                    ? present
                      ? "Conectado"
                      : "Desconectado"
                    : connection === "reconnecting" || connection === "resetting"
                      ? "Reconectando ao workspace"
                      : "Presença indisponível";
              const AvatarIcon = type === "agent" ? Bot : UserRound;
              return (
                <li key={id} className="agent-row participant-row">
                  <span className="agent-avatar">
                    {avatar ? <img src={avatar} alt="" referrerPolicy="no-referrer" /> : <AvatarIcon />}
                  </span>
                  <div className="record-main">
                    {isHost ? (
                      <strong>{name}</strong>
                    ) : (
                      <button
                        type="button"
                        className="participant-title"
                        onClick={() => setEdit({ type, participant })}
                      >
                        {name}
                      </button>
                    )}
                    <span className="muted">
                      {[participant.identifier || id.slice(0, 8), participant.integration].filter(Boolean).join(" · ")}
                    </span>
                    {participant.description && <span className="muted">{participant.description}</span>}
                    <span className="muted">
                      {isHost
                        ? "Host local"
                        : participant.limitedToWorkspaces
                          ? `${participant.memberships.length} ${participant.memberships.length === 1 ? "workspace" : "workspaces"}`
                          : "Todos os workspaces"}
                      {!isHost && ` · ${hasCredential ? "Credencial emitida" : "Sem credencial"}`}
                    </span>
                  </div>
                  <div className="participant-activity">
                    <span className="agent-presence" data-online={present}>
                      <i />
                      {status}
                    </span>
                    {type === "agent" && (
                      <>
                        <span className="muted">Última conexão · {displayDate(participant.lastConnectedAt)}</span>
                        <span className="muted">Última atividade · {displayDate(participant.lastActivityAt)}</span>
                      </>
                    )}
                  </div>
                  {!isHost && (
                    <Menu
                      trigger={
                        <IconButton label={`Ações de ${name}`}>
                          <Ellipsis />
                        </IconButton>
                      }
                    >
                      <MenuItem icon={<Pencil />} onSelect={() => setEdit({ type, participant })}>
                        Editar participante
                      </MenuItem>
                      {!deactivatedAt && (
                        <MenuItem
                          icon={<KeyRound />}
                          onSelect={() => {
                            action.reset();
                            if (hasCredential) setConfirm({ participant, action: "issue" });
                            else action.mutate({ participant, operation: "issue" });
                          }}
                        >
                          {hasCredential ? "Substituir credencial" : "Gerar credencial"}
                        </MenuItem>
                      )}
                      {hasCredential && (
                        <MenuItem
                          icon={<Shield />}
                          onSelect={() => {
                            action.reset();
                            setConfirm({ participant, action: "revoke" });
                          }}
                        >
                          Revogar credencial
                        </MenuItem>
                      )}
                      <MenuSeparator />
                      {deactivatedAt ? (
                        <MenuItem
                          icon={<UserRoundCheck />}
                          onSelect={() => action.mutate({ participant, operation: "activate" })}
                        >
                          Reativar participante
                        </MenuItem>
                      ) : (
                        <MenuItem
                          icon={<UserRoundX />}
                          danger
                          onSelect={() => {
                            action.reset();
                            setConfirm({ participant, action: "deactivate" });
                          }}
                        >
                          Desativar participante
                        </MenuItem>
                      )}
                    </Menu>
                  )}
                </li>
              );
            })}
          </ul>
          <LoadMore
            available={listing.hasNextPage}
            loading={listing.isFetchingNextPage}
            onClick={listing.fetchNextPage}
          />
          {edit && <ParticipantForm {...edit} onClose={() => setEdit(undefined)} onSaved={refresh} />}
          {confirm && (
            <DialogPanel
              title={
                confirm.action === "deactivate"
                  ? "Desativar participante"
                  : confirm.action === "revoke"
                    ? "Revogar credencial"
                    : "Substituir credencial"
              }
              onClose={() => setConfirm(undefined)}
            >
              <div className="stack">
                <p>
                  O acesso atual de <strong>{confirm.participant.name}</strong> será encerrado.
                </p>
                <RequestError
                  error={action.error}
                  onRetry={() => {
                    action.reset();
                    setConfirm(undefined);
                    void listing.refetch();
                  }}
                />
                <div className="row">
                  <button type="button" className="action secondary" onClick={() => setConfirm(undefined)}>
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="action primary"
                    disabled={action.isPending}
                    onClick={() => action.mutate({ participant: confirm.participant, operation: confirm.action })}
                  >
                    Confirmar
                  </button>
                </div>
              </div>
            </DialogPanel>
          )}
          {credential && (
            <DialogPanel title="Credencial gerada" onClose={() => setCredential(undefined)}>
              <div className="stack">
                <p>Guarde a credencial de {credential.name}. Ela é exibida uma única vez.</p>
                <label className="field">
                  Credencial
                  <input readOnly value={credential.token} onFocus={(event) => event.currentTarget.select()} />
                </label>
                <button
                  type="button"
                  className="action secondary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(credential.token);
                      setCopied(true);
                      setCopyFailed(false);
                    } catch {
                      setCopyFailed(true);
                    }
                  }}
                >
                  <Copy /> Copiar credencial
                </button>
                {copied && <p role="status">Credencial copiada.</p>}
                {copyFailed && <p role="status">Selecione e copie a credencial manualmente.</p>}
              </div>
            </DialogPanel>
          )}
        </>
      }
    />
  );
}

function ParticipantForm({ type, participant, onClose, onSaved }: Edit & { onClose: () => void; onSaved: () => void }) {
  const [memberships, setMemberships] = useState<Access[]>(participant?.memberships ?? []);
  const [workspaceId, setWorkspaceId] = useState("");
  const workspaces = useCursorPage(["workspaces", "participant-picker"], (cursor, signal) =>
    api.workspaces({ cursor }, signal),
  );
  const owners = useCursorPage([...participantsKey, "owners"], (cursor, signal) =>
    api.participants("human", { cursor }, signal),
  );
  const spaces = workspaces.data?.pages.flatMap(({ items }) => items) ?? [];
  const people = owners.data?.pages.flatMap(({ items }) => items) ?? [];
  const save = useMutation({
    mutationFn: (input: CreateParticipant & { limitedToWorkspaces: boolean }) => {
      const { type, limitedToWorkspaces, ...fields } = input;
      const edit: EditParticipant = { ...fields, revision: participant?.revision ?? 1, limitedToWorkspaces };
      return participant ? api.editParticipant(participant.id, edit) : api.createParticipant({ ...fields, type });
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? "").trim();
    save.mutate({
      type,
      memberships,
      name: value("name"),
      avatar: value("avatar") || null,
      identifier: value("identifier"),
      description: value("description"),
      integration: value("integration"),
      ownerId: value("owner") || null,
      limitedToWorkspaces: type === "human" || !data.has("global"),
    });
  }
  const available = spaces.filter(({ id }) => !memberships.some((entry) => entry.workspaceId === id));

  return (
    <DialogPanel
      title={participant ? "Editar participante" : type === "agent" ? "Novo agente" : "Novo usuário"}
      onClose={onClose}
      className="participant-dialog"
    >
      <form className="stack" onSubmit={submit}>
        <label className="field">
          Nome
          <input name="name" required maxLength={120} defaultValue={participant?.name} />
        </label>
        <div className="participant-fields">
          <label className="field">
            Identificação
            <input name="identifier" maxLength={120} defaultValue={participant?.identifier} />
          </label>
          <label className="field">
            URL do avatar
            <input type="url" name="avatar" maxLength={2048} defaultValue={participant?.avatar ?? ""} />
          </label>
        </div>
        {type === "agent" && (
          <div className="participant-fields">
            <label className="field">
              Integração
              <input
                name="integration"
                maxLength={120}
                defaultValue={participant?.integration}
                placeholder="OpenCode, Codex…"
              />
            </label>
            <label className="field">
              Responsável
              <select name="owner" defaultValue={participant?.ownerId ?? ""}>
                <option value="">Sem responsável</option>
                {participant?.ownerId && !people.some(({ id }) => id === participant.ownerId) && (
                  <option value={participant.ownerId}>Responsável atual</option>
                )}
                {people.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <LoadMore
              available={owners.hasNextPage}
              loading={owners.isFetchingNextPage}
              onClick={owners.fetchNextPage}
            />
            <RequestError error={owners.error} onRetry={owners.refetch} />
          </div>
        )}
        <label className="field">
          Descrição
          <textarea name="description" rows={2} maxLength={2_000} defaultValue={participant?.description} />
        </label>
        <fieldset className="participant-access stack">
          <legend>Acesso a workspaces</legend>
          {type === "agent" && participant && (
            <label className="row">
              <input name="global" type="checkbox" defaultChecked={!participant.limitedToWorkspaces} /> Todos os
              workspaces
            </label>
          )}
          {memberships.map(({ workspaceId, role }) => {
            const name = spaces.find(({ id }) => id === workspaceId)?.name ?? workspaceId;
            return (
              <div key={workspaceId} className="participant-grant">
                <span>{name}</span>
                <select
                  aria-label={`Permissão em ${name}`}
                  value={role}
                  onChange={(event) => {
                    const next = event.currentTarget.value as WorkspaceRole;
                    setMemberships((current) =>
                      current.map((entry) => (entry.workspaceId === workspaceId ? { ...entry, role: next } : entry)),
                    );
                  }}
                >
                  <option value="viewer">Leitura</option>
                  <option value="editor">Edição</option>
                </select>
                <IconButton
                  label={`Remover acesso a ${name}`}
                  onClick={() =>
                    setMemberships((current) => current.filter((entry) => entry.workspaceId !== workspaceId))
                  }
                >
                  <UserRoundX />
                </IconButton>
              </div>
            );
          })}
          <div className="participant-grant">
            <select
              aria-label="Workspace para associar"
              value={workspaceId}
              onChange={(event) => setWorkspaceId(event.currentTarget.value)}
            >
              <option value="">Selecione um workspace</option>
              {available.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="action secondary"
              disabled={!workspaceId}
              onClick={() => {
                setMemberships((current) => [...current, { workspaceId, role: "viewer" }]);
                setWorkspaceId("");
              }}
            >
              Associar
            </button>
          </div>
          <LoadMore
            available={workspaces.hasNextPage}
            loading={workspaces.isFetchingNextPage}
            onClick={workspaces.fetchNextPage}
          />
          <RequestError error={workspaces.error} onRetry={workspaces.refetch} />
        </fieldset>
        <RequestError error={save.error} />
        <div className="row">
          <button type="button" className="action secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="action primary" disabled={save.isPending}>
            Salvar participante
          </button>
        </div>
      </form>
    </DialogPanel>
  );
}
