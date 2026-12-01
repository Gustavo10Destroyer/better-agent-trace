import type { CardAddress, CardDetails, CatalogEntry, KanbanCard, KanbanList } from "@agent-trace/contracts";
import { CalendarDays, CheckCircle2, Circle, Hash, Image, Link2, Tags } from "lucide-react";
import type { ReactElement, ReactNode, RefObject } from "react";
import { Popover } from "../../ui/primitives";
import { CardDates, CoverSettings } from "./AssetsSections";
import { LabelChip, formatDate } from "./CardBadge";
import { CatalogSection } from "./CatalogSection";
import type { ChangeCard } from "./DescriptionEditor";
import { DependencySection } from "./RelationsSections";

function Property({
  label,
  icon,
  children,
  editor,
}: {
  label: string;
  icon: ReactElement;
  children: ReactNode;
  editor?: ReactNode;
}) {
  const name = (
    <span className="property-label">
      {icon}
      {label}
    </span>
  );
  const value = <span className="property-value">{children}</span>;
  return editor ? (
    <Popover
      label={label}
      align="end"
      trigger={
        <button type="button" className="property-row" aria-label={label}>
          {name}
          {value}
        </button>
      }
    >
      <div className="property-editor">{editor}</div>
    </Popover>
  ) : (
    <div className="property-row">
      {name}
      {value}
    </div>
  );
}

