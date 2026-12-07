import * as Dialog from "@radix-ui/react-dialog";
import { ApiRequestError } from "@agent-trace/client";
import type { CardAddress, CardCommand, CardDetails, KanbanCard, KanbanItem, KanbanList } from "@agent-trace/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Boxes,
  ChevronRight,
  Copy,
  Ellipsis,
  History,
  Image,
  ListChecks,
  SlidersHorizontal,
  MessageSquare,
  Paperclip,
  Plus,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { api } from "../../lib/api";
import { IconButton, InlineTitle, Menu, MenuItem, MenuSeparator, SurfaceProvider } from "../../ui/primitives";
import { CardArtifacts } from "../knowledge/CardArtifacts";
import { RequestError } from "../workspaces/Feedback";
import { TaskControls } from "../coordination/TaskControls";
import { AttachmentsSection, DetailCover } from "./AssetsSections";
import { CardActivity } from "./CardActivity";
import { CardProperties } from "./CardProperties";
import { ChecklistsSection } from "./ChecklistsSection";
import { DescriptionEditor } from "./DescriptionEditor";
import type { DescriptionSave } from "./DescriptionEditor";
import { CommentsSection } from "./RelationsSections";

type Props = {
  address: CardAddress;
  workspaceName: string;
  boardName: string;
  actorId: string;
  lists: KanbanList[];
  cards: KanbanCard[];
  readOnly: boolean;
  focusTitle?: boolean | undefined;
  showCoordination?: boolean | undefined;
  onCoordinationConversation?: ((id: string) => void) | undefined;
  onOpen: (card: KanbanCard) => void;
  onClose: () => void;
};

