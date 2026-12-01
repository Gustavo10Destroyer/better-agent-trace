import type { ReferenceView } from "@agent-trace/contracts";
import type { ChangeCard } from "../cards/DescriptionEditor";
import { ReferencePicker, References } from "./KnowledgeControls";

export function CardArtifacts({
  workspaceId,
  items,
  readOnly,
  disabled,
  change,
  beforeOpen,
}: {
  workspaceId: string;
  items: ReferenceView[];
  readOnly: boolean;
  disabled: boolean;
  change: ChangeCard;
  beforeOpen: () => void;
}) {
  if (readOnly && !items.length) return null;
  return (
    <section className="document-section" aria-labelledby="card-artifacts-title">
      <div className="section-heading">
        <h3 id="card-artifacts-title">Artefatos vinculados</h3>
        {!readOnly && (
          <ReferencePicker
            workspaceId={workspaceId}
            kinds={["artifact"]}
            disabled={disabled}
            excluded={items}
            onSelect={(item) => void change({ type: "artifact.set", artifactId: item.id, selected: true })}
          />
        )}
      </div>
      <References
        items={items}
        beforeOpen={beforeOpen}
        {...(!readOnly && !disabled
          ? {
              onRemove: (item: ReferenceView) =>
                void change({ type: "artifact.set", artifactId: item.id, selected: false }),
            }
          : {})}
      />
    </section>
  );
}
