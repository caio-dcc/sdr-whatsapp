/* Tipos compartilhados entre o servidor (Node/Baileys/LangChain) e a interface (Next.js). */

/* ------------------------------ instâncias (números de WhatsApp) ------------------------------ */

export type InstanceStatus = 'disconnected' | 'connecting' | 'qr' | 'open' | 'logged_out'

/** 3 entradas de documentos de texto por instância: o agente SDR aprende com eles */
export const DOC_SLOTS = [
  { slot: 1, title: 'Roteiros e exemplos de abordagem', hint: 'Conversas de exemplo, aberturas, tom de voz e como conduzir o cliente até a reunião.' },
  { slot: 2, title: 'Objeções e respostas', hint: 'Dúvidas e recusas comuns do cliente e a melhor forma de responder.' },
  { slot: 3, title: 'Serviços, regras e fechamento', hint: 'O que a empresa oferece, regras, valores públicos e quando encaminhar para um vendedor fechar contrato.' },
] as const
export type DocSlot = 1 | 2 | 3

export interface AgentDocMeta {
  id: string
  instanceId: string
  slot: DocSlot
  name: string
  chars: number
  uploadedBy: string
  createdAt: number
}

export interface AgentConfig {
  /** o agente atende este número? (desligado = só recebe e deixa para humanos) */
  enabled: boolean
  /** nome com que o SDR se apresenta */
  name: string
  company: string
  /** instruções extras livres */
  extra: string
}

export interface Instance {
  id: string
  label: string
  phone: string | null
  status: InstanceStatus
  enabled: boolean
  priority: number
  sentToday: number
  lastError: string | null
  lastOpenAt: number | null
  createdAt: number
  agent: AgentConfig
  docCounts: [number, number, number]
  activeConversations: number
  /** só em memória (servidor): QR em data-URL e código de pareamento */
  qr?: string | null
  pairingCode?: string | null
}

/* ------------------------------ leads e conversas ------------------------------ */

export type LeadStatus = 'new' | 'queued' | 'contacted' | 'replied' | 'won' | 'lost' | 'opted_out' | 'invalid'

export interface Lead {
  id: string
  phone: string
  name: string | null
  cpf: string | null
  data: Record<string, unknown>
  status: LeadStatus
  source: string
  bitrixId: string | null
  createdAt: number
  updatedAt: number
}

export type ConvMode = 'agent' | 'human' | 'closed'
/** confirming: esperando o "Sim/Não" da identidade · engaged: conversa em andamento · closing: confirmando fechamento de contrato */
export type ConvStage = 'confirming' | 'engaged' | 'closing'
export type Outcome = 'success' | 'failed'
export type OutcomeKind = 'meeting' | 'contract' | 'no_response' | 'declined' | 'wrong_contact' | 'opt_out' | 'banned' | 'other'

export const OUTCOME_KIND_LABEL: Record<OutcomeKind, string> = {
  meeting: 'Reunião marcada',
  contract: 'Quer fechar contrato',
  no_response: 'Sem resposta',
  declined: 'Recusou',
  wrong_contact: 'Contato errado',
  opt_out: 'Pediu para parar',
  banned: 'Número indisponível',
  other: 'Outro',
}

export interface Conversation {
  id: string
  leadId: string
  leadName: string | null
  leadPhone: string
  instanceId: string | null
  instanceLabel: string | null
  /** número (da instância) que está prospectando */
  fromPhone: string | null
  mode: ConvMode
  stage: ConvStage
  outcome: Outcome | null
  outcomeKind: OutcomeKind | null
  outcomeNote: string
  needsHuman: boolean
  /** quem assumiu (nome do colaborador) */
  assignedTo: string | null
  unread: number
  /** mensagens nossas seguidas sem resposta do cliente (2 = encerra) */
  unanswered: number
  /** 0–10: quão bem está indo (ver shared/score.ts) */
  score: number
  lastMessageAt: number
  lastMessagePreview: string
  createdAt: number
  closedAt: number | null
  /** ID do card (lead/negócio) no Bitrix, quando o lead tem um */
  bitrixId: string | null
  /** trazida do histórico do WhatsApp: só consulta e atendimento humano (o agente não responde) */
  imported: boolean
}

export type MessageAuthor = 'lead' | 'agent' | 'human' | 'system'
export interface Message {
  id: string
  conversationId: string
  direction: 'in' | 'out'
  author: MessageAuthor
  kind: 'text' | 'audio' | 'image' | 'other'
  text: string
  status: string
  ts: number
}

export interface ConversationDetail extends Conversation {
  messages: Message[]
  lead: Lead
  meeting: Meeting | null
}

/* ------------------------------ agenda ------------------------------ */

export interface Meeting {
  id: string
  conversationId: string | null
  leadId: string | null
  leadName: string | null
  leadPhone: string | null
  title: string
  startTs: number
  endTs: number
  assigneeId: string | null
  assigneeName: string | null
  status: 'scheduled' | 'done' | 'cancelled'
  notes: string
  bitrixEventId: string | null
  createdAt: number
}

/* ------------------------------ colaboradores / permissões ------------------------------ */

