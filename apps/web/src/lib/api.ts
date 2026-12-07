import { AgentTraceClient, ApiRequestError } from "@agent-trace/client";
import { useInfiniteQuery } from "@tanstack/react-query";

export const api = new AgentTraceClient();

const messages: Readonly<Record<string, string>> = {
  UNAUTHORIZED: "Confira a credencial local e tente novamente.",
  HOST_NOT_ALLOWED: "Use o endereço local configurado para abrir esta instância.",
  ORIGIN_NOT_ALLOWED:
    "Esta página não pode alterar esta instância. Abra a interface servida pela mesma instância do Agent Trace.",
  ORIGIN_REQUIRED: "Abra a interface local do Agent Trace para fazer alterações.",
  WORKSPACE_NOT_BOUND: "Nenhum workspace está associado a esse diretório.",
  WORKSPACE_NOT_FOUND: "Este workspace não está disponível.",
  WORKSPACE_ARCHIVED: "Restaure o workspace antes de fazer alterações.",
  REVISION_CONFLICT: "Este item mudou desde a última leitura. Recarregue para editar a versão atual.",
  ORDER_CONFLICT: "A ordem mudou. Atualize o quadro e tente novamente.",
  KANBAN_ITEM_NOT_FOUND: "Este item já mudou de lugar ou está indisponível.",
  KANBAN_ITEM_ARCHIVED: "Restaure o item antes de editá-lo.",
  DESCRIPTION_UNSUPPORTED: "A descrição contém conteúdo que não pode ser salvo sem perda.",
  FIELD_VALUES_IN_USE: "A alteração invalidaria valores já preenchidos em cartões.",
  INVALID_FIELD_VALUE: "Informe um valor compatível com o tipo do campo.",
  INVALID_FIELD_OPTIONS: "Informe opções distintas para o campo de seleção.",
  INVALID_CARD_DATES: "A data de início deve ser anterior ou igual ao vencimento.",
  DEPENDENCY_CYCLE: "Essa relação criaria um ciclo entre cartões.",
  DEPENDENCY_EXISTS: "Essa relação já existe.",
  ATTACHMENT_TOO_LARGE: "O anexo ultrapassa o tamanho configurado no servidor.",
  CARD_RESOURCE_ARCHIVED: "Restaure esse item antes de editá-lo.",
  INVALID_DIRECTORY: "Informe um caminho absoluto de diretório nesta máquina.",
  DIRECTORY_ALREADY_BOUND: "Este diretório já tem um vínculo ativo com um workspace.",
  REFERENCE_NOT_FOUND: "A referência não está disponível neste workspace.",
  TRACE_NOT_FOUND: "Este registro não está disponível.",
  TRACE_ARCHIVED: "Restaure o registro para editá-lo.",
  TRACE_AUTHOR_REQUIRED: "Somente o autor ou o host pode alterar este registro.",
  CHECKPOINT_NOT_FOUND: "Este checkpoint não está disponível.",
  ARTIFACT_NOT_FOUND: "Este artefato não está disponível.",
  ARTIFACT_EXISTS: "Já existe um artefato com esse identificador e versão.",
  AUTOMATION_NOT_FOUND: "Essa regra não está disponível neste quadro.",
  AUTOMATION_ARCHIVED: "Restaure a regra antes de editar.",
  AUTOMATION_LIST_NOT_FOUND: "Uma lista usada na regra não está mais disponível.",
  AUTOMATION_ARCHIVE_LAST: "Coloque o arquivamento no fim das ações.",
  TEMPLATE_NOT_FOUND: "Este template não está disponível.",
  TEMPLATE_ARCHIVED: "Restaure o template antes de usá-lo.",
  TEMPLATE_DESTINATION: "Escolha um destino compatível com o template.",
  TEMPLATE_REFERENCE_MISSING: "Uma referência interna do template está indisponível.",
  BULK_DUPLICATE_CARD: "Selecione cada cartão uma vez.",
  SESSION_ENDED: "A sessão já foi encerrada.",
  SESSION_OWNER_REQUIRED: "Somente quem iniciou a sessão pode encerrá-la.",
  MESSAGE_AGENT_OFFLINE: "O agente destinatário está offline. Tente novamente quando estiver conectado.",
  INVALID_REQUEST: "Confira os campos e tente novamente.",
};

export function errorMessage(error: unknown) {
  const code = error instanceof ApiRequestError ? error.response?.error.code : undefined;
  return messageForCode(code);
}

export function messageForCode(code?: string) {
  return (code && messages[code]) || "Não foi possível concluir a operação. Tente novamente.";
}

export function useCursorPage<T>(
  key: readonly unknown[],
  fetchPage: (cursor: string | undefined, signal: AbortSignal) => Promise<{ items: T[]; nextCursor: string | null }>,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => fetchPage(pageParam ?? undefined, signal),
    getNextPageParam: (last) => last.nextCursor,
    enabled,
  });
}
