import { skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  AtSign,
  Check,
  Maximize2,
  MessageSquare,
  Minimize2,
  Paperclip,
  Reply,
  Search,
  SendHorizontal,
  X,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type {
  CoordinationParticipant,
  MessagePriority,
  ParticipantPresence,
  ReferenceView,
  SendMessage,
} from "@agent-trace/contracts";
import { api, useCursorPage } from "../../lib/api";
import { IconButton } from "../../ui/primitives";
import { ReferencePicker, References } from "../knowledge/KnowledgeControls";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import { ConversationPicker } from "./ConversationPicker";
import type { ChatSelection, Conversation } from "./ConversationPicker";
import { MessageMarkdown } from "./MessageMarkdown";
import { PersonAvatar } from "./PersonAvatar";

type Message = Awaited<ReturnType<typeof api.messageHistory>>["items"][number];
type Mention = { id: string; name: string; avatar?: string | null; type?: "human" | "agent" };
type Draft = {
  markdown: string;
  mentions: Mention[];
  references: ReferenceView[];
  priority: MessagePriority;
  key: string;
};
const priorities: Record<MessagePriority, string> = { low: "Baixa", normal: "Normal", high: "Alta", urgent: "Urgente" };
const time = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const draftText = { markdown: "", mentions: [], references: [], priority: "normal", key: "" } satisfies Draft;
const chatKey = (workspaceId: string) => ["coordination", workspaceId, "messages"];

export function Communication({
  workspaceId,
  actorId,
  readOnly,
  selected,
  onSelect,
  connected,
  people,
  expanded,
  onExpand,
  unread,
}: {
  workspaceId: string;
  actorId: string;
  readOnly: boolean;
  selected: ChatSelection | undefined;
  onSelect: (selection: ChatSelection) => void;
  connected: Map<string, ParticipantPresence>;
  people: Map<string, CoordinationParticipant>;
  expanded: boolean;
  onExpand: () => void;
  unread?: { pending: number; mentions: number } | undefined;
}) {
  const client = useQueryClient();
  const id = selected?.kind === "conversation" ? selected.id : undefined;
  const current = useQuery({
    queryKey: [...chatKey(workspaceId), "channel", id],
    queryFn: id ? ({ signal }) => api.conversation(workspaceId, id, signal) : skipToken,
  });
  const [activeThread, setActiveThread] = useState<{ conversationId: string; id: string }>();
  const thread = activeThread?.conversationId === id ? activeThread?.id : undefined;
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [notice, setNotice] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const q = search.trim() || undefined;
  const draftKey = thread ?? id ?? "";
  const draft = drafts[draftKey] ?? draftText;

  const history = useInfiniteQuery({
    queryKey: [...chatKey(workspaceId), "history", id, thread, q],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) =>
      api.messageHistory(
        workspaceId,
        id!,
        {
          includeBody: true,
          limit: 25,
          before: pageParam ?? undefined,
          threadId: thread,
          q,
        },
        signal,
      ),
    enabled: Boolean(id && current.data?.joined),
    getNextPageParam: (page) => page.nextCursor,
  });
  const inbox = useCursorPage(
    [...chatKey(workspaceId), "inbox", "mentions"],
    (cursor, signal) => api.messageInbox(workspaceId, { cursor, mentions: true, includeBody: true }, signal),
    selected?.kind === "mentions",
  );
  const unreadInbox = useCursorPage(
    [...chatKey(workspaceId), "inbox", "pending"],
    (cursor, signal) => api.messageInbox(workspaceId, { cursor, pending: true }, signal),
    Boolean(unread?.pending && id),
  );
  const membership = useCursorPage(
    [...chatKey(workspaceId), "members", id],
    (cursor, signal) => api.conversationMembers(workspaceId, id!, { cursor, limit: 100 }, signal),
    Boolean(id && current.data?.joined && !readOnly),
  );
  const pendingMessageIds = new Set(unreadInbox.data?.pages.flatMap(({ items }) => items.map(({ id }) => id)));
  const unreadByConversation = inbox.data?.pages.flatMap(({ items }) => items) ?? [];
  const members = membership.data?.pages.flatMap(({ items }) => items) ?? [];
  const streamMessages = history.data?.pages.flatMap(({ items }) => items).reverse() ?? [];
  const newest = history.data?.pages[0]?.items[0]?.id;
  useLayoutEffect(() => {
    if (log.current) log.current.scrollTop = selected?.kind === "mentions" ? 0 : log.current.scrollHeight;
  }, [id, newest, selected?.kind, thread]);

  const join = useMutation({
    mutationFn: ({ conversationId, joined }: { conversationId: string; joined: boolean }) =>
      api.setConversationJoined(workspaceId, conversationId, joined),
    onSuccess: (conversation) => {
      client.setQueryData([...chatKey(workspaceId), "channel", conversation.id], conversation);
      void client.invalidateQueries({ queryKey: [...chatKey(workspaceId), "channels"] });
    },
  });
  const read = useMutation({
    mutationFn: (messageId: string) => api.acknowledgeMessage(workspaceId, messageId, { stage: "read" }),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: [...chatKey(workspaceId), "inbox"] }),
        client.invalidateQueries({ queryKey: ["coordination", workspaceId, "overview"] }),
      ]),
  });
  const send = useMutation({
    mutationFn: ({ id, input, key }: { id: string; input: SendMessage; key: string; draftKey: string }) =>
      api.sendMessage(workspaceId, id, input, key),
    onSuccess: (message, { draftKey: sentDraft }) => {
      setDrafts((latest) => ({ ...latest, [sentDraft]: { ...draftText } }));
      setNotice("Mensagem enviada.");
      void client.invalidateQueries({ queryKey: [...chatKey(workspaceId), "history", message.conversationId] });
      composer.current?.focus();
    },
  });

  function choose(selection: ChatSelection) {
    onSelect(selection);
    setActiveThread(undefined);
    setSearch("");
    setNotice("");
    send.reset();
  }

  function updateDraft(fields: Partial<Draft>) {
    setDrafts((latest) => ({ ...latest, [draftKey]: { ...draft, ...fields, key: crypto.randomUUID() } }));
    if (send.isError) send.reset();
    setNotice("");
  }

  function submit() {
    if (!id || !draft.markdown.trim() || send.isPending) return;
    send.mutate({
      id,
      key: draft.key,
      draftKey,
      input: {
        markdown: draft.markdown,
        priority: draft.priority,
        threadId: thread,
        mentionIds: draft.mentions.filter(({ id }) => id !== "all").map(({ id }) => id),
        mentionAll: draft.mentions.some(({ id }) => id === "all"),
        references: draft.references.map(({ id, kind }) => ({ id, kind })),
      },
    });
  }

  function openThread(message: Message) {
    if (selected?.kind === "mentions") {
      onSelect({ kind: "conversation", id: message.conversationId });
    }
    setActiveThread({ conversationId: message.conversationId, id: message.threadId ?? message.id });
    setSearch("");
    setNotice("");
  }

  function acknowledge(message: Message) {
    read.mutate(message.id);
  }

  function renderMessage(message: Message, unreadMessage: boolean) {
    const person = people.get(message.authorId);
    return (
      <article className="coordination-message" key={message.id}>
        <PersonAvatar person={person} />
        <div className="coordination-message-copy">
          <div className="coordination-message-meta">
            <strong>{person?.name ?? (message.authorId === actorId ? "Você" : "Participante")}</strong>
            <time dateTime={message.persistedAt}>{time.format(new Date(message.persistedAt))}</time>
            {message.priority !== "normal" && (
              <span data-priority={message.priority}>{priorities[message.priority]}</span>
            )}
          </div>
          <MessageMarkdown markdown={message.markdown ?? message.preview} />
          <References items={message.referenceViews ?? []} />
          <div className="coordination-message-actions">
            {!thread && (
              <button type="button" className="action quiet" onClick={() => openThread(message)}>
                <Reply /> {selected?.kind === "mentions" ? "Abrir conversa" : "Responder"}
              </button>
            )}
            <MessageAttachments
              workspaceId={workspaceId}
              message={message}
              canAttach={message.authorId === actorId && !readOnly}
            />
            {unreadMessage && (
              <IconButton label="Marcar como lida" disabled={read.isPending} onClick={() => acknowledge(message)}>
                <Check />
              </IconButton>
            )}
            {message.mentionAll && <span className="coordination-mention-label">@all</span>}
            {message.mentionIds.flatMap((id) => {
              const name = people.get(id)?.name;
              return name ? (
                <span className="coordination-mention-label" key={id}>
                  @{name}
                </span>
              ) : (
                []
              );
            })}
          </div>
        </div>
      </article>
    );
  }

  return (
    <section
      className="panel coordination-chat"
      id="coordination-communication"
      aria-labelledby="coordination-chat-title"
    >
      <header className="coordination-chat-header">
        <div>
          <MessageSquare />
          <h2 id="coordination-chat-title">Comunicação</h2>
          {Boolean(unread?.pending) && <small className="coordination-unread">{unread!.pending} pendentes</small>}
        </div>
        <div>
          <IconButton
            label="Buscar mensagens"
            disabled={!current.data?.joined}
            aria-expanded={searching}
            onClick={() => {
              setSearching(!searching);
              setSearch("");
            }}
          >
            <Search />
          </IconButton>
          <IconButton
            label={expanded ? "Recolher comunicação" : "Expandir comunicação"}
            aria-pressed={expanded}
            onClick={onExpand}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        </div>
      </header>
      <div className="coordination-chat-controls">
        <ConversationPicker
          workspaceId={workspaceId}
          actorId={actorId}
          readOnly={readOnly}
          selected={selected}
          current={current.data}
          onSelect={choose}
          inboxCount={unread?.mentions}
        />
        {!readOnly && current.data?.joined && (current.data.kind === "channel" || current.data.kind === "card") && (
          <button
            className="action quiet coordination-leave"
            type="button"
            disabled={join.isPending}
            onClick={() => join.mutate({ conversationId: current.data!.id, joined: false })}
          >
            Sair da conversa
          </button>
        )}
        {searching && current.data?.joined && (
          <input
            type="search"
            aria-label="Buscar no histórico"
            placeholder="Buscar no histórico"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        )}
      </div>
      {thread && (
        <div className="coordination-thread-heading">
          <IconButton label="Voltar à conversa" onClick={() => setActiveThread(undefined)}>
            <ArrowLeft />
          </IconButton>
          <strong>Thread</strong>
        </div>
      )}
      <div
        className="coordination-log"
        ref={log}
        role="log"
        aria-label={thread ? "Mensagens da thread" : "Histórico de mensagens"}
      >
        {selected?.kind === "mentions" ? (
          <>
            {!inbox.isPending && !unreadByConversation.length && (
              <p className="coordination-chat-empty">Nenhuma menção.</p>
            )}
            {unreadByConversation.map(({ message, readAt }) => renderMessage(message, !readAt))}
            <LoadMore available={inbox.hasNextPage} loading={inbox.isFetchingNextPage} onClick={inbox.fetchNextPage} />
            <RequestError error={inbox.error} onRetry={inbox.refetch} />
          </>
        ) : (
          <>
            {!id && (
              <p className="coordination-chat-empty">
                Abra uma conversa para acompanhar o trabalho ou falar com outro participante.
              </p>
            )}
            {current.data && !current.data.joined && (
              <div className="coordination-chat-empty">
                <p>Entre no canal para acompanhar a conversa.</p>
                <button
                  className="action primary"
                  type="button"
                  disabled={join.isPending}
                  onClick={() => join.mutate({ conversationId: current.data!.id, joined: true })}
                >
                  Entrar no canal
                </button>
                <RequestError error={join.error} />
              </div>
            )}
            {current.data?.joined && !history.isPending && !streamMessages.length && (
              <p className="coordination-chat-empty">
                {q ? "Nenhuma mensagem encontrada." : "Nenhuma mensagem nesta conversa."}
              </p>
            )}
            <LoadMore
              available={history.hasNextPage}
              loading={history.isFetchingNextPage}
              onClick={history.fetchNextPage}
              label="Mensagens anteriores"
            />
            {current.data?.joined &&
              streamMessages.map((message) => renderMessage(message, pendingMessageIds.has(message.id)))}
            <RequestError
              error={current.error ?? history.error}
              onRetry={current.error ? current.refetch : history.refetch}
            />
          </>
        )}
      </div>
      {current.data?.joined && !readOnly && (
        <Composer
          draft={draft}
          workspaceId={workspaceId}
          update={updateDraft}
          disabled={send.isPending}
          submit={submit}
          input={composer}
          connected={connected}
          conversation={current.data}
          members={members.filter(({ id }) => id !== actorId)}
        />
      )}
      <RequestError error={send.error ?? read.error} />
      <div className="sr-only" role="status">
        {notice}
      </div>
    </section>
  );
}

