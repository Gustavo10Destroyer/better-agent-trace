import type { CardAddress, CardDetails } from "@agent-trace/contracts";
import {
  Archive,
  Download,
  Ellipsis,
  File as FileIcon,
  Film,
  Image,
  LayoutGrid,
  List,
  Paperclip,
  RotateCcw,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { RefObject } from "react";
import { api } from "../../lib/api";
import { IconButton, Menu, MenuItem } from "../../ui/primitives";
import type { ChangeCard } from "./DescriptionEditor";
import { AttachmentViewer } from "./AttachmentViewer";

type AttachmentView = "grid" | "list";
const attachmentViewKey = "agent-trace.attachment-view";

export function CardDates({ data, change, disabled }: { data: CardDetails; change: ChangeCard; disabled: boolean }) {
  return (
    <form
      className="stack"
      key={`${data.startDate ?? ""}/${data.dueDate ?? ""}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled) return;
        const form = new FormData(event.currentTarget);
        void change({
          type: "dates.set",
          startDate: String(form.get("startDate")) || null,
          dueDate: String(form.get("dueDate")) || null,
        });
      }}
    >
      <label className="field">
        Início
        <input type="date" name="startDate" defaultValue={data.startDate ?? ""} />
      </label>
      <label className="field">
        Vencimento
        <input type="date" name="dueDate" defaultValue={data.dueDate ?? ""} />
      </label>
      <button className="action primary" aria-disabled={disabled}>
        Salvar datas
      </button>
    </form>
  );
}

export function CoverSettings({
  data,
  change,
  disabled,
}: {
  data: CardDetails;
  change: ChangeCard;
  disabled: boolean;
}) {
  const images = data.attachments.filter((file) => file.preview === "image" && !file.archivedAt);
  return (
    <div className="stack">
      <form
        className="row"
        key={data.cover?.kind === "color" ? data.cover.color : "none"}
        onSubmit={(event) => {
          event.preventDefault();
          const color = String(new FormData(event.currentTarget).get("color"));
          void change({ type: "cover.set", value: { kind: "color", color } });
        }}
      >
        <label className="field card-color-field">
          Cor da capa
          <input name="color" type="color" defaultValue={data.cover?.kind === "color" ? data.cover.color : "#5554de"} />
        </label>
        <button className="action secondary" disabled={disabled}>
          Usar cor como capa
        </button>
      </form>
      {images.map((file) => (
        <button
          type="button"
          className="action quiet asset-cover-option"
          disabled={disabled}
          key={file.id}
          onClick={() => void change({ type: "cover.set", value: { kind: "image", attachmentId: file.id } })}
        >
          <Image /> {file.name}
        </button>
      ))}
      {data.cover && (
        <button
          type="button"
          className="action quiet"
          disabled={disabled}
          onClick={() => void change({ type: "cover.set", value: null })}
        >
          <X /> Remover capa
        </button>
      )}
    </div>
  );
}

export function DetailCover({ address, cover }: { address: CardAddress; cover: CardDetails["cover"] }) {
  if (cover?.kind === "color")
    return (
      <div
        className="detail-cover color-cover"
        role="img"
        aria-label="Capa de cor"
        style={{ backgroundColor: cover.color }}
      />
    );
  if (cover?.kind !== "image") return null;
  return (
    <img className="detail-cover" alt="Capa do cartão" src={api.attachmentUrl(address, cover.attachmentId, true)} />
  );
}

export function AttachmentsSection({
  address,
  data,
  change,
  upload,
  archived,
  disabled,
  readOnly,
  input,
  escapeViewer,
}: {
  address: CardAddress;
  data: CardDetails;
  change: ChangeCard;
  upload: (file: File) => Promise<boolean>;
  archived: boolean;
  disabled: boolean;
  readOnly: boolean;
  input: RefObject<HTMLInputElement | null>;
  escapeViewer: RefObject<(() => void) | null>;
}) {
  const [retry, setRetry] = useState<File>();
  const [view, setView] = useState<AttachmentView>(() => {
    try {
      return localStorage.getItem(attachmentViewKey) === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const [selected, setSelected] = useState<string>();
  const opener = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const files = data.attachments.filter((attachment) => archived || !attachment.archivedAt);
  const viewedFile = files.find((file) => file.id === selected && !file.archivedAt);
  const preview = viewedFile?.preview;
  const closePreview = useCallback(() => {
    setSelected(undefined);
    requestAnimationFrame(() => opener.current?.focus());
  }, []);
  useEffect(() => {
    if (!preview) {
      if (selected) setSelected(undefined);
      return;
    }
    escapeViewer.current = closePreview;
    return () => {
      escapeViewer.current = null;
    };
  }, [preview, selected, closePreview, escapeViewer]);

  function display(next: AttachmentView) {
    setView(next);
    if (preview === "video" && next === "grid") setSelected(undefined);
    try {
      localStorage.setItem(attachmentViewKey, next);
    } catch {
      // The current view still works when browser storage is unavailable.
    }
  }
  async function send(file: File) {
    const success = await upload(file);
    setRetry(success ? undefined : file);
  }
  const filePicker = !readOnly && (
    <input
      ref={input}
      type="file"
      aria-label="Arquivo para anexar"
      hidden
      onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void send(file);
      }}
    />
  );
  if (!files.length && !retry) return filePicker;
  return (
    <section className="document-section" aria-labelledby={titleId}>
      <div className="section-heading">
        <h3 id={titleId}>
          Anexos <span className="section-count">{files.length}</span>
        </h3>
        <div className="attachment-heading-actions">
          {files.length > 0 && (
            <div className="segmented" role="group" aria-label="Modo de visualização dos anexos">
              <IconButton label="Lista" aria-pressed={view === "list"} onClick={() => display("list")}>
                <List />
              </IconButton>
              <IconButton label="Ícones grandes" aria-pressed={view === "grid"} onClick={() => display("grid")}>
                <LayoutGrid />
              </IconButton>
            </div>
          )}
          {!readOnly && (
            <IconButton label="Anexar arquivo" disabled={disabled} onClick={() => input.current?.click()}>
              <Paperclip />
            </IconButton>
          )}
        </div>
      </div>
      {filePicker}
      {viewedFile && preview && (
        <AttachmentViewer
          key={viewedFile.id}
          name={viewedFile.name}
          preview={preview}
          src={api.attachmentUrl(address, viewedFile.id, true)}
          download={api.attachmentUrl(address, viewedFile.id)}
          onClose={closePreview}
        />
      )}
      <div className="assets-grid" data-view={view}>
        {files.map((file) => {
          const media = file.archivedAt ? null : file.preview;
          const inlineVideo = media === "video" && view === "grid";
          const Icon = media === "video" ? Film : FileIcon;
          const visual =
            media === "image" ? (
              <img
                className="asset-thumbnail"
                alt={file.name}
                src={api.attachmentUrl(address, file.id, true)}
                loading="lazy"
              />
            ) : (
              !inlineVideo && (
                <span className="asset-thumbnail asset-file-icon">
                  <Icon aria-hidden="true" />
                </span>
              )
            );
          const name = (
            <span className="asset-name">
              <strong title={file.name}>{file.name}</strong>
              <span className="muted">
                {file.archivedAt
                  ? "Arquivado"
                  : file.size >= 1024
                    ? `${(file.size / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} KB`
                    : `${file.size} B`}
              </span>
            </span>
          );
          return (
            <article className="card-asset" key={file.id} aria-label={file.name}>
              {inlineVideo && (
                <video
                  className="asset-thumbnail"
                  controls
                  preload="metadata"
                  aria-label={file.name}
                  src={api.attachmentUrl(address, file.id, true)}
                />
              )}
              {media && !inlineVideo ? (
                <button
                  type="button"
                  className="asset-entry"
                  aria-label={`Visualizar ${file.name}`}
                  aria-expanded={viewedFile?.id === file.id}
                  onClick={(event) => {
                    opener.current = event.currentTarget;
                    if (viewedFile?.id === file.id) closePreview();
                    else setSelected(file.id);
                  }}
                >
                  {visual}
                  {name}
                </button>
              ) : (
                <div className="asset-entry">
                  {visual}
                  {name}
                </div>
              )}
              <div className="asset-actions">
                {!file.archivedAt && (
                  <a
                    className="icon-button"
                    aria-label={`Baixar ${file.name}`}
                    title={`Baixar ${file.name}`}
                    href={api.attachmentUrl(address, file.id)}
                  >
                    <Download />
                  </a>
                )}
                {!readOnly && (
                  <Menu
                    trigger={
                      <IconButton label={`Ações do anexo ${file.name}`}>
                        <Ellipsis />
                      </IconButton>
                    }
                  >
                    {!file.archivedAt && file.preview === "image" && (
                      <MenuItem
                        icon={<Image />}
                        disabled={disabled}
                        onSelect={() =>
                          void change({ type: "cover.set", value: { kind: "image", attachmentId: file.id } })
                        }
                      >
                        Usar imagem como capa
                      </MenuItem>
                    )}
                    <MenuItem
                      icon={file.archivedAt ? <RotateCcw /> : <Archive />}
                      danger={!file.archivedAt}
                      disabled={disabled}
                      onSelect={async () => {
                        if (
                          (await change({
                            type: "attachment.archive",
                            attachmentId: file.id,
                            archived: !file.archivedAt,
                          })) &&
                          file.id === selected
                        ) {
                          setSelected(undefined);
                        }
                      }}
                    >
                      {file.archivedAt ? "Restaurar anexo" : "Arquivar anexo"}
                    </MenuItem>
                  </Menu>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {retry && !readOnly && (
        <button className="action secondary" disabled={disabled} onClick={() => void send(retry)}>
          Tentar enviar {retry.name}
        </button>
      )}
    </section>
  );
}
