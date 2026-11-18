/* Tipos compartilhados entre o servidor (Node/Baileys/LangChain) e a interface (Next.js). */

/* ------------------------------ instâncias (números de WhatsApp) ------------------------------ */

export type InstanceStatus = 'disconnected' | 'connecting' | 'qr' | 'open' | 'logged_out'

/** 3 entradas de documentos de texto por instância: o agente SDR aprende com eles */
/** vozes disponíveis para as respostas em áudio (TTS) */
export const TTS_VOICES = [
  { value: 'nova', label: 'Nova (feminina, calorosa)' },
  { value: 'shimmer', label: 'Shimmer (feminina, suave)' },
  { value: 'coral', label: 'Coral (feminina, simpática)' },
  { value: 'sage', label: 'Sage (feminina, calma)' },
  { value: 'alloy', label: 'Alloy (neutra)' },
  { value: 'onyx', label: 'Onyx (masculina, grave)' },
  { value: 'echo', label: 'Echo (masculina)' },
  { value: 'ash', label: 'Ash (masculina, firme)' },
] as const

/** prospecção manual: finalidade do contato e tom de voz (pré-definições) */
export const MANUAL_KINDS = [
  { value: 'sdr', label: 'SDR (prospecção)', instruction: 'Faça uma prospecção ativa: entenda a necessidade do cliente e conduza para uma reunião com um vendedor.' },
  { value: 'cobranca', label: 'Cobrança', instruction: 'Faça uma cobrança amigável: lembre do débito/pendência em aberto, entenda o motivo do atraso e ofereça formas de regularizar, sem ameaçar nem constranger.' },
  { value: 'negociacao', label: 'Negociação', instruction: 'Conduza uma negociação: ouça a proposta do cliente, apresente condições dentro do que está nos documentos e busque um acordo claro; encaminhe a um vendedor para fechar.' },
  { value: 'venda', label: 'Venda', instruction: 'Conduza uma venda: apresente o serviço com foco no benefício, tire dúvidas e leve o cliente à decisão de contratar, acionando um vendedor para fechar.' },
] as const
export type ManualKind = (typeof MANUAL_KINDS)[number]['value']
export const MANUAL_TONES = [
  { value: 'conversacional', label: 'Conversacional e direto (padrão)' },
  { value: 'cordial', label: 'Cordial e profissional' },
  { value: 'amigavel', label: 'Amigável e leve' },
  { value: 'formal', label: 'Formal' },
  { value: 'firme', label: 'Firme e objetivo' },
  { value: 'empatico', label: 'Empático e acolhedor' },
] as const
export type ManualTone = (typeof MANUAL_TONES)[number]['value']
/** guardado em lead.data.manual: o agente segue isto naquela conversa */
export interface ManualProspect {
  kind: ManualKind
  tone: ManualTone
  company: string
  instruction: string
  /** orientação para a IA sobre COMO abrir a conversa (opcional); a IA escreve a mensagem, o texto nunca é enviado literalmente */
  opening?: string
  /** abre com a confirmação de identidade ("Estou falando com fulano? Responda Sim ou Não") e só depois entra no assunto */
  confirm?: boolean
  /** dados da abertura padrão informados no formulário (empresa do processo, data da audiência, advogado responsável) */
  vars?: Partial<Record<'empresa' | 'audiencia' | 'responsavel', string>>
}

export const DOC_SLOTS = [
  { slot: 1, title: 'Roteiros e exemplos de abordagem', hint: 'Conversas de exemplo, aberturas, tom de voz e como conduzir o cliente até a reunião.' },
  { slot: 2, title: 'Objeções e respostas', hint: 'Dúvidas e recusas comuns do cliente e a melhor forma de responder.' },
  { slot: 3, title: 'Serviços, regras e fechamento', hint: 'O que a empresa oferece, regras, valores públicos e quando encaminhar para um vendedor fechar contrato.' },
] as const
export type DocSlot = 1 | 2 | 3

