import { getHealth } from "@agent-trace/client";
import { useQuery } from "@tanstack/react-query";

export function App() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => getHealth("", signal),
    retry: false,
  });

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl items-center px-6 py-12">
      <section className="w-full rounded-panel border border-line bg-surface p-8 shadow-panel sm:p-10">
        <h1 className="text-3xl font-semibold tracking-tight">Agent Trace</h1>
        <div className="mt-8 border-t border-line pt-5">
          <h2 className="text-sm font-medium text-muted">Serviço local</h2>
          <p className="mt-1" role="status">
            {health.isFetching
              ? "Verificando conexão…"
              : health.isError
                ? "Não foi possível conectar ao serviço."
                : "Serviço disponível."}
          </p>
          {health.isError && !health.isFetching && (
            <button
              className="retry mt-4 rounded-control border border-line px-3 py-2"
              onClick={() => void health.refetch()}
            >
              Tentar novamente
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
