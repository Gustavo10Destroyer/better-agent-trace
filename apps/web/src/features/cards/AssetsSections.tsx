import type { CardAddress, CardDetails } from "@agent-trace/contracts";
import { api } from "../../lib/api";
import type { ChangeCard } from "./DescriptionEditor";

export function CardDates({
  data,
  change,
  disabled,
  readOnly,
}: {
  data: CardDetails;
  change: ChangeCard;
  disabled: boolean;
  readOnly: boolean;
}) {
  return (
    <form
      className="inline-form"
      key={`${data.startDate ?? ""}/${data.dueDate ?? ""}`}
      onSubmit={(event) => {
        event.preventDefault();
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
        <input type="date" name="startDate" defaultValue={data.startDate ?? ""} readOnly={readOnly} />
      </label>
      <label className="field">
        Vencimento
        <input type="date" name="dueDate" defaultValue={data.dueDate ?? ""} readOnly={readOnly} />
      </label>
      {!readOnly && (
        <button className="action secondary" disabled={disabled}>
          Salvar datas
        </button>
      )}
    </form>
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
}: {
  address: CardAddress;
  data: CardDetails;
  change: ChangeCard;
  upload: (file: File) => Promise<boolean>;
  archived: boolean;
  disabled: boolean;
  readOnly: boolean;
}) {
  const files = data.attachments.filter((attachment) => archived || !attachment.archivedAt);
  return (
    <div className="stack">
      <div className="card-cover-settings stack">
        <h4>Capa do cartão</h4>
        {data.cover?.kind === "color" && (
          <div className="card-cover-swatch" style={{ backgroundColor: data.cover.color }} aria-label="Capa de cor" />
        )}
        {data.cover?.kind === "image" && (
          <img
            className="card-asset-preview"
            alt="Capa do cartão"
            src={api.attachmentUrl(address, data.cover.attachmentId, true)}
          />
        )}
        {!readOnly && (
          <form
            className="inline-form"
            key={data.cover?.kind === "color" ? data.cover.color : "no-color"}
            onSubmit={(event) => {
              event.preventDefault();
              const color = String(new FormData(event.currentTarget).get("color"));
              void change({ type: "cover.set", value: { kind: "color", color } });
            }}
          >
            <label className="field card-color-field">
              Cor da capa
              <input
                name="color"
                type="color"
                defaultValue={data.cover?.kind === "color" ? data.cover.color : "#5f69bd"}
              />
            </label>
            <button className="action secondary" disabled={disabled}>
              Usar cor como capa
            </button>
            {data.cover && (
              <button
                className="action quiet"
                type="button"
                disabled={disabled}
                onClick={() => void change({ type: "cover.set", value: null })}
              >
                Remover capa
              </button>
            )}
          </form>
        )}
      </div>
      {files.length === 0 && <p className="muted">Nenhum anexo.</p>}
      {files.map((file) => (
        <article className="stack card-subpanel" key={file.id} aria-label={file.name}>
          <div className="section-heading">
            <strong>{file.name}</strong>
            <span className="muted">
              {file.archivedAt ? "Arquivado" : `${new Intl.NumberFormat("pt-BR").format(file.size)} bytes`}
            </span>
          </div>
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
          <div className="row">
            {!file.archivedAt && (
              <a className="action secondary" href={api.attachmentUrl(address, file.id)}>
                Baixar
              </a>
            )}
            {!readOnly && (
              <>
                {!file.archivedAt && file.preview === "image" && (
                  <button
                    className="action quiet"
                    type="button"
                    disabled={disabled}
                    onClick={() => void change({ type: "cover.set", value: { kind: "image", attachmentId: file.id } })}
                  >
                    Usar imagem como capa
                  </button>
                )}
                <button
                  className="action quiet"
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    void change({ type: "attachment.archive", attachmentId: file.id, archived: !file.archivedAt })
                  }
                >
                  {file.archivedAt ? "Restaurar anexo" : "Arquivar anexo"}
                </button>
              </>
            )}
          </div>
        </article>
      ))}
      {!readOnly && (
        <form
          className="inline-form"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const file = new FormData(form).get("file");
            if (file instanceof File && file.name && (await upload(file))) form.reset();
          }}
        >
          <label className="field">
            Arquivo para anexar
            <input name="file" type="file" required />
          </label>
          <button className="action secondary" disabled={disabled}>
            Enviar anexo
          </button>
        </form>
      )}
    </div>
  );
}
