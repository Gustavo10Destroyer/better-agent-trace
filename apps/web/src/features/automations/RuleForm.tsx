import type {
  Automation,
  AutomationAction,
  AutomationCondition,
  AutomationTrigger,
  CatalogInput,
  FieldValue,
  KanbanList,
  NewAutomation,
} from "@agent-trace/contracts";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { IconButton } from "../../ui/primitives";
import { RequestError } from "../workspaces/Feedback";

type Option = { id: string; title: string };
type Field = Option & Extract<CatalogInput, { kind: "field" }>;
export type Choices = { lists: KanbanList[]; labels: Option[]; fields: Field[] };

const triggerNames: Record<AutomationTrigger["type"], string> = {
  card_created: "Ao criar um cartão",
  card_moved: "Ao mover um cartão",
  completion_changed: "Ao mudar a conclusão",
  field_changed: "Ao alterar um campo",
  dates_changed: "Ao mudar uma data",
  due: "Ao chegar o vencimento",
};
const conditionNames: Record<AutomationCondition["type"], string> = {
  list: "Está na lista",
  complete: "Estado de conclusão",
  label: "Etiqueta no cartão",
  field: "Valor de um campo",
};
const actionNames: Record<AutomationAction["type"], string> = {
  move: "Mover para uma lista",
  complete: "Alterar conclusão",
  label: "Alterar etiqueta",
  field: "Alterar um campo",
  archive: "Arquivar cartão",
};

export function describeTrigger(trigger: AutomationTrigger, choices: Choices) {
  if (trigger.type === "completion_changed")
    return trigger.completed ? "Ao concluir um cartão" : "Ao reabrir um cartão";
  if (trigger.type === "card_moved" && trigger.listId) {
    const list = choices.lists.find(({ id }) => id === trigger.listId);
    return list ? `Ao mover para ${list.title}` : "Ao mover para uma lista indisponível";
  }
  if (trigger.type === "field_changed") {
    const field = choices.fields.find(({ id }) => id === trigger.fieldId);
    return field ? `Ao alterar ${field.title}` : "Ao alterar um campo indisponível";
  }
  return triggerNames[trigger.type];
}

function ResourceSelect({
  label,
  value,
  options,
  onChange,
  empty,
}: {
  label: string;
  value: string;
  options: readonly Option[];
  onChange: (value: string) => void;
  empty?: string;
}) {
  return (
    <label className="field">
      {label}
      <select required={!empty} value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {empty && <option value="">{empty}</option>}
        {value && !options.some((option) => option.id === value) && <option value={value}>Indisponível</option>}
        {options.map(({ id, title }) => (
          <option key={id} value={id}>
            {title}
          </option>
        ))}
      </select>
    </label>
  );
}

function ToggleSelect({
  label,
  value,
  onChange,
  enabled,
  disabled,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  enabled: string;
  disabled: string;
}) {
  return (
    <label className="field">
      {label}
      <select value={value ? "true" : "false"} onChange={(event) => onChange(event.currentTarget.value === "true")}>
        <option value="true">{enabled}</option>
        <option value="false">{disabled}</option>
      </select>
    </label>
  );
}

