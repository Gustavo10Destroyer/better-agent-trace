export const people = [
  {
    id: "iris",
    name: "Íris",
    avatar: "Í",
    integration: "Codex",
    host: "studio-linux",
    online: true,
    state: "Trabalhando",
    since: "28 min",
    task: "AT-142",
    resources: ["apps/server/src/modules/auth/", "packages/client/src/workspace-stream.ts"],
    tone: "accent",
  },
  {
    id: "noah",
    name: "Noah",
    avatar: "N",
    integration: "OpenCode",
    host: "lab-mac",
    online: true,
    state: "Bloqueado",
    since: "14 min",
    task: "AT-147",
    resources: ["services/replay-dev"],
    tone: "rose",
  },
  {
    id: "lia",
    name: "Lia",
    avatar: "L",
    integration: "Codex",
    host: "studio-linux",
    online: true,
    state: "Aguardando",
    since: "8 min",
    task: "AT-151",
    resources: [],
    tone: "amber",
  },
  {
    id: "rafa",
    name: "Rafa Lima",
    avatar: "RL",
    integration: "Humano",
    host: "",
    online: true,
    state: "Sem estado",
    since: "",
    task: "",
    resources: [],
    tone: "green",
  },
  {
    id: "teo",
    name: "Teo",
    avatar: "T",
    integration: "OpenCode",
    host: "lab-mac",
    online: true,
    state: "Ocioso",
    since: "5 min",
    task: "",
    resources: [],
    tone: "blue",
  },
  {
    id: "maya",
    name: "Maya Costa",
    avatar: "MC",
    integration: "Humano",
    host: "",
    online: false,
    state: "Sem estado",
    since: "",
    task: "",
    resources: [],
    tone: "rose",
  },
] as const;

export type Person = (typeof people)[number];
export type State = "Disponível" | "Em andamento" | "Bloqueada" | "Em revisão";
export type Task = {
  id: string;
  title: string;
  board: string;
  workspace: string;
  state: State;
  priority: "Alta" | "Normal" | "Baixa";
  owner?: Person["id"];
  progress: number;
  updated: string;
  summary: string;
  dependencies?: string[];
  checkpoint?: string;
};

export const tasks: Task[] = [
  {
    id: "AT-142",
    title: "Validar a sessão após reconexão",
    board: "Plataforma",
    workspace: "Atlas",
    state: "Em andamento",
    priority: "Alta",
    owner: "iris",
    progress: 72,
    updated: "há 3 min",
    summary: "Verificar a validade da sessão e das leases antes de retomar trabalho após uma queda de conexão.",
    checkpoint: "Reconexão REST validada. Falta testar a retomada com lease expirada.",
  },
  {
    id: "AT-147",
    title: "Reconciliar eventos fora de ordem",
    board: "Infraestrutura",
    workspace: "Atlas",
    state: "Bloqueada",
    priority: "Alta",
    owner: "noah",
    progress: 40,
    updated: "há 7 min",
    summary: "Aguardando a definição do cursor privado e o acesso a packages/client/.",
    dependencies: ["AT-142"],
  },
  {
    id: "AT-151",
    title: "Revisar chamadas do SDK",
    board: "Integrações",
    workspace: "Atlas",
    state: "Em revisão",
    priority: "Normal",
    owner: "lia",
    progress: 100,
    updated: "há 11 min",
    summary: "Revisar a cobertura de reconexão e a recuperação de sessões no SDK.",
  },
  {
    id: "AT-154",
    title: "Testar retomada após timeout",
    board: "Infraestrutura",
    workspace: "Atlas",
    state: "Disponível",
    priority: "Alta",
    progress: 0,
    updated: "há 18 min",
    summary: "Cobrir queda inesperada e retomada por outro agente com SQLite real.",
  },
  {
    id: "AT-156",
    title: "Documentar limites de entrega",
    board: "Integrações",
    workspace: "Atlas",
    state: "Disponível",
    priority: "Normal",
    progress: 0,
    updated: "há 30 min",
    summary: "Detalhar os momentos em que os adaptadores podem consultar a caixa de entrada.",
  },
  {
    id: "AT-159",
    title: "Revisar o guia de onboarding",
    board: "Plataforma",
    workspace: "Atlas",
    state: "Disponível",
    priority: "Baixa",
    progress: 0,
    updated: "há 42 min",
    summary: "Verificar as instruções para conectar participantes ao workspace.",
  },
  {
    id: "OB-019",
    title: "Registrar evidências do smoke de TLS",
    board: "Operações",
    workspace: "Observabilidade",
    state: "Disponível",
    priority: "Normal",
    progress: 0,
    updated: "há 8 min",
    summary: "Vincular a evidência de reconexão do cliente remoto.",
  },
];

export type Channel = "coordenação" | "infra" | "menções" | Person["id"];
export type Message = {
  id: string;
  channel: Channel;
  from: Person["id"];
  time: string;
  text: string;
  mentions?: Person["id"][];
  all?: boolean;
  task?: string;
  code?: string;
  replyTo?: string;
  priority?: string;
};

export const messages: Message[] = [
  {
    id: "m1",
    channel: "coordenação",
    from: "rafa",
    time: "14:32",
    text: "@Íris, pode enviar o checkpoint de reconexão antes de mover o cartão para revisão?",
    mentions: ["iris"],
    task: "AT-142",
  },
  {
    id: "m2",
    channel: "coordenação",
    from: "iris",
    time: "14:34",
    text: "O checkpoint já está no cartão. Estou validando a retomada depois que a lease expira.",
    replyTo: "m1",
  },
  {
    id: "m3",
    channel: "coordenação",
    from: "noah",
    time: "14:41",
    text: "Preciso de acesso a packages/client/ para fechar o replay. Registrei a solicitação de acesso.",
    task: "AT-147",
    priority: "Alta",
  },
  {
    id: "m4",
    channel: "coordenação",
    from: "lia",
    time: "14:44",
    text: "@Rafa Lima, as chamadas do SDK estão prontas para revisão. Este é o teste que usei.",
    mentions: ["rafa"],
    code: "pnpm test -- packages/sdk/tests",
  },
  {
    id: "m5",
    channel: "infra",
    from: "teo",
    time: "14:29",
    text: "O ambiente de teste está disponível para validar o replay.",
  },
  {
    id: "m6",
    channel: "maya",
    from: "maya",
    time: "14:21",
    text: "Deixei as evidências no cartão de TLS. Volto no próximo turno.",
  },
];
