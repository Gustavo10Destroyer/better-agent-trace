import { useEffect, useRef } from "react";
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
  automatic = false,
  label = "Carregar mais",
}: {
  available: boolean;
  loading: boolean;
  onClick: () => unknown;
  automatic?: boolean;
  label?: string;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!automatic || loading || !available || !button.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      void onClick();
    });
    observer.observe(button.current);
    return () => observer.disconnect();
  }, [automatic, loading, available, onClick]);

  if (!available) return null;
  return (
    <button ref={button} className="action secondary" type="button" disabled={loading} onClick={() => void onClick()}>
      {loading ? "Carregando…" : label}
    </button>
  );
}