export function CardProperties({
  panelRef,
  address,
  data,
  entries,
  lists,
  cards,
  readOnly: readonly,
  busy,
  showArchived,
  coverOpen,
  onCoverChange,
  change,
  refresh,
  onChangeList,
  onComplete,
  onOpen,
}: {
  panelRef: RefObject<HTMLElement | null>;
  address: CardAddress;
  data: CardDetails;
  entries: CatalogEntry[];
  lists: KanbanList[];
  cards: KanbanCard[];
  readOnly: boolean;
  busy: boolean;
  showArchived: boolean;
  coverOpen: boolean;
  onCoverChange: (open: boolean) => void;
  change: ChangeCard;
  refresh: () => Promise<unknown>;
  onChangeList: (id: string) => Promise<boolean>;
  onComplete: (done: boolean) => Promise<boolean>;
  onOpen: (card: KanbanCard) => void;
}) {
  const labels = entries.flatMap((entry) =>
    !entry.archivedAt && entry.definition.kind === "label" && data.labelIds.includes(entry.id)
      ? [{ id: entry.id, ...entry.definition }]
      : [],
  );
  const fields = entries.filter(
    (entry) => !entry.archivedAt && entry.definition.kind === "field" && data.fields[entry.id] !== undefined,
  );
  const dependencies = data.dependencies.filter((dependency) => showArchived || !dependency.archivedAt);
  const list = lists.find(({ id }) => id === data.card.parentId);
  const empty = <span className="property-empty">—</span>;
  return (
    <aside ref={panelRef} tabIndex={-1} className="card-properties" aria-labelledby="properties-title">
      <div className="properties-inner">
        <h3 id="properties-title">Propriedades</h3>
        <div className="property-list">
          <Property
            label="Status"
            icon={data.card.completed ? <CheckCircle2 /> : <Circle />}
            editor={
              readonly ? undefined : (
                <div className="stack">
                  <label className="field">
                    Lista atual
                    <select
                      value={data.card.parentId}
                      aria-disabled={busy}
                      onChange={(event) => {
                        if (!busy) void onChangeList(event.currentTarget.value);
                      }}
                    >
                      {lists.map((entry) => (
                        <option value={entry.id} key={entry.id}>
                          {entry.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="card-check">
                    <input
                      type="checkbox"
                      checked={data.card.completed}
                      aria-disabled={busy}
                      onChange={(event) => {
                        if (!busy) void onComplete(event.currentTarget.checked);
                      }}
                    />
                    Concluído
                  </label>
                </div>
              )
            }
          >
            <span className="property-status" data-completed={data.card.completed}>
              {list?.title ?? "Lista arquivada"}
            </span>
          </Property>
          <Property
            label="Etiquetas"
            icon={<Tags />}
            editor={
              readonly ? undefined : (
                <CatalogSection
                  address={address}
                  kind="label"
                  data={data}
                  entries={entries}
                  archived={showArchived}
                  disabled={busy}
                  readOnly={readonly}
                  change={change}
                  onChanged={refresh}
                />
              )
            }
          >
            {labels.length ? labels.map((label) => <LabelChip key={label.id} label={label} />) : empty}
          </Property>
          <Property
            label="Datas"
            icon={<CalendarDays />}
            editor={readonly ? undefined : <CardDates data={data} change={change} disabled={busy} />}
          >
            {data.startDate || data.dueDate ? (
              <span className="property-dates">
                {data.startDate && (
                  <time dateTime={data.startDate} title="Início">
                    {formatDate(data.startDate)}
                  </time>
                )}
                {data.startDate && data.dueDate && <span>–</span>}
                {data.dueDate && (
                  <time dateTime={data.dueDate} title="Vencimento">
                    {formatDate(data.dueDate)}
                  </time>
                )}
              </span>
            ) : (
              empty
            )}
          </Property>
          <Property
            label="Dependências"
            icon={<Link2 />}
            editor={
              readonly ? undefined : (
                <DependencySection
                  data={data}
                  cards={cards}
                  change={change}
                  archived={showArchived}
                  disabled={busy}
                  readOnly={readonly}
                />
              )
            }
          >
            {dependencies.length ? <span className="property-count">{dependencies.length}</span> : empty}
          </Property>
          {dependencies.length > 0 && (
            <ul className="dependency-links">
              {dependencies.map((dependency) => {
                const target = cards.find((card) => card.id === dependency.targetId);
                const type = dependency.relationship === "blocks" ? "Bloqueia" : "Relacionado a";
                return (
                  <li key={dependency.id}>
                    <span>{type}</span>
                    {target ? (
                      <button type="button" title={target.title} onClick={() => onOpen(target)}>
                        {target.title}
                      </button>
                    ) : (
                      <span>{dependency.targetTitle}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <Property
            label="Campos personalizados"
            icon={<Hash />}
            editor={
              readonly ? undefined : (
                <CatalogSection
                  address={address}
                  kind="field"
                  data={data}
                  entries={entries}
                  archived={showArchived}
                  disabled={busy}
                  readOnly={readonly}
                  change={change}
                  onChanged={refresh}
                />
              )
            }
          >
            {fields.length ? <span className="property-count">{fields.length}</span> : empty}
          </Property>
          {fields.length > 0 && (
            <dl className="filled-fields">
              {fields.map((entry) => {
                const value = data.fields[entry.id];
                return (
                  <div key={entry.id}>
                    <dt>{entry.definition.title}</dt>
                    <dd>{typeof value === "boolean" ? (value ? "Sim" : "Não") : value}</dd>
                  </div>
                );
              })}
            </dl>
          )}
          {!readonly && (
            <Popover
              label="Capa"
              align="end"
              open={coverOpen}
              onOpenChange={onCoverChange}
              trigger={
                <button type="button" className="property-row" aria-label="Capa">
                  <span className="property-label">
                    <Image /> Capa
                  </span>
                  <span className="property-value">
                    {data.cover ? (data.cover.kind === "image" ? "Imagem" : "Cor") : empty}
                  </span>
                </button>
              }
            >
              <div className="property-editor">
                <CoverSettings data={data} change={change} disabled={busy} />
              </div>
            </Popover>
          )}
        </div>
        <dl className="property-audit">
          <div>
            <dt>Criado em</dt>
            <dd>
              <time dateTime={data.card.createdAt}>{formatDate(data.card.createdAt.slice(0, 10), true)}</time>
            </dd>
          </div>
          <div>
            <dt>Atualizado em</dt>
            <dd>
              <time dateTime={data.card.updatedAt}>{formatDate(data.card.updatedAt.slice(0, 10), true)}</time>
            </dd>
          </div>
        </dl>
      </div>
    </aside>
  );
}
