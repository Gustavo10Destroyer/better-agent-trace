import { Activity } from "lucide-react";
import { ApiRequestError } from "@agent-trace/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RequestError } from "../features/workspaces/Feedback";
import { WorkspaceShell } from "../features/workspaces/WorkspaceShell";
import { api } from "../lib/api";
import { ThemeControl } from "../ui/ThemeControl";

export function App() {
  const queryClient = useQueryClient();
  const health = useQuery({ queryKey: ["health"], queryFn: ({ signal }) => api.health(signal), retry: false });
  const actor = useQuery({
    queryKey: ["actor"],
    queryFn: async ({ signal }) => {
      try {
        return await api.me(signal);
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 401) return null;
        throw error;
      }
    },
    retry: false,
  });

  const signIn = useMutation({
    mutationFn: (token: string) => api.signIn(token),
    gcTime: 0,
    onSuccess: (host) => {
      queryClient.setQueryData(["actor"], host);
      signIn.reset();
    },
  });
  const signOut = useMutation({
    mutationFn: () => api.signOut(),
    onSuccess: () => {
      queryClient.setQueryData(["actor"], null);
      queryClient.removeQueries({ queryKey: ["workspaces"] });
      queryClient.removeQueries({ queryKey: ["workspace"] });
      queryClient.removeQueries({ queryKey: ["kanban"] });
      queryClient.removeQueries({ queryKey: ["knowledge"] });
      queryClient.removeQueries({ queryKey: ["templates"] });
      queryClient.removeQueries({ queryKey: ["search"] });
      queryClient.removeQueries({ queryKey: ["automations"] });
      queryClient.removeQueries({ queryKey: ["actors"] });
      queryClient.removeQueries({ queryKey: ["description-draft"] });
    },
  });

  if (actor.data) {
    return (
      <WorkspaceShell
        actor={actor.data}
        signingOut={signOut.isPending}
        signOutError={signOut.error}
        onSignOut={() => signOut.mutate()}
      />
    );
  }

  return (
    <main className="connect-layout">
      <section className="panel connect-panel">
        <div className="brand-mark" aria-hidden="true">
          <Activity />
        </div>
        <h1>Agent Trace</h1>
        <p className="service-status" role="status">
          <span className={health.data && !health.isError ? "service-dot online" : "service-dot"} aria-hidden="true" />
          {health.isFetching
            ? "Verificando conexão…"
            : health.isError
              ? "Não foi possível conectar ao serviço."
              : "Serviço disponível."}
        </p>
        {health.isError && (
          <button
            type="button"
            className="action secondary"
            onClick={() => void Promise.all([health.refetch(), actor.refetch()])}
          >
            Tentar novamente
          </button>
        )}
        {health.data &&
          !health.isError &&
          (actor.isPending ? (
            <p>Verificando credencial local…</p>
          ) : (
            <>
              <p className="muted">
                Execute <code>pnpm host:token</code> no terminal e cole a credencial para abrir seus workspaces.
              </p>
              <form
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  signIn.mutate(String(new FormData(event.currentTarget).get("token")).trim());
                }}
              >
                <label className="field">
                  Credencial local
                  <input name="token" type="password" autoComplete="current-password" required spellCheck={false} />
                </label>
                <button className="action primary" disabled={signIn.isPending}>
                  Conectar
                </button>
                <RequestError error={signIn.error} />
              </form>
              <RequestError error={actor.error} />
            </>
          ))}
        <div className="connect-theme">
          <ThemeControl />
        </div>
      </section>
    </main>
  );
}
