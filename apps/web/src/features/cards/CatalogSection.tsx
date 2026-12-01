import { Archive, Ellipsis, Pencil, Plus, RotateCcw } from "lucide-react";
import { IconButton, Menu, MenuItem } from "../../ui/primitives";
import type { BoardAddress, CardDetails, CatalogEntry, CatalogInput, FieldValue } from "@agent-trace/contracts";
import { useMutation } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { RequestError } from "../workspaces/Feedback";
import type { ChangeCard } from "./DescriptionEditor";

const fieldTypes = {
  text: "Texto",
  number: "Número",
  checkbox: "Sim ou não",
  date: "Data",
  select: "Seleção",
} as const;

export function CatalogSection({
  address,
  data,
  entries,
  kind,
  archived,
  disabled,
  readOnly,
  change,
  onChanged,
}: {
  address: BoardAddress;
  data: CardDetails;
  entries: CatalogEntry[];
  kind: "label" | "field";
  archived: boolean;
  disabled: boolean;
  readOnly: boolean;
  change: ChangeCard;
  onChanged: () => Promise<unknown>;
}) {
  const [edit, setEdit] = useState<CatalogEntry>();
  const [creating, setCreating] = useState(false);
  const [focusId, setFocusId] = useState<string>();
  const activeRow = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (focusId && !creating && !edit) {
      activeRow.current?.querySelector<HTMLElement>("input, select, button")?.focus();
      setFocusId(undefined);
    }
  }, [creating, edit, focusId]);
  const visible = entries.filter((entry) => entry.definition.kind === kind && (archived || !entry.archivedAt));
  const mutation = useMutation({ mutationFn: (run: () => Promise<CatalogEntry>) => run(), onSuccess: onChanged });
  const busy = disabled || mutation.isPending;

  async function save(definition: CatalogInput, entry?: CatalogEntry) {
    try {
      const saved = await mutation.mutateAsync(() =>
        entry
          ? api.editDefinition(address, entry.id, entry.revision, definition)
          : api.createDefinition(address, definition, crypto.randomUUID()),
      );
      setFocusId(saved.id);
      setEdit(undefined);
      setCreating(false);
      return true;
    } catch {
      return false;
    }
  }

  return (
    <div className="stack property-editor">
      {visible.length === 0 && (
        <p className="muted">
          {kind === "label" ? "Nenhuma etiqueta no quadro." : "Nenhum campo personalizado no quadro."}
        </p>
      )}
      {visible.map((entry) => (
        <div className="catalog-entry" key={entry.id} ref={focusId === entry.id ? activeRow : undefined}>
          <div className="catalog-value">
            {entry.archivedAt ? (
              <span>
                {entry.definition.title} <span className="resource-meta">Arquivado</span>
              </span>
            ) : entry.definition.kind === "label" ? (
              <label className="card-check">
                <input
                  type="checkbox"
                  checked={data.labelIds.includes(entry.id)}
                  disabled={readOnly}
                  aria-disabled={busy || readOnly}
                  onChange={(event) => {
                    if (!busy) {
                      void change({ type: "label.set", labelId: entry.id, selected: event.currentTarget.checked });
                    }
                  }}
                />
                <span
                  className="card-label-dot"
                  style={{ backgroundColor: entry.definition.color }}
                  aria-hidden="true"
                />
                {entry.definition.title}
              </label>
            ) : (
              <FieldInput
                entry={entry}
                definition={entry.definition}
                value={data.fields[entry.id]}
                disabled={busy}
                readOnly={readOnly}
                change={change}
              />
            )}
            {!readOnly && (
              <Menu
                trigger={
                  <IconButton label={`Ações de ${entry.definition.title}`}>
                    <Ellipsis />
                  </IconButton>
                }
              >
                {!entry.archivedAt && (
                  <MenuItem icon={<Pencil />} onSelect={() => setEdit(edit?.id === entry.id ? undefined : entry)}>
                    {edit?.id === entry.id ? "Fechar edição" : kind === "label" ? "Editar etiqueta" : "Editar campo"}
                  </MenuItem>
                )}
                <MenuItem
                  icon={entry.archivedAt ? <RotateCcw /> : <Archive />}
                  disabled={busy}
                  danger={!entry.archivedAt}
                  onSelect={() =>
                    mutation.mutate(() => api.archiveDefinition(address, entry.id, entry.revision, !entry.archivedAt))
                  }
                >
                  {entry.archivedAt ? "Restaurar" : "Arquivar"} {kind === "label" ? "etiqueta" : "campo"}
                </MenuItem>
              </Menu>
            )}
          </div>
          {edit?.id === entry.id && (
            <DefinitionForm
              initial={edit.definition}
              kind={kind}
              disabled={busy}
              onSave={(value) => save(value, edit)}
            />
          )}
        </div>
      ))}
      {!readOnly &&
        (creating ? (
          <DefinitionForm kind={kind} disabled={busy} onSave={save} />
        ) : (
          <button className="action quiet" type="button" onClick={() => setCreating(true)}>
            <Plus /> {kind === "label" ? "Nova etiqueta" : "Novo campo"}
          </button>
        ))}
      <RequestError error={mutation.error} onRetry={onChanged} />
    </div>
  );
}