function TriggerFields({
  trigger,
  options,
  onChange,
}: {
  trigger: AutomationTrigger;
  options: Choices;
  onChange: (value: AutomationTrigger) => void;
}) {
  return (
    <div className="automation-fields">
      <label className="field">
        Gatilho
        <select
          value={trigger.type}
          onChange={(event) => {
            const type = event.currentTarget.value as AutomationTrigger["type"];
            if (type === "completion_changed") onChange({ type, completed: true });
            else if (type === "field_changed") onChange({ type, fieldId: options.fields[0]!.id });
            else onChange({ type });
          }}
        >
          {Object.entries(triggerNames).map(([type, label]) => (
            <option key={type} value={type} disabled={type === "field_changed" && !options.fields.length}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {trigger.type === "card_moved" && (
        <ResourceSelect
          label="Lista de destino"
          options={options.lists}
          empty="Qualquer lista"
          value={trigger.listId ?? ""}
          onChange={(listId) => onChange(listId ? { ...trigger, listId } : { type: trigger.type })}
        />
      )}
      {trigger.type === "completion_changed" && (
        <ToggleSelect
          label="Alteração"
          value={trigger.completed}
          onChange={(completed) => onChange({ ...trigger, completed })}
          enabled="Cartão concluído"
          disabled="Cartão reaberto"
        />
      )}
      {trigger.type === "field_changed" && (
        <ResourceSelect
          label="Campo"
          options={options.fields}
          value={trigger.fieldId}
          onChange={(fieldId) => onChange({ ...trigger, fieldId })}
        />
      )}
    </div>
  );
}

function ValueInput({
  field,
  value,
  onChange,
}: {
  field?: Field | undefined;
  value: FieldValue | null;
  onChange: (v: FieldValue | null) => void;
}) {
  if (!field) return null;
  if (field.fieldType === "checkbox")
    return (
      <label className="field">
        Valor
        <select
          value={value === null ? "" : String(value)}
          onChange={(event) => onChange(event.currentTarget.value === "" ? null : event.currentTarget.value === "true")}
        >
          <option value="">Sem valor</option>
          <option value="true">Marcado</option>
          <option value="false">Desmarcado</option>
        </select>
      </label>
    );
  if (field.fieldType === "select")
    return (
      <label className="field">
        Valor
        <select
          value={value === null ? "" : String(value)}
          onChange={(event) => onChange(event.currentTarget.value || null)}
        >
          <option value="">Sem valor</option>
          {field.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    );
  return (
    <label className="field">
      Valor
      <input
        type={field.fieldType}
        value={value === null ? "" : String(value)}
        placeholder="Sem valor"
        step={field.fieldType === "number" ? "any" : undefined}
        maxLength={field.fieldType === "text" ? 20_000 : undefined}
        onChange={(event) => {
          const raw = event.currentTarget.value;
          onChange(raw === "" ? null : field.fieldType === "number" ? event.currentTarget.valueAsNumber : raw);
        }}
      />
    </label>
  );
}

type RuleStep = AutomationCondition | AutomationAction;

function StepFields({
  step,
  options,
  onChange,
}: {
  step: RuleStep;
  options: Choices;
  onChange: (step: RuleStep) => void;
}) {
  switch (step.type) {
    case "list":
    case "move":
      return (
        <ResourceSelect
          label={step.type === "move" ? "Lista de destino" : "Lista"}
          value={step.listId}
          options={options.lists}
          onChange={(listId) => onChange({ ...step, listId })}
        />
      );
    case "complete":
      return (
        <ToggleSelect
          label="Conclusão"
          value={step.completed}
          onChange={(completed) => onChange({ ...step, completed })}
          enabled="Concluído"
          disabled="Em aberto"
        />
      );
    case "label":
      return (
        <>
          <ResourceSelect
            label="Etiqueta"
            value={step.labelId}
            options={options.labels}
            onChange={(labelId) => onChange({ ...step, labelId })}
          />
          <ToggleSelect
            label="Presença da etiqueta"
            value={step.selected}
            onChange={(selected) => onChange({ ...step, selected })}
            enabled="Presente"
            disabled="Ausente"
          />
        </>
      );
    case "field":
      return (
        <>
          <ResourceSelect
            label="Campo"
            value={step.fieldId}
            options={options.fields}
            onChange={(fieldId) => onChange({ ...step, fieldId, value: null })}
          />
          <ValueInput
            field={options.fields.find(({ id }) => id === step.fieldId)}
            value={step.value}
            onChange={(value) => onChange({ ...step, value })}
          />
        </>
      );
    case "archive":
      return null;
  }
}

function initialStep(type: RuleStep["type"], choices: Choices): RuleStep {
  switch (type) {
    case "list":
    case "move":
      return { type, listId: choices.lists[0]!.id };
    case "complete":
      return { type, completed: true };
    case "label":
      return { type, labelId: choices.labels[0]!.id, selected: true };
    case "field":
      return { type, fieldId: choices.fields[0]!.id, value: null };
    case "archive":
      return { type };
  }
}

function Step({
  variant,
  number,
  step,
  options,
  onChange,
  onRemove,
}: {
  variant: "condition" | "action";
  number: number;
  step: RuleStep;
  options: Choices;
  onChange: (value: RuleStep) => void;
  onRemove?: (() => void) | undefined;
}) {
  const names = variant === "action" ? actionNames : conditionNames;
  function unavailable(type: string) {
    if (type === "list" || type === "move") return !options.lists.length;
    if (type === "label") return !options.labels.length;
    if (type === "field") return !options.fields.length;
    return false;
  }
  const label = variant === "action" ? "Ação" : "Condição";
  return (
    <div className="automation-fields">
      <label className="field">
        {label} {number}
        <select
          value={step.type}
          onChange={(event) => onChange(initialStep(event.currentTarget.value as RuleStep["type"], options))}
        >
          {Object.entries(names).map(([id, name]) => (
            <option key={id} value={id} disabled={unavailable(id)}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <StepFields step={step} options={options} onChange={onChange} />
      {onRemove && (
        <IconButton label={`Remover ${label.toLowerCase()} ${number}`} onClick={onRemove}>
          <X />
        </IconButton>
      )}
    </div>
  );
}

const draft = <T,>(value: T) => ({ id: crypto.randomUUID(), value });
const defaultActions: AutomationAction[] = [{ type: "complete", completed: true }];

export function RuleForm({
  rule,
  options,
  onSave,
  onCancel,
  busy,
  error,
}: {
  rule?: Automation | undefined;
  options: Choices;
  onSave: (input: NewAutomation) => void;
  onCancel: () => void;
  busy: boolean;
  error: unknown;
}) {
  const [trigger, setTrigger] = useState<AutomationTrigger>(rule?.definition.trigger ?? { type: "card_created" });
  const [conditions, setConditions] = useState(() => (rule?.definition.conditions ?? []).map(draft));
  const [actions, setActions] = useState(() =>
    (rule?.definition.actions ?? defaultActions).map((action) => draft(action)),
  );
  return (
    <form
      className="stack automation-form"
      onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        onSave({
          title: String(values.get("title")),
          enabled: values.has("enabled"),
          definition: {
            trigger,
            actions: actions.map(({ value }) => value),
            conditions: conditions.map(({ value }) => value),
          },
        });
      }}
    >
      <div className="section-heading">
        <h3>{rule ? "Editar regra" : "Nova regra"}</h3>
        <IconButton label="Cancelar edição" onClick={onCancel}>
          <X />
        </IconButton>
      </div>
      <label className="field">
        Nome da regra
        <input name="title" defaultValue={rule?.title} required maxLength={200} autoFocus />
      </label>
      <fieldset className="automation-step">
        <legend>Quando</legend>
        <TriggerFields trigger={trigger} options={options} onChange={setTrigger} />
      </fieldset>
      <fieldset className="automation-step">
        <legend>Se todas as condições forem atendidas</legend>
        {conditions.map(({ id, value }, index) => (
          <Step
            key={id}
            variant="condition"
            number={index + 1}
            step={value}
            options={options}
            onChange={(step) =>
              setConditions((rows) =>
                rows.map((row) => (row.id === id ? { id, value: step as AutomationCondition } : row)),
              )
            }
            onRemove={() => setConditions((rows) => rows.filter((row) => row.id !== id))}
          />
        ))}
        {conditions.length < 8 && (
          <button
            className="action quiet"
            type="button"
            onClick={() => setConditions((rows) => [...rows, draft({ type: "complete", completed: false })])}
          >
            <Plus /> Adicionar condição
          </button>
        )}
      </fieldset>
      <fieldset className="automation-step">
        <legend>Então</legend>
        {actions.map(({ id, value }, index) => (
          <Step
            key={id}
            variant="action"
            number={index + 1}
            step={value}
            options={options}
            onChange={(step) =>
              setActions((rows) => rows.map((row) => (row.id === id ? { id, value: step as AutomationAction } : row)))
            }
            onRemove={actions.length > 1 ? () => setActions((rows) => rows.filter((row) => row.id !== id)) : undefined}
          />
        ))}
        {actions.length < 5 && (
          <button
            className="action quiet"
            type="button"
            onClick={() => setActions((rows) => [...rows, draft({ type: "complete", completed: true })])}
          >
            <Plus /> Adicionar ação
          </button>
        )}
      </fieldset>
      <div className="section-heading">
        <label className="row">
          <input name="enabled" type="checkbox" defaultChecked={rule?.enabled ?? true} /> Regra ativa
        </label>
        <button className="action primary" type="submit" disabled={busy}>
          Salvar regra
        </button>
      </div>
      <RequestError error={error} />
    </form>
  );
}