export interface Collaborator {
  id: string
  bitrixUserId: string | null
  name: string
  email: string | null
  /** admin: tudo, inclusive configurações e permissões */
  admin: boolean
  canTakeover: boolean
  canUploadDocs: boolean
  canViewReports: boolean
  /** recebe reuniões e fechamentos prioritários */
  isSeller: boolean
  active: boolean
  hasAccessKey: boolean
  createdAt: number
}

export interface Me {
  id: string
  name: string
  admin: boolean
  canTakeover: boolean
  canUploadDocs: boolean
  canViewReports: boolean
}

/* ------------------------------ configurações ------------------------------ */

/** onde o card qualificado é criado no Bitrix */
export interface BitrixDestination {
  entity: 'deal' | 'lead'
  categoryId: string
  stageId: string
  sourceId: string
}

/** webhook de entrada de números: cada um pode ter o próprio funil de destino para os qualificados */
export interface LeadHook {
  id: string
  name: string
  enabled: boolean
  /** só prospecta quando o item do Bitrix estiver nesta etapa (STATUS_ID de lead ou STAGE_ID de negócio); vazio = qualquer */
  prospectStageId: string
  /** null = usa o funil padrão das configurações */
  destination: BitrixDestination | null
  /** URL a colar no webhook de saída do Bitrix */
  url: string
}

export interface BitrixSettings {
  /** URL do webhook de entrada: https://empresa.bitrix24.com.br/rest/<usuario>/<token>/ */
  webhookUrl: string
  /** onde o lead bem-sucedido é criado */
  entity: 'deal' | 'lead'
  categoryId: string
  stageId: string
  sourceId: string
  /** usuários do Bitrix avisados em fechamentos prioritários (além do vendedor escolhido) */
  notifyUserIds: string[]
  /** cria o compromisso também no calendário do Bitrix */
  syncCalendar: boolean
}

export interface OperationSettings {
  /** minutos até a 2ª mensagem ("está aí?") quando o cliente não responde */
  nudgeAfterMinutes: number
  /** minutos, depois da 2ª mensagem, até desistir (conversa falha por "sem resposta") */
  giveUpAfterMinutes: number
  /** espera para juntar mensagens seguidas do cliente antes de responder */
  debounceSeconds: number
  replyDelayMin: number
  replyDelayMax: number
  /** intervalo aleatório entre prospecções (reduz risco de bloqueio) */
  firstContactGapMin: number
  firstContactGapMax: number
  dailyLimitPerNumber: number
  businessHours: { enabled: boolean; start: string; end: string; timezone: string }
  /** duração padrão de reunião, em minutos */
  meetingMinutes: number
  /** horário em que vendedores atendem (para sugerir horários) */
  meetingHours: { start: string; end: string; days: number[] }
}

export type Provider = 'openai' | 'gemini' | 'anthropic'
export const PROVIDERS: { id: Provider; label: string; keyHint: string }[] = [
  { id: 'openai', label: 'OpenAI', keyHint: 'sk-...' },
  { id: 'gemini', label: 'Google Gemini', keyHint: 'AIza...' },
  { id: 'anthropic', label: 'Anthropic (Claude)', keyHint: 'sk-ant-...' },
]
export const CHAT_MODELS: Record<Provider, string[]> = {
  openai: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite'],
  anthropic: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
}
export interface LlmSettings {
  provider: Provider
  models: Record<Provider, string>
}
export interface LlmSettingsView extends LlmSettings {
  hasKey: Record<Provider, boolean>
  keyHint: Record<Provider, string>
}

export interface LegalSettings {
  /** chave pública do Datajud (CNJ) */
  datajudKey: string
  /** provedor privado que consulta por CPF (opcional) */
  cpfLookupUrl: string
  cpfLookupHasToken?: boolean
}

export interface AllSettings {
  bitrix: BitrixSettings
  operation: OperationSettings
  llm: LlmSettingsView
  legal: LegalSettings
  leadWebhookUrl: string
  hooks: LeadHook[]
}

export interface BitrixPipeline {
  id: string
  name: string
  stages: { id: string; name: string }[]
}
export interface BitrixUser {
  id: string
  name: string
  email: string | null
  position: string | null
}

/* ------------------------------ dashboard e relatório ------------------------------ */

export interface DashboardData {
  instances: Instance[]
  running: Conversation[]
  /** total de conversas em andamento (a lista `running` vem limitada) */
  runningTotal: number
  finished: Conversation[]
  needsHuman: number
  queuedLeads: number
}

export interface ReportData {
  from: number
  to: number
  totals: {
    leads: number
    contacted: number
    confirmed: number
    replied: number
    success: number
    failed: number
    meetings: number
    contracts: number
    handoffs: number
    messagesOut: number
    messagesIn: number
    successRate: number
    replyRate: number
    avgFirstReplyMinutes: number | null
  }
  failures: { kind: OutcomeKind; label: string; count: number }[]
  daily: { day: string; contacted: number; success: number; failed: number }[]
  byInstance: { instanceId: string; label: string; phone: string | null; contacted: number; replied: number; success: number; failed: number; messagesOut: number; banned: boolean }[]
}

/* ------------------------------ tempo real ------------------------------ */

export type RealtimeMsg =
  | { type: 'instance'; instanceId: string }
  | { type: 'message'; conversationId: string }
  | { type: 'conversation'; conversationId: string }
  | { type: 'lead' }
  | { type: 'meeting' }
  | { type: 'collaborator' }
  | { type: 'settings' }
