import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  AtSign,
  Bell,
  ChevronDown,
  Hash,
  LockKeyhole,
  Maximize2,
  MessageSquare,
  Minimize2,
  Search,
  SendHorizontal,
} from "lucide-react";
import { IconButton, Menu, MenuItem, MenuLabel } from "../../ui/primitives";
import { Avatar } from "./Avatar";
import { people } from "./fixtures";
import type { Channel, Message, Person } from "./fixtures";

const currentUser = "rafa";
const priorities = ["Baixa", "Normal", "Alta", "Urgente"] as const;
type Priority = (typeof priorities)[number];

function MessageContent({ message, openTask }: { message: Message; openTask: (id: string) => void }) {
  const mentions = new Set(people.filter(({ id }) => message.mentions?.includes(id)).map(({ name }) => `@${name}`));
  if (message.all) mentions.add("@all");
  const parts = [message.text];
  for (const mention of mentions) {
    for (let index = parts.length - 1; index >= 0; index -= 1) {
      const part = parts[index]!;
      if (mentions.has(part)) continue;
      const pieces = part.split(mention);
      if (pieces.length > 1) parts.splice(index, 1, ...pieces.flatMap((text, i) => (i ? [mention, text] : [text])));
    }
  }
  return (
    <>
      <p>{parts.map((part, index) => (mentions.has(part) ? <mark key={index}>{part}</mark> : part))}</p>
      {message.task && (
        <button className="ct-message-task" type="button" onClick={() => openTask(message.task!)}>
          {message.task}
        </button>
      )}
      {message.code && (
        <pre>
          <code>
            <span>{message.code.split(" ")[0]}</span>
            {message.code.slice(message.code.indexOf(" "))}
          </code>
        </pre>
      )}
    </>
  );
}

