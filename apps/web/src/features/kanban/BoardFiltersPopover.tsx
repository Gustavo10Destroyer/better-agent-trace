import type { CardPreview } from "@agent-trace/contracts";
import { ChevronDown, SlidersHorizontal, X } from "lucide-react";
import { useState } from "react";
import { Popover } from "../../ui/primitives";
import { contentOptions, dueOptions, emptyBoardFilters } from "./board-filters";
import type { BoardFilters } from "./board-filters";

export function BoardFiltersPopover({
  value,
  labels,
  activeCount,
  onChange,
}: {
  value: BoardFilters;
  labels: CardPreview["labels"];
  activeCount: number;
  onChange: (value: BoardFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      label="Filtros do quadro"
      align="end"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button type="button" className="action secondary filter-trigger" data-active={activeCount > 0}>
          <SlidersHorizontal /> Filtros{" "}
          {activeCount > 0 ? <span className="filter-number">{activeCount}</span> : <ChevronDown />}
        </button>
      }
    >
      <div className="board-filter-options">
        <label className="field">
          Conclusão
          <select
            value={value.completion}
            onChange={(event) =>
              onChange({ ...value, completion: event.currentTarget.value as BoardFilters["completion"] })
            }
          >
            <option value="all">Todos os cartões</option>
            <option value="open">Em aberto</option>
            <option value="done">Concluídos</option>
          </select>
        </label>
        <label className="field">
          Etiqueta
          <select
            value={value.labelId}
            onChange={(event) => onChange({ ...value, labelId: event.currentTarget.value })}
          >
            <option value="">Todas as etiquetas</option>
            {value.labelId && !labels.some(({ id }) => id === value.labelId) && (
              <option value={value.labelId}>Etiqueta sem cartões</option>
            )}
            {labels.map((label) => (
              <option key={label.id} value={label.id}>
                {label.title}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Vencimento
          <select
            value={value.due}
            onChange={(event) => onChange({ ...value, due: event.currentTarget.value as BoardFilters["due"] })}
          >
            {Object.entries(dueOptions).map(([option, title]) => (
              <option key={option} value={option}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="board-filter-content">
          <legend>Com conteúdo</legend>
          {(Object.keys(contentOptions) as (keyof typeof contentOptions)[]).map((key) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={value.content.includes(key)}
                onChange={(event) =>
                  onChange({
                    ...value,
                    content: event.currentTarget.checked
                      ? [...value.content, key]
                      : value.content.filter((entry) => entry !== key),
                  })
                }
              />
              {contentOptions[key]}
            </label>
          ))}
        </fieldset>
        <button
          type="button"
          className="action quiet"
          disabled={activeCount === 0}
          onClick={() => {
            onChange(emptyBoardFilters);
            setOpen(false);
          }}
        >
          <X /> Limpar filtros
        </button>
      </div>
    </Popover>
  );
}
