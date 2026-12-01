import { createArtifactSchema } from "@agent-trace/contracts";
import type { CreateArtifact } from "@agent-trace/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Boxes, Plus, X } from "lucide-react";
import { useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { IconButton } from "../../ui/primitives";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import { KnowledgeFrame, RecordRow, knowledgeDate } from "./KnowledgeControls";

export function Artifacts({
  workspaceId,
  readOnly,
  selected,
  onSelect,
  onBack,
}: {
  workspaceId: string;
  readOnly: boolean;
  selected?: string | undefined;
  onSelect: (id: string | undefined) => void;
  onBack: () => void;
}) {
  const client = useQueryClient();
  const key = ["knowledge", workspaceId, "artifacts"];
  const [creating, setCreating] = useState(false);
  const [invalid, setInvalid] = useState("");
  const page = useCursorPage([...key, "list"], (cursor, signal) => api.artifacts(workspaceId, { cursor }, signal));
  const items = page.data?.pages.flatMap(({ items }) => items) ?? [];
  const create = useMutation({
    mutationFn: (input: CreateArtifact) => api.createArtifact(workspaceId, input, crypto.randomUUID()),
    onSuccess: (artifact) => {
      client.setQueryData([...key, artifact.id], artifact);
      setCreating(false);
      onSelect(artifact.id);
      void client.invalidateQueries({ queryKey: ["knowledge", workspaceId] });
    },
  });
  return (
    <KnowledgeFrame
      title="Artefatos"
      description="Referências externas registradas no workspace."
      actions={
        <>
          <button className="action quiet" type="button" onClick={onBack}>
            <ArrowLeft /> Checkpoints
          </button>
          {!readOnly && (
            <button
              className="action primary"
              type="button"
              onClick={() => {
                create.reset();
                setInvalid("");
                setCreating(true);
              }}
            >
              <Plus /> Novo artefato
            </button>
          )}
        </>
      }
      list={
        <>
          <RequestError error={page.error} onRetry={page.refetch} />
          {page.isPending && (
            <p className="knowledge-empty muted" role="status">
              Carregando artefatos…
            </p>
          )}
          {page.isSuccess && !items.length && (
            <p className="knowledge-empty muted">Nenhum artefato vinculado ao workspace.</p>
          )}
          <ul className="record-list">
            {items.map((item) => (
              <RecordRow
                key={item.id}
                title={item.title}
                meta={`${item.namespace} · ${item.type} · v${item.metadataVersion}`}
                selected={!creating && selected === item.id}
                onClick={() => {
                  setCreating(false);
                  onSelect(item.id);
                }}
              />
            ))}
          </ul>
          <LoadMore available={page.hasNextPage} loading={page.isFetchingNextPage} onClick={page.fetchNextPage} />
        </>
      }
      detail={
        creating ? (
          <form
            className="stack knowledge-entry"
            onSubmit={(event) => {
              event.preventDefault();
              setInvalid("");
              const form = new FormData(event.currentTarget);
              let metadata: unknown;
              try {
                metadata = JSON.parse(String(form.get("metadata")));
              } catch {
                setInvalid("Informe metadados JSON válidos.");
                return;
              }
              const input = createArtifactSchema.safeParse({
                title: form.get("title"),
                namespace: form.get("namespace"),
                type: form.get("type"),
                externalId: form.get("externalId"),
                metadataVersion: Number(form.get("version")),
                metadata,
              });
              if (!input.success) {
                setInvalid("Confira os identificadores, a versão e os metadados do artefato.");
                return;
              }
              create.mutate(input.data);
            }}
          >
            <div className="section-heading">
              <h3>Novo artefato</h3>
              <IconButton label="Cancelar artefato" onClick={() => setCreating(false)}>
                <X />
              </IconButton>
            </div>
            <label className="field">
              Título
              <input name="title" maxLength={200} required autoFocus />
            </label>
            <div className="inline-form">
              <label className="field">
                Namespace
                <input name="namespace" required maxLength={80} spellCheck={false} />
              </label>
              <label className="field">
                Tipo
                <input name="type" required maxLength={80} spellCheck={false} />
              </label>
            </div>
            <label className="field">
              Identificador externo
              <input name="externalId" required maxLength={500} spellCheck={false} />
            </label>
            <label className="field">
              Versão dos metadados
              <input name="version" type="number" min={1} step={1} defaultValue={1} required />
            </label>
            <label className="field">
              Metadados JSON
              <textarea name="metadata" defaultValue="{}" rows={5} maxLength={32_000} spellCheck={false} />
            </label>
            {invalid && (
              <p role="alert" className="message-error">
                {invalid}
              </p>
            )}
            <RequestError error={create.error} />
            <button type="submit" className="action primary" disabled={create.isPending}>
              Salvar artefato
            </button>
          </form>
        ) : selected ? (
          <ArtifactDetail workspaceId={workspaceId} id={selected} onClose={() => onSelect(undefined)} />
        ) : undefined
      }
    />
  );
}

function ArtifactDetail({ workspaceId, id, onClose }: { workspaceId: string; id: string; onClose: () => void }) {
  const entry = useQuery({
    queryKey: ["knowledge", workspaceId, "artifacts", id],
    queryFn: ({ signal }) => api.artifact(workspaceId, id, signal),
  });
  const artifact = entry.data;
  return (
    <article className="stack knowledge-entry">
      <div className="section-heading">
        <span className="row knowledge-marker">
          <Boxes /> Artefato
        </span>
        <IconButton label="Fechar artefato" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      <RequestError error={entry.error} onRetry={entry.refetch} />
      {entry.isPending && (
        <p className="muted" role="status">
          Carregando artefato…
        </p>
      )}
      {artifact && (
        <>
          <h3>{artifact.title}</h3>
          <p className="muted">
            {artifact.namespace} · {artifact.type} · {knowledgeDate.format(new Date(artifact.createdAt))}
          </p>
          <dl className="artifact-details">
            <div>
              <dt>Identificador externo</dt>
              <dd>
                <code>{artifact.externalId}</code>
              </dd>
            </div>
            <div>
              <dt>Versão dos metadados</dt>
              <dd>{artifact.metadataVersion}</dd>
            </div>
          </dl>
          <pre className="artifact-json">
            <code>{JSON.stringify(artifact.metadata, null, 2)}</code>
          </pre>
        </>
      )}
    </article>
  );
}