export function Communication({
  channel,
  onChannel,
  expanded,
  onExpand,
  participants,
  initial,
  unread,
  openTask,
}: {
  channel: Channel;
  onChannel: (channel: Channel) => void;
  expanded: boolean;
  onExpand: () => void;
  participants: readonly Person[];
  initial: Message[];
  unread: boolean;
  openTask: (id: string) => void;
}) {
  const [messages, setMessages] = useState(initial);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [thread, setThread] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [references, setReferences] = useState<Record<string, { ids: Person["id"][]; all: boolean }>>({});
  const [mentionHidden, setMentionHidden] = useState(false);
  const [suggested, setSuggested] = useState(0);
  const [priority, setPriority] = useState<Priority>("Normal");
  const [status, setStatus] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const next = useRef(0);
  const draftKey = thread ?? channel;
  const draft = drafts[draftKey] ?? "";
  const subject = participants.find(({ id }) => id === channel);
  const isMentions = channel === "menções";
  const conversation = thread ? (messages.find(({ id }) => id === thread)?.channel ?? channel) : channel;
  const visible = messages.filter((message) => {
    if (
      thread
        ? message.id !== thread && message.replyTo !== thread
        : isMentions
          ? !message.mentions?.includes(currentUser) && !message.all
          : message.channel !== channel || message.replyTo
    )
      return false;
    return message.text.toLocaleLowerCase().includes(query.toLocaleLowerCase());
  });
  const match = mentionHidden ? undefined : /(?:^|\s)@([^\s@]*)$/.exec(draft)?.[1]?.toLocaleLowerCase();
  const candidates =
    match === undefined
      ? []
      : participants
          .filter(({ name }) => name.toLocaleLowerCase().startsWith(match))
          .map((person) => ({ id: person.id, label: person.name, person }));
  const options =
    match !== undefined && !subject && "all".startsWith(match)
      ? [...candidates, { id: "all" as const, label: "all", person: undefined }]
      : candidates;
  const activeOption = options[suggested];

  useEffect(() => {
    setThread(undefined);
    setQuery("");
  }, [channel]);

  useEffect(() => {
    if (list.current)
      list.current.scrollTop =
        channel === "coordenação" && !thread && messages.length === initial.length ? 0 : list.current.scrollHeight;
  }, [channel, initial.length, messages.length, thread]);

  function choose(nextChannel: Channel) {
    setThread(undefined);
    setQuery("");
    onChannel(nextChannel);
  }

  function selectMention(option: NonNullable<typeof activeOption>) {
    const current = references[draftKey] ?? { ids: [], all: false };
    setReferences({
      ...references,
      [draftKey]:
        option.id === "all"
          ? { ...current, all: true }
          : { ...current, ids: [...new Set([...current.ids, option.id])] },
    });
    setDrafts({ ...drafts, [draftKey]: draft.replace(/@[^\s@]*$/, `@${option.label} `) });
    setMentionHidden(true);
    input.current?.focus();
  }

  function send() {
    if (!draft.trim()) return;
    const ref = references[draftKey];
    const id = `demo-${++next.current}`;
    setMessages([
      ...messages,
      {
        id,
        channel: conversation,
        from: currentUser,
        time: "Agora",
        text: draft.trim(),
        priority,
        ...(thread ? { replyTo: thread } : {}),
        ...(ref
          ? {
              mentions: ref.ids.filter((id) =>
                people.some((person) => person.id === id && draft.includes(`@${person.name}`)),
              ),
              all: ref.all && draft.includes("@all"),
            }
          : {}),
      },
    ]);
    setDrafts({ ...drafts, [draftKey]: "" });
    setReferences({ ...references, [draftKey]: { ids: [], all: false } });
    setPriority("Normal");
    setStatus("Mensagem enviada na demonstração.");
  }

  return (
    <section className="ct-chat" id="communications" aria-label="Comunicação">
      <div className="ct-chat-heading">
        <div>
          <MessageSquare />
          <h2>Comunicação</h2>
          {unread && <span className="ct-chat-unread">1 não lida</span>}
        </div>
        <div>
          <IconButton
            label="Buscar mensagens"
            aria-expanded={searching}
            onClick={() => {
              setSearching(!searching);
              setQuery("");
            }}
          >
            <Search />
          </IconButton>
          <IconButton
            className="ct-expand"
            label={expanded ? "Recolher comunicação" : "Expandir comunicação"}
            aria-pressed={expanded}
            onClick={onExpand}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        </div>
      </div>
      <div className="ct-channel-menu">
        <Menu
          trigger={
            <button className="ct-channel-select" type="button">
              {subject ? <LockKeyhole /> : isMentions ? <AtSign /> : <Hash />}
              {subject?.name ?? channel}
              <ChevronDown />
            </button>
          }
        >
          <MenuLabel>Canais</MenuLabel>
          <MenuItem icon={<Hash />} onSelect={() => choose("coordenação")}>
            coordenação
          </MenuItem>
          <MenuItem icon={<Hash />} onSelect={() => choose("infra")}>
            infra
          </MenuItem>
          <MenuLabel>Mensagens diretas</MenuLabel>
          {participants
            .filter(({ id }) => id !== currentUser)
            .map((person) => (
              <MenuItem key={person.id} icon={<Avatar person={person} presence />} onSelect={() => choose(person.id)}>
                {person.name}
              </MenuItem>
            ))}
        </Menu>
        <button
          type="button"
          className="ct-mentions-toggle"
          aria-pressed={isMentions}
          onClick={() => choose(isMentions ? "coordenação" : "menções")}
        >
          <AtSign /> Menções {unread && <span className="ct-count">1</span>}
        </button>
      </div>
      {searching && (
        <input
          className="ct-filter"
          type="search"
          aria-label="Pesquisar mensagens desta conversa"
          placeholder="Pesquisar nesta conversa"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setSearching(false);
              setQuery("");
            }
          }}
        />
      )}
      {thread && (
        <button className="ct-thread-back" type="button" onClick={() => setThread(undefined)}>
          <ArrowLeft /> Voltar à conversa
        </button>
      )}
      <div
        className="ct-chat-log"
        ref={list}
        tabIndex={0}
        aria-label={thread ? "Mensagens da thread" : "Histórico da conversa"}
      >
        {visible.length ? (
          <>
            <div className="ct-chat-day">
              <span>Hoje</span>
            </div>
            {visible.map((message) => {
              const person = people.find(({ id }) => id === message.from)!;
              const replyCount = messages.filter(({ replyTo }) => replyTo === message.id).length;
              return (
                <article className="ct-message" key={message.id} aria-label={`Mensagem de ${person.name}`}>
                  <Avatar person={person} />
                  <div>
                    <header>
                      <strong>{person.name}</strong>
                      <time>{message.time}</time>
                      {message.priority && message.priority !== "Normal" && (
                        <span className="ct-priority" data-priority={message.priority}>
                          {message.priority}
                        </span>
                      )}
                    </header>
                    <MessageContent message={message} openTask={openTask} />
                    {!thread && (
                      <button
                        type="button"
                        className="ct-thread-button"
                        onClick={() => {
                          setThread(message.replyTo ?? message.id);
                          setQuery("");
                          requestAnimationFrame(() => input.current?.focus());
                        }}
                      >
                        <MessageSquare />{" "}
                        {replyCount ? `${replyCount} ${replyCount === 1 ? "resposta" : "respostas"}` : "Responder"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </>
        ) : (
          <div className="ct-chat-empty">
            <MessageSquare />
            <strong>
              {query ? "Nenhuma mensagem encontrada" : isMentions ? "Nenhuma menção" : "A conversa começa aqui"}
            </strong>
            <p>
              {query
                ? "Experimente outro termo."
                : isMentions
                  ? "As mensagens que mencionarem você aparecem aqui."
                  : "Envie uma mensagem para iniciar a conversa."}
            </p>
          </div>
        )}
      </div>
      {(!isMentions || thread) && (
        <form
          className="ct-composer"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          {options.length > 0 && (
            <ul className="ct-suggestions" id="ct-mention-options" role="listbox" aria-label="Sugestões de menções">
              {options.map((option, index) => (
                <li
                  role="option"
                  aria-selected={index === suggested}
                  id={`mention-${option.id}`}
                  key={option.id}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => selectMention(option)}
                >
                  {option.person ? <Avatar person={option.person} presence /> : <AtSign />}
                  <span>
                    <strong>{option.label}</strong>
                    <small>
                      {option.person
                        ? `${option.person.integration} · ${option.person.online ? "Conectado" : "Desconectado"}`
                        : "Todos do canal"}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <textarea
            ref={input}
            aria-label={thread ? "Escrever resposta" : "Escrever mensagem"}
            aria-autocomplete="list"
            aria-controls={options.length ? "ct-mention-options" : undefined}
            aria-activedescendant={activeOption ? `mention-${activeOption.id}` : undefined}
            rows={3}
            placeholder={
              thread ? "Responder na thread…" : subject ? `Mensagem para ${subject.name}…` : `Mensagem em #${channel}…`
            }
            value={draft}
            onChange={(event) => {
              setDrafts({ ...drafts, [draftKey]: event.currentTarget.value });
              setMentionHidden(false);
              setSuggested(0);
            }}
            onKeyDown={(event) => {
              if (options.length && ["ArrowDown", "ArrowUp"].includes(event.key)) {
                event.preventDefault();
                setSuggested((suggested + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
              }
              if (options.length && event.key === "Escape") {
                setMentionHidden(true);
                event.stopPropagation();
              }
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (activeOption) selectMention(activeOption);
                else send();
              }
            }}
          />
          <div className="ct-composer-actions">
            <div>
              <IconButton
                label="Adicionar menção"
                onClick={() => {
                  setDrafts({ ...drafts, [draftKey]: `${draft}${draft && !draft.endsWith(" ") ? " " : ""}@` });
                  setSuggested(0);
                  setMentionHidden(false);
                  input.current?.focus();
                }}
              >
                <AtSign />
              </IconButton>
              <Menu
                trigger={
                  <button
                    className="ct-priority-select"
                    type="button"
                    aria-label={`Prioridade da mensagem: ${priority}`}
                  >
                    <Bell /> {priority} <ChevronDown />
                  </button>
                }
              >
                <MenuLabel>Prioridade</MenuLabel>
                {priorities.map((value) => (
                  <MenuItem key={value} onSelect={() => setPriority(value)}>
                    {value}
                  </MenuItem>
                ))}
              </Menu>
            </div>
            <IconButton label="Enviar mensagem" className="ct-send" type="submit" disabled={!draft.trim()}>
              <SendHorizontal />
            </IconButton>
          </div>
        </form>
      )}
      <div className="ct-notice" role="status">
        {status}
      </div>
    </section>
  );
}