function DefinitionForm({
  kind,
  initial,
  onSave,
  disabled,
}: {
  kind: CatalogInput["kind"];
  initial?: CatalogInput;
  onSave: (definition: CatalogInput) => Promise<boolean>;
  disabled: boolean;
}) {
  const [type, setType] = useState<keyof typeof fieldTypes>(initial?.kind === "field" ? initial.fieldType : "text");
  return (
    <form
      className="stack card-definition-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (disabled) return;
        const form = event.currentTarget;
        const values = new FormData(form);
        const title = String(values.get("title")).trim();
        if (!title) return;
        const definition: CatalogInput =
          kind === "label"
            ? { kind, title, color: String(values.get("color")) }
            : {
                kind,
                title,
                fieldType: type,
                options:
                  type === "select"
                    ? String(values.get("options"))
                        .split("\n")
                        .map((item) => item.trim())
                        .filter(Boolean)
                    : [],
              };
        if ((await onSave(definition)) && !initial) {
          form.reset();
          setType("text");
        }
      }}
    >
      <div className="inline-form">
        <label className="field">
          {kind === "label" ? "Nome da etiqueta" : "Nome do campo"}
          <input name="title" autoFocus defaultValue={initial?.title ?? ""} required maxLength={200} />
        </label>
        {kind === "label" ? (
          <label className="field card-color-field">
            Cor da etiqueta
            <input type="color" name="color" defaultValue={initial?.kind === "label" ? initial.color : "#5f69bd"} />
          </label>
        ) : (
          <label className="field">
            Tipo do campo
            <select
              name="type"
              value={type}
              onChange={(event) => setType(event.currentTarget.value as keyof typeof fieldTypes)}
            >
              {Object.entries(fieldTypes).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {kind === "field" && type === "select" && (
        <label className="field">
          Opções do campo, uma por linha
          <textarea
            name="options"
            rows={3}
            defaultValue={initial?.kind === "field" ? initial.options.join("\n") : ""}
            required
          />
        </label>
      )}
      <button className="action secondary" aria-disabled={disabled}>
        {initial ? "Salvar definição" : kind === "label" ? "Criar etiqueta" : "Criar campo"}
      </button>
    </form>
  );
}

function FieldInput({
  entry,
  definition,
  value,
  readOnly,
  disabled,
  change,
}: {
  entry: CatalogEntry;
  definition: Extract<CatalogInput, { kind: "field" }>;
  value: FieldValue | undefined;
  readOnly: boolean;
  disabled: boolean;
  change: ChangeCard;
}) {
  const type = definition.fieldType;
  if (readOnly)
    return (
      <p>
        {definition.title} {value === undefined ? "—" : typeof value === "boolean" ? (value ? "Sim" : "Não") : value}
      </p>
    );

  return (
    <form
      className="field-value-form"
      key={String(value)}
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled) return;
        const raw = String(new FormData(event.currentTarget).get("value"));
        const parsed = raw === "" ? null : type === "number" ? Number(raw) : type === "checkbox" ? raw === "true" : raw;
        void change({ type: "field.set", fieldId: entry.id, value: parsed });
      }}
    >
      <label className="field">
        {definition.title}
        {type === "checkbox" ? (
          <select name="value" defaultValue={value === undefined ? "" : String(value)}>
            <option value="">Sem valor</option>
            <option value="true">Sim</option>
            <option value="false">Não</option>
          </select>
        ) : type === "select" ? (
          <select name="value" defaultValue={value === undefined ? "" : String(value)}>
            <option value="">Sem valor</option>
            {definition.options.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        ) : (
          <input
            name="value"
            type={type === "number" || type === "date" ? type : "text"}
            step={type === "number" ? "any" : undefined}
            defaultValue={value === undefined ? "" : String(value)}
            maxLength={20_000}
          />
        )}
      </label>
      <button className="action secondary" aria-disabled={disabled}>
        Salvar valor
      </button>
    </form>
  );
}