export interface AgentDocMeta {
  id: string
  agentId: string
  slot: DocSlot
  name: string
  chars: number
  uploadedBy: string
  createdAt: number
}

/** mensagens do agente que antes ficavam fixas no código: agora são editadas na interface (Agentes → Mensagens do agente) */
export const DEFAULT_MESSAGES = {
  confirm: 'Olá! Aqui é {{agente}}, da {{empresa}}. Estou falando com {{nome}}? Por favor, responda apenas *Sim* ou *Não*.',
  reask: 'Para continuarmos, preciso só confirmar: o(a) senhor(a) é {{nome}}? Responda *Sim* ou *Não*, por favor.',
  nudge: 'Olá, o(a) senhor(a) está aí?! Há um processo sobre o qual você precisa saber e estamos aqui para ajudar.',
  afterConfirm: 'O cliente acabou de CONFIRMAR a identidade (respondeu "Sim"). Agradeça em uma frase, apresente-se brevemente e pergunte como pode ajudar, mencionando que a equipe pode orientar sobre processos judiciais.',
}
export type AgentMessages = typeof DEFAULT_MESSAGES
/** campos que podem ser usados nos textos: {{agente}} {{empresa}} {{nome}} */
export function fillMessage(tpl: string, v: { agente: string; empresa: string; nome: string }) {
  let t = tpl
  // sem empresa cadastrada, some também o ", da {{empresa}}"
  if (!v.empresa.trim()) t = t.replace(/,?\s*d[aeo]s?\s+\{\{\s*empresa\s*\}\}/gi, '')
  return t.replace(/\{\{\s*(agente|empresa|nome)\s*\}\}/gi, (_, k: string) => v[k.toLowerCase() as 'agente' | 'empresa' | 'nome'])
}

export interface AgentConfig {
  /** o agente atende este número? (desligado = só recebe e deixa para humanos) */
  enabled: boolean
  /** nome com que o SDR se apresenta */
  name: string
  /** cargo/função com que se apresenta (ex.: "consultora"); vazio = só nome e empresa */
  role: string
  company: string
  /** instruções extras livres */
  extra: string
  /** responde por áudio (a mesma mensagem, em voz sintetizada) */
  tts: boolean
  ttsVoice: string
  /** textos configuráveis (1ª mensagem, reconfirmação, 2ª mensagem e orientação após o "Sim") */
  messages: AgentMessages
  /** envia a reconfirmação quando a resposta à 1ª mensagem não é Sim/Não (desligada: a IA segue a conversa direto) */
  reaskEnabled: boolean
}

