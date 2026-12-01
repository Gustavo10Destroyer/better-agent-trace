import type { CardDetails } from "@agent-trace/contracts";
import type { ChangeCard } from "./DescriptionEditor";

type Checklist = CardDetails["checklists"][number];

export function NewTitle({
  label,
  button,
  onAdd,
  disabled,
}: {
  label: string;
  button: string;
  onAdd: (title: string) => Promise<boolean>;
  disabled: boolean;
}) {
  return (
    <form
      className="inline-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const title = String(new FormData(form).get("title")).trim();
        if (title && (await onAdd(title))) form.reset();
      }}
    >
      <label className="field">
        {label}
        <input name="title" required maxLength={200} />
      </label>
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
}: {
  data: CardDetails;
  change: ChangeCard;
  archived: boolean;
  disabled: boolean;
  readOnly: boolean;
}) {
  const lists = data.checklists.filter((list) => !list.archivedAt || archived);
  return (
    <div className="stack">
      {lists.length === 0 && <p className="muted">Nenhum checklist.</p>}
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
      {!readOnly && (
        <NewTitle
          label="Nome do checklist"
          button="Adicionar checklist"
          disabled={disabled}
          onAdd={(title) => change({ type: "checklist.create", title })}
        />
      )}
    </div>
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
  const active = list.items.filter((item) => !item.archivedAt);
  const completed = active.filter((item) => item.completed).length;
  const items = showArchived ? list.items : active;

  return (
    <article className="card-subpanel stack" aria-label={list.title}>
      <div className="section-heading">
        <h4>{list.title}</h4>
        <span className="muted">{list.archivedAt ? "Arquivado" : `${completed}/${active.length} concluídos`}</span>
      </div>
      {active.length > 0 && (
        <progress max={active.length} value={completed} aria-label={`Progresso de ${list.title}`} />
      )}
      {!readOnly && !list.archivedAt && (
        <form
          className="inline-form"
          key={list.title}
          onSubmit={(event) => {
            event.preventDefault();
            const title = String(new FormData(event.currentTarget).get("title")).trim();
            if (title) void change({ type: "checklist.edit", checklistId: list.id, title });
          }}
        >
          <label className="field">
            Renomear checklist
            <input name="title" defaultValue={list.title} required maxLength={200} />
          </label>
          <button className="action quiet" disabled={disabled}>
            Renomear
          </button>
        </form>
      )}
      {items.length > 0 && (
        <ul className="resource-list card-checklist">
          {items.map((item) => {
            const index = active.findIndex(({ id }) => id === item.id);
            const status = Boolean(item.archivedAt || list.archivedAt || readOnly);
            return (
              <li key={item.id}>
                <label className="card-check">
                  <input
                    type="checkbox"
                    checked={item.completed}
                    disabled={disabled || status}
                    onChange={(event) =>
                      void change({
                        type: "checklistItem.edit",
                        checklistId: list.id,
                        itemId: item.id,
                        title: item.title,
                        completed: event.currentTarget.checked,
                      })
                    }
                  />
                  <span>{item.title}</span>
                </label>
                {!list.archivedAt && !readOnly && (
                  <div className="row">
                    {!item.archivedAt && (
                      <>
                        <button
                          type="button"
                          className="action quiet"
                          aria-label={`Subir ${item.title}`}
                          disabled={disabled || index <= 0}
                          onClick={() =>
                            void change({
                              type: "checklistItem.move",
                              checklistId: list.id,
                              itemId: item.id,
                              beforeId: active[index - 1]?.id ?? null,
                            })
                          }
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="action quiet"
                          aria-label={`Descer ${item.title}`}
                          disabled={disabled || index === active.length - 1}
                          onClick={() =>
                            void change({
                              type: "checklistItem.move",
                              checklistId: list.id,
                              itemId: item.id,
                              beforeId: active[index + 2]?.id ?? null,
                            })
                          }
                        >
                          ↓
                        </button>
                        <details className="card-inline-details">
                          <summary>Editar item</summary>
                          <form
                            className="inline-form"
                            key={item.title}
                            onSubmit={(event) => {
                              event.preventDefault();
                              const title = String(new FormData(event.currentTarget).get("title")).trim();
                              if (title)
                                void change({
                                  type: "checklistItem.edit",
                                  checklistId: list.id,
                                  itemId: item.id,
                                  title,
                                  completed: item.completed,
                                });
                            }}
                          >
                            <label className="field">
                              Título do item
                              <input name="title" defaultValue={item.title} maxLength={200} required />
                            </label>
                            <button className="action quiet" disabled={disabled}>
                              Salvar item
                            </button>
                          </form>
                        </details>
                      </>
                    )}
                    <button
                      type="button"
                      className="action quiet"
                      disabled={disabled}
                      aria-label={`${item.archivedAt ? "Restaurar" : "Arquivar"} item ${item.title}`}
                      onClick={() =>
                        void change({
                          type: "checklistItem.archive",
                          checklistId: list.id,
                          itemId: item.id,
                          archived: !item.archivedAt,
                        })
                      }
                    >
                      {item.archivedAt ? "Restaurar item" : "Arquivar item"}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!readOnly && (
        <>
          {!list.archivedAt && (
            <NewTitle
              label="Título do novo item"
              button="Adicionar item"
              disabled={disabled}
              onAdd={(title) => change({ type: "checklistItem.create", checklistId: list.id, title })}
            />
          )}
          <button
            type="button"
            className="action quiet"
            disabled={disabled}
            onClick={() =>
              void change({
                type: "checklist.archive",
                checklistId: list.id,
                archived: !list.archivedAt,
              })
            }
          >
            {list.archivedAt ? "Restaurar checklist" : "Arquivar checklist"}
          </button>
        </>
      )}
    </article>
  );
}
