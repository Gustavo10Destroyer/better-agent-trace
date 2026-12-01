import type { CardDetails } from "@agent-trace/contracts";
import { Archive, ArrowDown, ArrowUp, Ellipsis, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import { IconButton, InlineTitle, Menu, MenuItem, MenuSeparator } from "../../ui/primitives";
import type { ChangeCard } from "./DescriptionEditor";

type Checklist = CardDetails["checklists"][number];
type ChecklistItem = Checklist["items"][number];

export function NewTitle({
  label,
  button,
  onAdd,
  disabled,
  onCancel,
  autoFocus,
}: {
  label: string;
  button: string;
  onAdd: (title: string) => Promise<boolean>;
  disabled: boolean;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  return (
    <form
      className="quick-entry"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const title = String(new FormData(form).get("title")).trim();
        if (title && (await onAdd(title))) form.reset();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && onCancel) {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <input aria-label={label} placeholder={label} name="title" required maxLength={200} autoFocus={autoFocus} />
      <button className="action secondary" disabled={disabled}>
        {button}
      </button>
    </form>
  );
}

export function ChecklistsSection({
  data,
  change,
  archived,
  disabled,
  readOnly,
  creating,
  setCreating,
}: {
  data: CardDetails;
  change: ChangeCard;
  archived: boolean;
  disabled: boolean;
  readOnly: boolean;
  creating: boolean;
  setCreating: (value: boolean) => void;
}) {
  const lists = data.checklists.filter((list) => !list.archivedAt || archived);
  if (!lists.length && !creating) return null;
  return (
    <section className="document-section" aria-labelledby="checklists-title">
      <div className="section-heading">
        <h3 id="checklists-title">Checklists</h3>
        {!readOnly && !creating && (
          <IconButton label="Novo checklist" onClick={() => setCreating(true)}>
            <Plus />
          </IconButton>
        )}
      </div>
      <div className="checklists">
        {lists.map((list) => (
          <ChecklistView
            key={list.id}
            list={list}
            change={change}
            showArchived={archived}
            disabled={disabled}
            readOnly={readOnly}
          />
        ))}
        {creating && !readOnly && (
          <NewTitle
            label="Nome do checklist"
            button="Adicionar checklist"
            disabled={disabled}
            autoFocus
            onCancel={() => setCreating(false)}
            onAdd={async (title) => {
              const added = await change({ type: "checklist.create", title });
              if (added) setCreating(false);
              return added;
            }}
          />
        )}
      </div>
    </section>
  );
}

function ChecklistView({
  list,
  change,
  showArchived,
  disabled,
  readOnly,
}: {
  list: Checklist;
  change: ChangeCard;
  showArchived: boolean;
  disabled: boolean;
  readOnly: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState<{ id: string; checked: boolean }>();
  const active = list.items.filter((item) => !item.archivedAt);
  const isCompleted = (item: ChecklistItem) => (pending?.id === item.id ? pending.checked : item.completed);
  const completed = active.filter(isCompleted).length;
  const items = showArchived ? list.items : active;
  const editable = !readOnly && !list.archivedAt;
  return (
    <article className="checklist" aria-label={list.title}>
      <div className="section-heading checklist-heading">
        <h4 aria-label={list.title}>
          <InlineTitle
            value={list.title}
            label="Renomear checklist"
            onSave={editable ? (title) => change({ type: "checklist.edit", checklistId: list.id, title }) : undefined}
          />
        </h4>
        <span className="muted checklist-count">{list.archivedAt ? "Arquivado" : `${completed}/${active.length}`}</span>
        {!readOnly && (
          <Menu
            trigger={
              <IconButton label={`Ações do checklist ${list.title}`}>
                <Ellipsis />
              </IconButton>
            }
          >
            <MenuItem
              icon={list.archivedAt ? <RotateCcw /> : <Archive />}
              danger={!list.archivedAt}
              disabled={disabled}
              onSelect={() =>
                void change({ type: "checklist.archive", checklistId: list.id, archived: !list.archivedAt })
              }
            >
              {list.archivedAt ? "Restaurar checklist" : "Arquivar checklist"}
            </MenuItem>
          </Menu>
        )}
      </div>
      {active.length > 0 && (
        <progress max={active.length} value={completed} aria-label={`Progresso de ${list.title}`} />
      )}
      <ul className="checklist-items">
        {items.map((item) => {
          const index = active.findIndex(({ id }) => id === item.id);
          const canEdit = editable && !item.archivedAt;
          const update = (title: string, checked: boolean) =>
            change({
              type: "checklistItem.edit",
              checklistId: list.id,
              itemId: item.id,
              title,
              completed: checked,
            });
          return (
            <li key={item.id} className="checklist-item" data-checked={isCompleted(item)}>
              <input
                type="checkbox"
                aria-label={item.title}
                checked={isCompleted(item)}
                disabled={!canEdit}
                aria-disabled={canEdit && (disabled || Boolean(pending))}
                onChange={async (event) => {
                  if (disabled || pending) return;
                  const checked = event.currentTarget.checked;
                  setPending({ id: item.id, checked });
                  try {
                    await update(item.title, checked);
                  } finally {
                    setPending(undefined);
                  }
                }}
              />
              <InlineTitle
                value={item.title}
                label={`Renomear item ${item.title}`}
                onSave={canEdit ? (title) => update(title, item.completed) : undefined}
              />
              {item.archivedAt && <span className="resource-meta">Arquivado</span>}
              {editable && (
                <Menu
                  trigger={
                    <IconButton className="checklist-action" label={`Ações do item ${item.title}`}>
                      <Ellipsis />
                    </IconButton>
                  }
                >
                  {!item.archivedAt && (
                    <>
                      <MenuItem
                        icon={<ArrowUp />}
                        disabled={disabled || index <= 0}
                        onSelect={() =>
                          void change({
                            type: "checklistItem.move",
                            checklistId: list.id,
                            itemId: item.id,
                            beforeId: active[index - 1]?.id ?? null,
                          })
                        }
                      >
                        Subir {item.title}
                      </MenuItem>
                      <MenuItem
                        icon={<ArrowDown />}
                        disabled={disabled || index === active.length - 1}
                        onSelect={() =>
                          void change({
                            type: "checklistItem.move",
                            checklistId: list.id,
                            itemId: item.id,
                            beforeId: active[index + 2]?.id ?? null,
                          })
                        }
                      >
                        Descer {item.title}
                      </MenuItem>
                      <MenuSeparator />
                    </>
                  )}
                  <MenuItem
                    icon={item.archivedAt ? <RotateCcw /> : <Archive />}
                    danger={!item.archivedAt}
                    disabled={disabled}
                    onSelect={() =>
                      void change({
                        type: "checklistItem.archive",
                        checklistId: list.id,
                        itemId: item.id,
                        archived: !item.archivedAt,
                      })
                    }
                  >
                    {item.archivedAt ? "Restaurar item" : "Arquivar item"}
                  </MenuItem>
                </Menu>
              )}
            </li>
          );
        })}
      </ul>
      {editable &&
        (adding ? (
          <NewTitle
            label="Título do novo item"
            button="Adicionar item"
            disabled={disabled}
            autoFocus
            onCancel={() => setAdding(false)}
            onAdd={(title) => change({ type: "checklistItem.create", checklistId: list.id, title })}
          />
        ) : (
          <button className="action quiet add-content" type="button" onClick={() => setAdding(true)}>
            <Plus /> Adicionar item
          </button>
        ))}
    </article>
  );
}
