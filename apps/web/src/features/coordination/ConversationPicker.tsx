import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AtSign, ChevronDown, Hash, LockKeyhole, Megaphone, Plus, UsersRound } from "lucide-react";
import { useState } from "react";
import type { CoordinationParticipant, CreateConversation } from "@agent-trace/contracts";
import { api, useCursorPage } from "../../lib/api";
import { DialogPanel, Menu, MenuItem, MenuLabel, MenuSeparator } from "../../ui/primitives";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import { PersonAvatar } from "./PersonAvatar";

export type Conversation = Awaited<ReturnType<typeof api.conversation>>;
export type ChatSelection = { kind: "conversation"; id: string } | { kind: "mentions" };
const kinds = { channel: Hash, direct: LockKeyhole, group: UsersRound, card: Hash, broadcast: Megaphone };

export function ConversationPicker({
  workspaceId,
  actorId,
  readOnly,
  selected,
  current,
  onSelect,
  inboxCount,
}: {
  workspaceId: string;
  actorId: string;
  readOnly: boolean;
  selected: ChatSelection | undefined;
  current: Conversation | undefined;
  onSelect: (value: ChatSelection) => void;
  inboxCount: number | undefined;
}) {
  const key = ["coordination", workspaceId, "messages", "channels"];
  const client = useQueryClient();
  const list = useCursorPage(key, (cursor, signal) => api.conversations(workspaceId, { cursor }, signal));
  const [create, setCreate] = useState<"channel" | "direct" | "group">();
  const mutation = useMutation({
    mutationFn: (body: CreateConversation) => api.createConversation(workspaceId, body, crypto.randomUUID()),
    onSuccess: (conversation) => {
      client.setQueryData(["coordination", workspaceId, "messages", "channel", conversation.id], conversation);
      void client.invalidateQueries({ queryKey: key });
      onSelect({ kind: "conversation", id: conversation.id });
      setCreate(undefined);
    },
  });
  const conversations = list.data?.pages.flatMap(({ items }) => items) ?? [];
  const Icon = selected?.kind === "mentions" ? AtSign : kinds[current?.kind ?? "channel"];
  return (
    <>
      <Menu
        trigger={
          <button
            className="action secondary coordination-channel-trigger"
            type="button"
            aria-label="Escolher conversa"
          >
            <Icon />{" "}
            <span>
              {selected?.kind === "mentions" ? "Menções" : (current?.peerName ?? current?.name) || "Escolher conversa"}
            </span>
            <ChevronDown />
          </button>
        }
      >
        <MenuItem icon={<AtSign />} onSelect={() => onSelect({ kind: "mentions" })}>
          Menções {inboxCount ? <small>{inboxCount} pendentes</small> : null}
        </MenuItem>
        <MenuSeparator />
        <MenuLabel>Conversas</MenuLabel>
        {conversations.map((conversation) => {
          const Symbol = kinds[conversation.kind];
          return (
            <MenuItem
              key={conversation.id}
              icon={<Symbol />}
              onSelect={() => onSelect({ kind: "conversation", id: conversation.id })}
            >
              {conversation.peerName ?? conversation.name}
            </MenuItem>
          );
        })}
        {list.hasNextPage && <MenuItem onSelect={() => void list.fetchNextPage()}>Carregar mais conversas</MenuItem>}
        {!readOnly && (
          <>
            <MenuSeparator />
            <MenuItem
              icon={<Plus />}
              onSelect={() => {
                mutation.reset();
                setCreate("channel");
              }}
            >
              Novo canal
            </MenuItem>
            <MenuItem
              icon={<LockKeyhole />}
              onSelect={() => {
                mutation.reset();
                setCreate("direct");
              }}
            >
              Mensagem direta
            </MenuItem>
            <MenuItem
              icon={<UsersRound />}
              onSelect={() => {
                mutation.reset();
                setCreate("group");
              }}
            >
              Nova conversa em grupo
            </MenuItem>
            <MenuItem icon={<Megaphone />} onSelect={() => mutation.mutate({ kind: "broadcast" })}>
              Broadcast para agentes
            </MenuItem>
          </>
        )}
      </Menu>
      {list.error && <RequestError error={list.error} onRetry={list.refetch} />}
      {!create && mutation.error && <RequestError error={mutation.error} />}
      {create && (
        <CreateConversationForm
          key={create}
          kind={create}
          workspaceId={workspaceId}
          actorId={actorId}
          pending={mutation.isPending}
          error={mutation.error}
          onCreate={mutation.mutate}
          onClose={() => setCreate(undefined)}
        />
      )}
    </>
  );
}

function CreateConversationForm({
  kind,
  workspaceId,
  actorId,
  error,
  pending,
  onCreate,
  onClose,
}: {
  kind: "channel" | "direct" | "group";
  workspaceId: string;
  actorId: string;
  error: unknown;
  pending: boolean;
  onCreate: (input: CreateConversation) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [members, setMembers] = useState<CoordinationParticipant[]>([]);
  const q = search.trim() || undefined;
  const people = useCursorPage(
    ["coordination", workspaceId, "roster", q],
    (cursor, signal) => api.coordinationParticipants(workspaceId, { cursor, q }, signal),
    kind !== "channel",
  );
  const items = people.data?.pages.flatMap(({ items }) => items.filter(({ id }) => id !== actorId)) ?? [];
  const title = { channel: "Novo canal", direct: "Mensagem direta", group: "Nova conversa em grupo" }[kind];
  return (
    <DialogPanel title={title} onClose={onClose} className="coordination-inspector">
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (kind === "direct" && members[0]) onCreate({ kind, participantId: members[0].id });
          if (kind === "channel" && name.trim()) onCreate({ kind, name });
          if (kind === "group" && name.trim() && members.length >= 2)
            onCreate({ kind, name, participantIds: members.map(({ id }) => id) });
        }}
      >
        {kind !== "direct" && (
          <label className="field">
            Nome
            <input required maxLength={120} value={name} onChange={(event) => setName(event.currentTarget.value)} />
          </label>
        )}
        {kind !== "channel" && (
          <>
            <label className="field">
              Buscar participantes
              <input type="search" value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
            </label>
            {members.length > 0 && <p className="muted">{members.map(({ name }) => name).join(", ")}</p>}
            <div className="coordination-dialog-choices">
              {items.map((person) => {
                const checked = members.some(({ id }) => id === person.id);
                return (
                  <label key={person.id} className="coordination-choice">
                    <PersonAvatar person={person} />
                    <span>{person.name}</span>
                    <input
                      type={kind === "group" ? "checkbox" : "radio"}
                      name="recipient"
                      checked={checked}
                      onChange={() =>
                        setMembers(
                          kind === "direct"
                            ? [person]
                            : checked
                              ? members.filter(({ id }) => id !== person.id)
                              : [...members, person],
                        )
                      }
                    />
                  </label>
                );
              })}
            </div>
            <LoadMore
              available={people.hasNextPage}
              loading={people.isFetchingNextPage}
              onClick={people.fetchNextPage}
            />
            <RequestError error={people.error} onRetry={people.refetch} />
          </>
        )}
        <RequestError error={error} />
        <button
          type="submit"
          className="action primary"
          disabled={pending || (kind === "direct" && !members.length) || (kind === "group" && members.length < 2)}
        >
          {pending ? "Abrindo…" : kind === "channel" ? "Criar canal" : "Abrir conversa"}
        </button>
      </form>
    </DialogPanel>
  );
}