/** agente SDR: identidade, instruções e documentos. Um agente atende vários números (conexões) */
export interface Agent {
  id: string
  /** nome de gestão (aparece nas listas e pode ser usado no webhook: ?agent=…) */
  label: string
  /** nome com que o SDR se apresenta ao cliente */
  name: string
  /** cargo/função com que se apresenta; vazio = só nome e empresa */
  role: string
  /** vendedores (Collaborator.id) que recebem as reuniões agendadas por este agente; vazio = todos os vendedores */
  sellerIds: string[]
  company: string
  extra: string
  /** responde por áudio (voz sintetizada) em vez de texto, para acessibilidade */
  tts: boolean
  ttsVoice: string
  messages: AgentMessages
  reaskEnabled: boolean
  docCounts: [number, number, number]
  /** números (conexões) que este agente atende */
  instanceIds: string[]
  createdAt: number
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
  /** agente que atende este número (null = nenhum: o número só recebe, quem responde é humano) */
  agentId: string | null
  /** configuração efetiva: `enabled` vale só se o número tem agente e a chave do número está ligada */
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
export type OutcomeKind = 'meeting' | 'contract' | 'no_response' | 'declined' | 'wrong_contact' | 'opt_out' | 'banned' | 'payment' | 'other'

export const OUTCOME_KIND_LABEL: Record<OutcomeKind, string> = {
  meeting: 'Reunião marcada',
  contract: 'Quer fechar contrato',
  no_response: 'Sem resposta',
  declined: 'Recusou',
  wrong_contact: 'Contato errado',
  opt_out: 'Pediu para parar',
  banned: 'Número indisponível',
  payment: 'Link de pagamento enviado',
  other: 'Outro',
}

/** triagem da IA: o lead agendou, recusou, está interessado ou ainda não decidiu */
export type Triage = 'scheduled' | 'declined' | 'interested' | 'undecided'
export const TRIAGE_LABEL: Record<Triage, string> = {
  scheduled: 'Agendou reunião',
  declined: 'Não quis',
  interested: 'Interessado',
  undecided: 'Indefinido',
}

export interface ConversationTraits {
  /** 0 (cordial) a 10 (hostil) — o "tom de voz" exibido é 10 - hostility */
  hostility: number
  /** compreensão da explicação do bot: 0 (não entendeu nada) a 10 (entendeu bem) */
  understanding: number
  /** boa recepção: 0 (recebeu mal/ignorou/cortou) a 10 (recebeu bem, abriu espaço) */
  reception: number
  /** temperatura: 0 (frio, sem interesse) a 10 (quente, pronto para avançar) */
  temperature: number
  /** tempo médio que o lead leva para responder, em segundos (null = ainda não respondeu) */
  avgReplySeconds: number | null
  triage: Triage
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
  /** "personalidade" do lead nesta conversa (triagem da IA, atualizada a cada resposta); null = ainda não avaliada */
  traits: ConversationTraits | null
  /** resumo do atendimento */
  summary?: string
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
  /** tem arquivo para tocar/ver (GET /api/messages/:id/media) */
  media: 'audio' | 'image' | 'sticker' | null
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

/** como a IA conduz TODOS os leads de um webhook (o mesmo que a Prospecção manual escolhe por contato) */
export interface HookPlaybook {
  kind: ManualKind
  tone: ManualTone
  /** instrução da equipe (vazia = a padrão da finalidade) */
  instruction: string
  /** orientação sobre COMO abrir a conversa (a IA escreve a mensagem; nunca é enviada literalmente) */
  opening?: string
}

/** item da checagem de prontidão da prospecção automática */
export interface ReadinessCheck {
  id: string
  level: 'ok' | 'warn' | 'error'
  title: string
  detail: string
}

/** resultado do teste de um webhook com um card real (nada é enviado ao cliente) */
export interface HookTestResult {
  ok: boolean
  /** por que não prospectaria (etapa fora do filtro, sem telefone…) */
  ignored?: string
  phone?: string
  name?: string | null
  fields?: Record<string, string>
  /** o que aconteceria com este lead agora */
  verdict: string
  /** números que poderiam atender agora */
  numbersReady: number
}

/** informação do card (ou do contato) do Bitrix que a IA recebe para prospectar; `code` é o campo no Bitrix, `label` o nome mostrado ao agente */
export interface CardField {
  code: string
  label: string
  /** card = campo do lead/negócio · contact = campo do contato vinculado ao negócio */
  source: 'card' | 'contact'
}

/** campo disponível no Bitrix para escolher (lista da API) */
export interface BitrixCardField extends CardField {
  type: string
  /** campo personalizado (UF_CRM_…) */
  custom: boolean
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
  /**
   * números (conexões) que atendem os leads deste webhook/funil/etapa. O agente é o do próprio número.
   * Os leads se dividem entre eles pelo menor número de envios no dia. Vazio = qualquer número com agente ligado.
   */
  instanceIds: string[]
  /** informações do card que a IA recebe ao prospectar (aparecem para o agente como {{campo}}) */
  cardFields: CardField[]
  /** finalidade, tom e instrução com que a IA conduz os leads deste webhook (null = SDR padrão do agente) */
  playbook: HookPlaybook | null
  /** URL a colar no webhook de saída do Bitrix */
  url: string
}

/** webhook visto a partir de um agente: os números DELE que atendem aquele funil/etapa (configurado em Configurações → Bitrix24) */
export interface AgentHookLink {
  hookId: string
  name: string
  /** webhook ligado */
  enabled: boolean
  /** funil/etapa que disparam a prospecção ("deal:C2:NEW" · "lead:NEW" · vazio = não dispara) */
  prospectStageId: string
  /** números deste agente escolhidos no webhook (vazio = o agente não atende este webhook) */
  instanceIds: string[]
  /** quantos números atendem o webhook no total (0 = qualquer número) */
  totalInstances: number
  /** informações do card que este webhook entrega à IA */
  cardFields: CardField[]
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
  /** usuários do Bitrix mencionados no card (comentário) quando uma reunião é marcada */
  mentionUserIds: string[]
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

/** link de pagamento da cobrança */
export interface PaymentSettings {
  provider: 'none' | 'template' | 'mercadopago'
  /** URL com {{valor}} {{descricao}} {{referencia}} {{nome}} {{telefone}} */
  urlTemplate: string
  /** valor máximo (R$) que o agente pode cobrar sozinho; 0 = sem limite */
  maxAmount: number
  /** token do provedor já cadastrado? (o token nunca volta para a tela) */
  hasToken?: boolean
}

export interface AllSettings {
  payment: PaymentSettings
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

/** contato esperando disparo (aparece em "Conversas" com a situação "Na fila") */
export interface QueuedLead {
  id: string
  name: string | null
  phone: string
  status: LeadStatus
  bitrixId: string | null
  /** disparo parado pela equipe */
  paused: boolean
  agentLabel: string | null
  updatedAt: number
}

export interface DashboardData {
  /** fila de disparo: quem ainda não recebeu a 1ª mensagem */
  queue: QueuedLead[]
  instances: Instance[]
  running: Conversation[]
  /** total de conversas em andamento (a lista `running` vem limitada) */
  runningTotal: number
  /** idem, sem as importadas do histórico que não vieram do Bitrix */
  runningBitrixTotal: number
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
  /** uma linha por número prospectado no período (para a tabela detalhada do relatório) */
  prospects: ReportProspectRow[]
}

export interface ReportProspectRow {
  conversationId: string
  agentLabel: string | null
  instanceLabel: string | null
  fromPhone: string | null
  leadName: string | null
  leadPhone: string
  outcome: Outcome | null
  outcomeKind: OutcomeKind | null
  createdAt: number
  /** tom da conversa (temperatura: 0 frio a 10 quente) e do cliente (10 - hostilidade: 0 agressivo a 10 cordial); null = ainda sem triagem */
  traits: ConversationTraits | null
}

/* ------------------------------ desempenho (calendário) ------------------------------ */

export type ObjectionTopic = 'price' | 'no_time' | 'think' | 'trust' | 'already' | 'no_interest'
export const OBJECTION_LABEL: Record<ObjectionTopic, string> = {
  price: 'Preço / custo',
  no_time: 'Sem tempo / agora não',
  think: 'Vou pensar',
  trust: 'Desconfiança',
  already: 'Já resolveu / já tem',
  no_interest: 'Sem interesse',
}

/** trecho de uma conversa para mostrar como exemplo; `hit` marca a fala do cliente (objeção) que originou o exemplo */
export interface InsightExample {
  conversationId: string
  leadName: string | null
  instanceLabel: string | null
  result: 'success' | 'failed' | 'open'
  /** só nas objeções */
  topic?: ObjectionTopic
  /** a IA respondeu à objeção? */
  countered?: boolean
  /** o cliente seguiu conversando depois da resposta da IA? */
  continued?: boolean
  ts: number
  excerpt: { who: 'lead' | 'agent'; text: string; hit?: boolean }[]
}

export interface InsightsData {
  from: number
  to: number
  /** conversas criadas no período e o que aconteceu com elas */
  funnel: { contacted: number; replied: number; engaged: number; success: number; failed: number; open: number }
  byInstance: { instanceId: string; label: string; phone: string | null; contacted: number; replied: number; engaged: number; success: number; failed: number; open: number; successRate: number; failRate: number; banned: boolean }[]
  approach: {
    /** responderam à 1ª mensagem */
    replyRate: number
    /** passaram da confirmação de identidade para a conversa */
    engagedRate: number
    /** média de mensagens da IA até o sucesso */
    avgAgentMsgsToSuccess: number | null
    /** minutos até a 1ª resposta (mediana) */
    medianFirstReplyMinutes: number | null
    /** 1ª mensagem enviada e o seu resultado */
    openingText: string | null
    examples: InsightExample[]
  }
  objections: {
    total: number
    /** a IA respondeu */
    countered: number
    /** o cliente continuou conversando depois da resposta */
    continued: number
    /** a conversa terminou em reunião/contrato */
    won: number
    lost: number
    byTopic: { topic: ObjectionTopic; label: string; total: number; continued: number; won: number; lost: number }[]
    examples: InsightExample[]
  }
}

/* ------------------------------ agentes: dossiê e playground ------------------------------ */

export interface AgentStats {
  /** conversas conduzidas pelos números deste agente (sem as importadas do histórico) */
  conversations: number
  active: number
  success: number
  failed: number
  /** sucesso ÷ (sucesso + falha) */
  successRate: number
  /** conversas em que o cliente respondeu ÷ conversas */
  replyRate: number
  meetings: number
  messagesOut: number
  handoffs: number
  /** médias da triagem da IA (0–10); null = ainda sem triagem */
  avgHostility: number | null
  avgUnderstanding: number | null
  avgReplySeconds: number | null
  outcomes: { kind: OutcomeKind; label: string; count: number }[]
  triage: { triage: Triage; label: string; count: number }[]
  recent: { id: string; leadName: string | null; outcome: Outcome | null; outcomeKind: OutcomeKind | null; mode: ConvMode; lastMessageAt: number; preview: string }[]
}

/** uma linha da tabela de agentes (rota /agentes): identidade + resumo de números, treinamento e desempenho */
export interface AgentRow {
  id: string
  label: string
  name: string
  company: string
  tts: boolean
  createdAt: number
  numbers: { total: number; connected: number }
  docs: number
  hooks: number
  stats: Pick<AgentStats, 'conversations' | 'active' | 'success' | 'failed' | 'successRate' | 'replyRate' | 'meetings' | 'handoffs' | 'avgHostility' | 'avgUnderstanding' | 'avgReplySeconds'>
}

/** o comportamento do agente, lido das MESMAS constantes que montam o prompt (o que a tela mostra é o que a IA recebe) */
export interface AgentBehavior {
  rules: { id: string; title: string; items: string[] }[]
  tones: { value: ManualTone; label: string; style: string }[]
  kinds: { value: ManualKind; label: string; role: string; instruction: string; goal: string }[]
  tools: { name: string; description: string }[]
  /** como a 1ª mensagem é escolhida */
  opening: { title: string; detail: string }[]
  /** cadência da conversa (tempos vêm de Configurações → Operação) */
  conversation: { title: string; detail: string }[]
  /** barreiras que conferem a mensagem antes de ela sair */
  guards: { title: string; detail: string }[]
}

export interface AgentDossier {
  agent: Agent
  numbers: Pick<Instance, 'id' | 'label' | 'phone' | 'status' | 'enabled' | 'sentToday' | 'activeConversations'>[]
  hooks: AgentHookLink[]
  docs: (AgentDocMeta & { preview: string })[]
  llm: { provider: Provider; model: string; hasKey: boolean; fallbacks: { provider: Provider; model: string }[] }
  cadence: Pick<OperationSettings, 'nudgeAfterMinutes' | 'giveUpAfterMinutes' | 'debounceSeconds' | 'replyDelayMin' | 'replyDelayMax' | 'dailyLimitPerNumber' | 'businessHours'>
  stats: AgentStats
  behavior: AgentBehavior
}

/** card de uma etapa do Bitrix na lista de disparos; status = situação do número no sistema (null = ainda não disparado) */
export interface DispatchCard {
  ref: string
  entity: 'deal' | 'lead'
  title: string | null
  name: string | null
  phone: string | null
  status: LeadStatus | null
}
export interface DispatchList {
  cards: DispatchCard[]
  truncated: boolean
  /** cards que o servidor ainda está lendo no Bitrix para colocar na fila */
  importing: number
}

/** fila de disparos de um agente: quem espera, quem já foi contatado e o que o sistema fez */
export interface AgentQueue {
  counts: { new: number; queued: number; contacted: number; replied: number; invalid: number; total: number; contactedToday: number }
  worker: { running: boolean; waiting: number }
  gapSeconds: { min: number; max: number }
  inBusinessHours: boolean
  numbersReady: number
  etaMinutes: number | null
  items: { id: string; name: string | null; phone: string; status: LeadStatus; source: string; updatedAt: number }[]
  events: { ts: number; level: string; text: string }[]
}

/** cenário do playground: o cliente fictício e a prospecção (os mesmos campos da Prospecção manual) */
export interface PlaygroundScenario {
  name: string
  kind: ManualKind
  tone: ManualTone
  company: string
  instruction: string
  opening: string
  /** abrir pedindo "Sim/Não" para confirmar a identidade (não vale para SDR) */
  confirm: boolean
  vars: { empresa: string; audiencia: string; responsavel: string }
  /** informações do card do Bitrix (campo → valor) */
  card: Record<string, string>
  /** troca só neste teste (vazio = os do agente) */
  agentName?: string
  agentCompany?: string
  agentExtra?: string
}
export interface PlaygroundTurn {
  who: 'lead' | 'agent'
  text: string
}
/** o que as ferramentas mudaram nos dados do cliente fictício (volta a cada resposta e é reenviado no pedido seguinte) */
export interface PlaygroundState {
  stage: ConvStage
  closingSince: number | null
  name: string | null
  cpf: string | null
  data: Record<string, unknown>
}
export interface PlaygroundResult {
  /** balões do agente (a resposta real é dividida em até 3) */
  messages: string[]
  /** só na abertura: como a 1ª mensagem foi escolhida */
  via?: 'confirmacao' | 'padrao' | 'ia-prospeccao' | 'ia-agente' | 'texto-agente'
  toolCalls: { name: string; args: unknown; result: string }[]
  /** desfecho que a conversa teria (reunião marcada, recusa, pagamento…) */
  outcome: { outcome: Outcome; kind: OutcomeKind; note: string } | null
  /** a IA pediu um atendente humano */
  handoff: string | null
  /** avisos do sistema durante a resposta (revisor reprovou, conferência reescreveu…) */
  notes: string[]
  usage: { input: number; output: number }
  ms: number
  state: PlaygroundState
  /** sem chave de IA: só os textos fixos funcionam */
  llm: boolean
}

/* ------------------------------ tempo real ------------------------------ */

export type RealtimeMsg =
  | { type: 'instance'; instanceId: string }
  | { type: 'agent' }
  | { type: 'message'; conversationId: string }
  | { type: 'conversation'; conversationId: string }
  | { type: 'lead' }
  | { type: 'meeting' }
  | { type: 'collaborator' }
  | { type: 'settings' }

/** assistente de primeira configuração */
export interface SetupEnvVar {
  key: string
  label: string
  required: boolean
  /** onde está definida: no .env do servidor, no painel (Configurações) ou em lugar nenhum */
  source: 'env' | 'painel' | null
  hint: string
  /** valor atual, só para os que não são segredo (ex.: PUBLIC_URL) */
  value?: string
}
export interface SetupStatus {
  /** o assistente foi concluído/dispensado pela equipe */
  done: boolean
  /** o mínimo para um agente funcionar: IA, agente e número conectado */
  essentialReady: boolean
  env: SetupEnvVar[]
  steps: { id: 'env' | 'ai' | 'bitrix' | 'agent' | 'docs' | 'number' | 'hook' | 'operation' | 'judgment'; ok: boolean; detail: string }[]
}
