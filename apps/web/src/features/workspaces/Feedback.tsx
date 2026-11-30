import { errorMessage } from "../../lib/api";

export function RequestError({ error, onRetry }: { error: unknown; onRetry?: () => unknown }) {
  if (!error) return null;

  return (
    <div className="message-error">
      <p role="alert">{errorMessage(error)}</p>
      {onRetry && (
        <button type="button" className="action secondary" onClick={() => void onRetry()}>
          Recarregar
        </button>
      )}
    </div>
  );
}

export function LoadMore({
  available,
  loading,
  onClick,
}: {
  available: boolean;
  loading: boolean;
  onClick: () => unknown;
}) {
  if (!available) return null;
  return (
    <button className="action secondary" type="button" disabled={loading} onClick={() => void onClick()}>
      {loading ? "Carregando…" : "Carregar mais"}
    </button>
  );
}