function Composer({
  draft,
  workspaceId,
  update,
  disabled,
  submit,
  input,
  connected,
  conversation,
  members,
}: {
  draft: Draft;
  workspaceId: string;
  update: (fields: Partial<Draft>) => void;
  disabled: boolean;
  submit: () => void;
  input: React.RefObject<HTMLTextAreaElement | null>;
  connected: Map<string, ParticipantPresence>;
  conversation: Conversation;
  members: { id: string; name: string; avatar: string | null; type: "agent" | "human" }[];
}) {
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [index, setIndex] = useState(0);
  const match = focused && !hidden ? /(?:^|\s)@([^\s@]*)$/.exec(draft.markdown)?.[1]?.toLocaleLowerCase() : undefined;
  const suggestions: Mention[] =
    match === undefined ? [] : members.filter(({ name }) => name.toLocaleLowerCase().startsWith(match)).slice(0, 7);
  if (
    match !== undefined &&
    conversation.kind !== "direct" &&
    conversation.kind !== "broadcast" &&
    "all".startsWith(match)
  ) {
    suggestions.push({ id: "all", name: "all" });
  }
  function select(mention: Mention) {
    update({
      markdown: draft.markdown.replace(/@[^\s@]*$/, `@${mention.name} `),
      mentions: [...draft.mentions.filter(({ id }) => id !== mention.id), mention],
    });
    setHidden(true);
    input.current?.focus();
  }
  return (
    <form
      className="coordination-composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <textarea
        ref={input}
        rows={3}
        maxLength={16000}
        disabled={disabled}
        value={draft.markdown}
        aria-label="Mensagem"
        placeholder="Escreva uma mensagem…"
        aria-controls={suggestions.length ? "coordination-mention-options" : undefined}
        aria-describedby={suggestions.length ? "coordination-mention-help" : undefined}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => {
          update({ markdown: event.currentTarget.value });
          setIndex(0);
          setHidden(false);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (
            suggestions.length &&
            ["ArrowUp", "ArrowDown", "Enter", "Escape"].includes(event.key) &&
            !event.ctrlKey &&
            !event.metaKey
          ) {
            event.preventDefault();
            if (event.key === "Escape") {
              event.stopPropagation();
              setHidden(true);
            } else if (event.key === "Enter") select(suggestions[index % suggestions.length]!);
            else setIndex((index + (event.key === "ArrowUp" ? suggestions.length - 1 : 1)) % suggestions.length);
          } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            submit();
          }
        }}
      />
      {suggestions.length > 0 && (
        <div className="coordination-mention-options">
          <span id="coordination-mention-help" className="sr-only">
            Use as setas para selecionar a menção e Enter para inserir.
          </span>
          <ul id="coordination-mention-options" aria-label="Sugestões de menção">
            {suggestions.map((person, position) => (
              <li key={person.id}>
                <button
                  className="action quiet"
                  type="button"
                  data-active={position === index}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => select(person)}
                >
                  {person.type && person.avatar !== undefined ? (
                    <PersonAvatar
                      person={{ name: person.name, type: person.type, avatar: person.avatar }}
                      connected={connected.has(person.id)}
                    />
                  ) : (
                    <AtSign />
                  )}
                  {person.name} {position === index && <span className="sr-only">selecionado</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {draft.mentions.length > 0 && (
        <div className="coordination-selected-mentions">
          {draft.mentions.map(({ id, name }) => (
            <span className="coordination-mention-label" key={id}>
              @{name}
              <button
                type="button"
                aria-label={`Remover menção a ${name}`}
                onClick={() => update({ mentions: draft.mentions.filter((candidate) => candidate.id !== id) })}
              >
                <X />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="coordination-composer-toolbar">
        <select
          aria-label="Prioridade da mensagem"
          value={draft.priority}
          disabled={disabled}
          onChange={(event) => update({ priority: event.currentTarget.value as MessagePriority })}
        >
          {Object.entries(priorities).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <ReferencePicker
          workspaceId={workspaceId}
          disabled={disabled || draft.references.length >= 30}
          excluded={draft.references}
          onSelect={(reference) => update({ references: [...draft.references, reference] })}
        />
        <button type="submit" className="action primary" disabled={disabled || !draft.markdown.trim()}>
          <SendHorizontal />
          {disabled ? "Enviando…" : "Enviar"}
        </button>
      </div>
      <References
        items={draft.references}
        navigable={false}
        onRemove={(reference) => update({ references: draft.references.filter(({ id }) => id !== reference.id) })}
      />
    </form>
  );
}

function MessageAttachments({
  workspaceId,
  message,
  canAttach,
}: {
  workspaceId: string;
  message: Message;
  canAttach: boolean;
}) {
  const [open, setOpen] = useState(false);
  const key = [...chatKey(workspaceId), "attachments", message.id];
  const client = useQueryClient();
  const files = useCursorPage(
    key,
    (cursor, signal) => api.messageAttachments(workspaceId, message.conversationId, message.id, { cursor }, signal),
    open,
  );
  const upload = useMutation({
    mutationFn: ({ file, key }: { file: File; key: string }) =>
      api.uploadMessageAttachment(workspaceId, message.conversationId, message.id, file, key),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  const download = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const response = await api.downloadMessageAttachment(workspaceId, message.conversationId, message.id, id);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1_000);
    },
  });
  return (
    <div className="coordination-attachments">
      <IconButton label="Anexos da mensagem" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Paperclip />
      </IconButton>
      {open && (
        <div className="coordination-attachment-list">
          {files.data?.pages
            .flatMap(({ items }) => items)
            .map(({ id, name }) => (
              <button key={id} type="button" className="action quiet" onClick={() => download.mutate({ id, name })}>
                {name}
              </button>
            ))}
          {files.isSuccess && !files.data.pages[0]?.items.length && <p className="muted">Nenhum anexo.</p>}
          <LoadMore available={files.hasNextPage} loading={files.isFetchingNextPage} onClick={files.fetchNextPage} />
          {canAttach && (
            <label className="field">
              Adicionar anexo
              <input
                type="file"
                disabled={upload.isPending}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) upload.mutate({ file, key: crypto.randomUUID() });
                  event.currentTarget.value = "";
                }}
              />
            </label>
          )}
          <RequestError
            error={files.error ?? upload.error ?? download.error}
            {...(upload.error && upload.variables ? { onRetry: () => upload.mutate(upload.variables) } : {})}
          />
        </div>
      )}
    </div>
  );
}