export function CardDetailsPanel(props: Props) {
  const [surface, setSurface] = useState<HTMLElement | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const flush = useRef<(() => void) | null>(null);
  const editorKeyboard = useRef<((event: KeyboardEvent) => boolean) | null>(null);
  const escapeViewer = useRef<(() => void) | null>(null);
  const close = () => {
    flush.current?.();
    props.onClose();
  };
  const returnFocus = useRef<HTMLElement | null>(null);
  const cardCode = props.address.cardId.slice(0, 8).toUpperCase();
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="kanban-overlay detail-overlay" />
        <Dialog.Content
          ref={dialog}
          tabIndex={-1}
          className="detail-dialog"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            event.preventDefault();
            const title = props.focusTitle
              ? dialog.current?.querySelector<HTMLElement>(".detail-title textarea")
              : null;
            (title ?? dialog.current)?.focus();
          }}
          onEscapeKeyDown={(event) => {
            const active = event.target;
            if (
              active instanceof HTMLElement &&
              (active.hasAttribute("data-title-draft") ||
                active.closest(".editor-url") ||
                (active.closest(".tiptap") && editorKeyboard.current?.(event)))
            ) {
              event.preventDefault();
            } else if (escapeViewer.current) {
              event.preventDefault();
              escapeViewer.current();
            }
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = returnFocus.current;
            if (target?.isConnected) target.focus();
            else document.querySelector<HTMLElement>(".board-name h2")?.focus();
          }}
        >
          <SurfaceProvider value={surface ?? undefined}>
            <CardDetailContent
              {...props}
              onClose={close}
              cardCode={cardCode}
              flush={flush}
              editorKeyboard={editorKeyboard}
              escapeViewer={escapeViewer}
            />
            <div ref={setSurface} />
          </SurfaceProvider>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function CardDetailContent({
  address,
  workspaceName,
  boardName,
  actorId,
  lists,
  cards,
  readOnly,
  focusTitle,
  showCoordination,
  onCoordinationConversation,
  onOpen,
  onClose,
  cardCode,
  flush,
  editorKeyboard,
  escapeViewer,
}: Props & {
  cardCode: string;
  flush: React.RefObject<(() => void) | null>;
  editorKeyboard: React.RefObject<((event: KeyboardEvent) => boolean) | null>;
  escapeViewer: React.RefObject<(() => void) | null>;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const [taskVisible, setTaskVisible] = useState(Boolean(showCoordination));
  const [newChecklist, setNewChecklist] = useState(false);
  const [showArtifacts, setShowArtifacts] = useState(false);
  const [activity, setActivity] = useState<"comments" | "history">("comments");
  const [property, setProperty] = useState<"cover" | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const lock = useRef(false);
  const files = useRef<HTMLInputElement>(null);
  const properties = useRef<HTMLElement>(null);
  const client = useQueryClient();
  const workspaceKey = ["kanban", address.workspaceId];
  const cardKey = [...workspaceKey, "detail", address.cardId];
  const detail = useQuery({ queryKey: cardKey, queryFn: ({ signal }) => api.cardDetails(address, signal) });
  const catalog = useQuery({
    queryKey: [...workspaceKey, "catalog", address.boardId],
    queryFn: ({ signal }) => api.boardCatalog(address, signal),
  });
  const refresh = () => client.invalidateQueries({ queryKey: workspaceKey }, { cancelRefetch: false });

  async function write<T extends KanbanItem>(execute: (current: CardDetails) => Promise<T>, quiet = false) {
    const current = client.getQueryData<CardDetails>(cardKey);
    if (!current || lock.current) return null;
    lock.current = true;
    setBusy(true);
    if (!quiet) setError(undefined);
    try {
      const card = await execute(current);
      client.setQueryData<CardDetails>(cardKey, (latest) =>
        latest && card.kind === "card" && card.id === latest.card.id && latest.card.revision < card.revision
          ? { ...latest, card }
          : latest,
      );
      await refresh();
      return card;
    } catch (cause) {
      if (!quiet) setError(cause);
      if (cause instanceof ApiRequestError && cause.status === 409) await refresh();
      throw cause;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function run(execute: (current: CardDetails) => Promise<KanbanItem>) {
    try {
      return Boolean(await write(execute));
    } catch {
      return false;
    }
  }

  function change(operation: CardCommand, revision?: number) {
    return run((current) => api.changeCard(address, revision ?? current.card.revision, operation, crypto.randomUUID()));
  }

  async function saveDescription(value: Parameters<DescriptionSave>[0], baseline: string): ReturnType<DescriptionSave> {
    try {
      const result = await write((current) => {
        if ((current.description?.markdown ?? "") !== baseline) {
          throw new ApiRequestError(409);
        }
        return api.changeCard(address, current.card.revision, { type: "description.set", value }, crypto.randomUUID());
      }, true);
      return result ? "saved" : "busy";
    } catch (cause) {
      return cause instanceof ApiRequestError && cause.status === 409 ? "conflict" : "error";
    }
  }

  const scopeOf = (data: CardDetails) => ({
    kind: "card" as const,
    boardId: address.boardId,
    workspaceId: address.workspaceId,
    listId: data.card.parentId,
  });
  const data = detail.data;
  const readonly = readOnly || Boolean(data?.card.archivedAt);
  function showProperties() {
    properties.current?.scrollIntoView({ block: "start" });
    properties.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <header className="detail-top">
        <Dialog.Title asChild>
          <span className="sr-only">{data?.card.title ?? "Detalhes do cartão"}</span>
        </Dialog.Title>
        <div className="detail-breadcrumb" role="group" aria-label="Localização do cartão">
          <span>{workspaceName}</span>
          <ChevronRight />
          <span>{boardName}</span>
          <ChevronRight />
          <code>{cardCode}</code>
        </div>
        <div className="detail-actions">
          {data && (
            <IconButton className="mobile-properties" label="Ir para propriedades" onClick={showProperties}>
              <SlidersHorizontal />
            </IconButton>
          )}
          {data && (
            <Menu
              trigger={
                <IconButton label="Ações do cartão">
                  <Ellipsis />
                </IconButton>
              }
            >
              <MenuItem icon={<ListChecks />} onSelect={() => setTaskVisible(!taskVisible)}>
                {taskVisible ? "Recolher Coordination" : "Coordination"}
              </MenuItem>
              <MenuItem icon={<Archive />} onSelect={() => setShowArchived(!showArchived)}>
                {showArchived ? "Ocultar itens arquivados" : "Mostrar itens arquivados"}
              </MenuItem>
              {!readonly && (
                <>
                  <MenuSeparator />
                  <MenuItem
                    icon={<Copy />}
                    disabled={busy}
                    onSelect={async () => {
                      const title = Array.from(data.card.title).slice(0, 180).join("") + " (cópia)";
                      try {
                        const copied = await write((current) =>
                          api.duplicateCard(address, current.card.revision, title, crypto.randomUUID()),
                        );
                        if (copied) onOpen(copied);
                      } catch {
                        /* The error is shown in the card. */
                      }
                    }}
                  >
                    Duplicar cartão
                  </MenuItem>
                  <MenuItem
                    icon={<Archive />}
                    danger
                    disabled={busy}
                    onSelect={async () => {
                      if (
                        await run((current) =>
                          api.archiveKanbanItem(scopeOf(current), address.cardId, current.card.revision, true),
                        )
                      )
                        onClose();
                    }}
                  >
                    Arquivar cartão
                  </MenuItem>
                </>
              )}
            </Menu>
          )}
          <Dialog.Close asChild>
            <IconButton label="Fechar cartão">
              <X />
            </IconButton>
          </Dialog.Close>
        </div>
      </header>
      <RequestError
        error={error ?? detail.error ?? catalog.error}
        onRetry={async () => {
          setError(undefined);
          await refresh();
        }}
      />
      {data ? (
        <div className="detail-scroll">
          <div className="detail-layout">
            <article className="card-document">
              <DetailCover address={address} cover={data.cover} />
              <h2 className="detail-title" aria-label={data.card.title}>
                <InlineTitle
                  value={data.card.title}
                  label="Título do cartão"
                  multiline
                  autoFocus={focusTitle}
                  onSave={
                    readonly
                      ? undefined
                      : (title) =>
                          run((current) =>
                            api.editKanbanItem(scopeOf(current), address.cardId, data.card.revision, title),
                          )
                  }
                />
              </h2>
              {taskVisible && (
                <TaskControls
                  address={address}
                  actorId={actorId}
                  readOnly={readonly}
                  onClose={() => setTaskVisible(false)}
                  onConversation={
                    onCoordinationConversation &&
                    ((id) => {
                      flush.current?.();
                      onCoordinationConversation(id);
                    })
                  }
                />
              )}
              <DescriptionEditor
                details={data}
                save={saveDescription}
                busy={busy}
                readOnly={readonly}
                flush={flush}
                keyboard={editorKeyboard}
              />
              {!readonly && (
                <div className="document-insert">
                  <Menu
                    trigger={
                      <button type="button" className="action quiet add-content">
                        <Plus /> Adicionar conteúdo
                      </button>
                    }
                  >
                    <MenuItem icon={<ListChecks />} disabled={busy} onSelect={() => setNewChecklist(true)}>
                      Checklist
                    </MenuItem>
                    <MenuItem icon={<Paperclip />} disabled={busy} onSelect={() => files.current?.click()}>
                      Anexar arquivo
                    </MenuItem>
                    <MenuItem icon={<Boxes />} disabled={busy} onSelect={() => setShowArtifacts(true)}>
                      Vincular artefato
                    </MenuItem>
                    <MenuItem
                      icon={<Image />}
                      disabled={busy}
                      onSelect={() => {
                        if (window.matchMedia("(max-width: 760px)").matches) showProperties();
                        setProperty("cover");
                      }}
                    >
                      Capa
                    </MenuItem>
                  </Menu>
                </div>
              )}
              {(Boolean(data.artifacts?.length) || (!readonly && showArtifacts)) && (
                <CardArtifacts
                  workspaceId={address.workspaceId}
                  items={data.artifacts ?? []}
                  readOnly={readonly}
                  disabled={busy}
                  change={change}
                  beforeOpen={() => flush.current?.()}
                />
              )}
              <ChecklistsSection
                data={data}
                change={change}
                archived={showArchived}
                disabled={busy}
                readOnly={readonly}
                creating={newChecklist}
                setCreating={setNewChecklist}
              />
              <AttachmentsSection
                input={files}
                escapeViewer={escapeViewer}
                address={address}
                data={data}
                change={change}
                archived={showArchived}
                disabled={busy}
                readOnly={readonly}
                upload={(file) =>
                  run(
                    async (current) =>
                      (await api.uploadAttachment(address, current.card.revision, file, crypto.randomUUID())).card,
                  )
                }
              />
              <section className="document-section" aria-labelledby="activity-title">
                <h3 id="activity-title">Atividade</h3>
                <div className="segmented activity-tabs" role="group" aria-label="Atividade do cartão">
                  <button type="button" aria-pressed={activity === "comments"} onClick={() => setActivity("comments")}>
                    <MessageSquare /> Comentários
                  </button>
                  <button type="button" aria-pressed={activity === "history"} onClick={() => setActivity("history")}>
                    <History /> Histórico
                  </button>
                </div>
                {activity === "comments" ? (
                  <CommentsSection
                    data={data}
                    change={change}
                    actorId={actorId}
                    archived={showArchived}
                    disabled={busy}
                    readOnly={readonly}
                  />
                ) : (
                  <CardActivity address={address} />
                )}
              </section>
            </article>
            <CardProperties
              panelRef={properties}
              address={address}
              data={data}
              entries={catalog.data ?? []}
              lists={lists}
              cards={cards}
              readOnly={readonly}
              busy={busy}
              showArchived={showArchived}
              coverOpen={property === "cover"}
              onCoverChange={(open) => setProperty(open ? "cover" : undefined)}
              change={change}
              refresh={refresh}
              onChangeList={(target) =>
                run((current) =>
                  api.moveKanbanItem(scopeOf(current), address.cardId, current.card.revision, null, target),
                )
              }
              onComplete={(complete) =>
                run((current) => api.completeCard(scopeOf(current), address.cardId, current.card.revision, complete))
              }
              onOpen={(target) => {
                flush.current?.();
                onOpen(target);
              }}
            />
          </div>
        </div>
      ) : (
        !detail.error && (
          <p className="page-state muted" role="status">
            Carregando dados do cartão…
          </p>
        )
      )}
    </>
  );
}
