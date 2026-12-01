import type { CardAddress, CardDetails } from "@agent-trace/contracts";
import { Archive, Download, Ellipsis, Image, Paperclip, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import type { RefObject } from "react";
import { api } from "../../lib/api";
import { IconButton, Menu, MenuItem } from "../../ui/primitives";
import type { ChangeCard } from "./DescriptionEditor";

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
}: {
  address: CardAddress;
  data: CardDetails;
  change: ChangeCard;
  upload: (file: File) => Promise<boolean>;
  archived: boolean;
  disabled: boolean;
  readOnly: boolean;
  input: RefObject<HTMLInputElement | null>;
}) {
  const [retry, setRetry] = useState<File>();
  const files = data.attachments.filter((attachment) => archived || !attachment.archivedAt);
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
    <section className="document-section" aria-labelledby="attachments-title">
      <div className="section-heading">
        <h3 id="attachments-title">
          Anexos <span className="section-count">{files.length}</span>
        </h3>
        {!readOnly && (
          <IconButton label="Anexar arquivo" disabled={disabled} onClick={() => input.current?.click()}>
            <Paperclip />
          </IconButton>
        )}
      </div>
      {filePicker}
      <div className="assets-grid">
        {files.map((file) => (
          <article className="card-asset" key={file.id} aria-label={file.name}>
            {!file.archivedAt && file.preview === "image" && (
              <img
                className="card-asset-preview"
                alt={file.name}
                src={api.attachmentUrl(address, file.id, true)}
                loading="lazy"
              />
            )}
            {!file.archivedAt && file.preview === "video" && (
              <video
                className="card-asset-preview"
                controls
                preload="metadata"
                aria-label={file.name}
                src={api.attachmentUrl(address, file.id, true)}
              />
            )}
            <div className="asset-meta">
              {!file.preview && <Paperclip />}
              <div className="asset-name">
                <strong title={file.name}>{file.name}</strong>
                <span className="muted">
                  {file.archivedAt
                    ? "Arquivado"
                    : file.size >= 1024
                      ? `${(file.size / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} KB`
                      : `${file.size} B`}
                </span>
              </div>
              {!file.archivedAt && (
                <a
                  className="icon-button"
                  aria-label="Baixar"
                  title="Baixar"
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
                    onSelect={() =>
                      void change({ type: "attachment.archive", attachmentId: file.id, archived: !file.archivedAt })
                    }
                  >
                    {file.archivedAt ? "Restaurar anexo" : "Arquivar anexo"}
                  </MenuItem>
                </Menu>
              )}
            </div>
          </article>
        ))}
      </div>
      {retry && !readOnly && (
        <button className="action secondary" disabled={disabled} onClick={() => void send(retry)}>
          Tentar enviar {retry.name}
        </button>
      )}
    </section>
  );
}
