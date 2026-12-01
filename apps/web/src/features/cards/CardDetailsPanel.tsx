import type { CardAddress, CardCommand, KanbanCard } from "@agent-trace/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";
import { api } from "../../lib/api";
import { RequestError } from "../workspaces/Feedback";
import { AttachmentsSection, CardDates } from "./AssetsSections";
import { CatalogSection } from "./CatalogSection";
import { ChecklistsSection } from "./ChecklistsSection";
import { DescriptionEditor } from "./DescriptionEditor";
import { CommentsSection, DependencySection } from "./RelationsSections";

function DetailsSection({ title, children }: { title: string; children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      className="card-subpanel card-detail-section"
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary>{title}</summary>
      {opened && <div className="card-section-body">{children}</div>}
    </details>
  );
}

export function CardDetailsPanel({
  address,
  cards,
  actorId,
}: {
  address: CardAddress;
  cards: KanbanCard[];
  actorId: string;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const client = useQueryClient();
  const workspaceKey = ["kanban", address.workspaceId];
  const cardKey = [...workspaceKey, "detail", address.cardId];
  const catalogKey = [...workspaceKey, "catalog", address.boardId];
  const detail = useQuery({
    queryKey: cardKey,
    queryFn: ({ signal }) => api.cardDetails(address, signal),
  });
  const catalog = useQuery({
    queryKey: catalogKey,
    queryFn: ({ signal }) => api.boardCatalog(address, signal),
  });
  const refresh = () => client.invalidateQueries({ queryKey: workspaceKey }, { cancelRefetch: false });
  const command = useMutation({
    mutationFn: ({ operation, revision }: { operation: CardCommand; revision: number }) =>
      api.changeCard(address, revision, operation, crypto.randomUUID()),
    onSuccess: refresh,
  });
  const upload = useMutation({
    mutationFn: ({ file, revision }: { file: File; revision: number }) =>
      api.uploadAttachment(address, revision, file, crypto.randomUUID()),
    onSuccess: refresh,
  });

  if (!detail.data)
    return detail.error ? (
      <RequestError error={detail.error} onRetry={detail.refetch} />
    ) : (
      <p className="muted" role="status">
        Carregando dados do cartão…
      </p>
    );

  const data = detail.data;
  const readOnly = data.card.archivedAt !== null;
  const disabled = command.isPending || upload.isPending;

  async function change(operation: CardCommand, revision = data.card.revision) {
    try {
      await command.mutateAsync({ operation, revision });
      return true;
    } catch {
      return false;
    }
  }
  async function addFile(file: File) {
    try {
      await upload.mutateAsync({ file, revision: data.card.revision });
      return true;
    } catch {
      return false;
    }
  }

  return (
    <div className="stack card-detail-panel">
      {(detail.error || command.error || upload.error || catalog.error) && (
        <div className="card-feedback">
          <RequestError
            error={detail.error ?? command.error ?? upload.error ?? catalog.error}
            onRetry={async () => {
              await refresh();
              command.reset();
              upload.reset();
            }}
          />
        </div>
      )}
      <DescriptionEditor details={data} change={change} disabled={disabled} readOnly={readOnly} />
      <label className="card-check card-archive-switch">
        <input
          type="checkbox"
          checked={showArchived}
          onChange={(event) => setShowArchived(event.currentTarget.checked)}
        />
        Mostrar itens arquivados
      </label>
      <DetailsSection title="Datas">
        <CardDates data={data} change={change} disabled={disabled} readOnly={readOnly} />
      </DetailsSection>
      <DetailsSection title="Checklists">
        <ChecklistsSection
          data={data}
          change={change}
          archived={showArchived}
          disabled={disabled}
          readOnly={readOnly}
        />
      </DetailsSection>
      <DetailsSection title="Etiquetas">
        {catalog.data ? (
          <CatalogSection
            address={address}
            kind="label"
            data={data}
            entries={catalog.data}
            archived={showArchived}
            disabled={disabled}
            readOnly={readOnly}
            change={change}
            onChanged={refresh}
          />
        ) : (
          <p className="muted">Carregando etiquetas…</p>
        )}
      </DetailsSection>
      <DetailsSection title="Campos personalizados">
        {catalog.data ? (
          <CatalogSection
            address={address}
            kind="field"
            data={data}
            entries={catalog.data}
            archived={showArchived}
            disabled={disabled}
            readOnly={readOnly}
            change={change}
            onChanged={refresh}
          />
        ) : (
          <p className="muted">Carregando campos…</p>
        )}
      </DetailsSection>
      <DetailsSection title="Comentários">
        <CommentsSection
          data={data}
          change={change}
          actorId={actorId}
          archived={showArchived}
          disabled={disabled}
          readOnly={readOnly}
        />
      </DetailsSection>
      <DetailsSection title="Dependências">
        <DependencySection
          data={data}
          cards={cards}
          change={change}
          archived={showArchived}
          disabled={disabled}
          readOnly={readOnly}
        />
      </DetailsSection>
      <DetailsSection title="Anexos e capa">
        <AttachmentsSection
          address={address}
          data={data}
          change={change}
          upload={addFile}
          archived={showArchived}
          disabled={disabled}
          readOnly={readOnly}
        />
      </DetailsSection>
    </div>
  );
}
