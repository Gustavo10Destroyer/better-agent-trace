import { AgentTraceClient, ApiRequestError } from "@agent-trace/client";
import { useInfiniteQuery } from "@tanstack/react-query";

export const api = new AgentTraceClient();

const messages: Readonly<Record<string, string>> = {
  UNAUTHORIZED: "Confira a credencial local e tente novamente.",
  WORKSPACE_NOT_BOUND: "Nenhum workspace está associado a esse diretório.",
  WORKSPACE_NOT_FOUND: "Este workspace não está disponível.",
  WORKSPACE_ARCHIVED: "Restaure o workspace antes de fazer alterações.",
  REVISION_CONFLICT: "Este item mudou desde a última leitura. Recarregue para editar a versão atual.",
  ORDER_CONFLICT: "A ordem mudou. Atualize o quadro e tente novamente.",
  KANBAN_ITEM_NOT_FOUND: "Este item já mudou de lugar ou está indisponível.",
  KANBAN_ITEM_ARCHIVED: "Restaure o item antes de editá-lo.",
  INVALID_DIRECTORY: "Informe um caminho absoluto de diretório nesta máquina.",
  DIRECTORY_ALREADY_BOUND: "Este diretório já tem um vínculo ativo com um workspace.",
  SESSION_OWNER_REQUIRED: "Somente quem iniciou a sessão pode encerrá-la.",
  INVALID_REQUEST: "Confira os campos e tente novamente.",
};

export function errorMessage(error: unknown) {
  const code = error instanceof ApiRequestError ? error.response?.error.code : undefined;
  return (code && messages[code]) || "Não foi possível concluir a operação. Tente novamente.";
}

export function useCursorPage<T>(
  key: readonly unknown[],
  fetchPage: (cursor: string | undefined, signal: AbortSignal) => Promise<{ items: T[]; nextCursor: string | null }>,
) {
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchPage(pageParam ?? undefined, signal),
    getNextPageParam: (last) => last.nextCursor,
  });
}
