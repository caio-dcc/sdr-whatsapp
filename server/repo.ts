import type {
  Agent,
  AgentHookLink,
  AgentMessages,
  CardField,
  HookPlaybook,
  Triage,
  AgentConfig,
  AgentDocMeta,
  Collaborator,
  ConvMode,
  ConvStage,
  Conversation,
  DocSlot,
  Instance,
  InstanceStatus,
  Lead,
  LeadStatus,
  Meeting,
  Message,
  MessageAuthor,
  Outcome,
  OutcomeKind,
  QueuedLead,
  BitrixSettings,
  BitrixDestination,
  OperationSettings,
  LegalSettings,
  LlmSettings,
} from '@shared/types'
import { DEFAULT_MESSAGES, MANUAL_KINDS } from '@shared/types'
import { mergeJudgment, type JudgmentSettings } from '@shared/judgment'
import { scoreOf } from '@shared/score'
import { all, db, get, json, run } from './db'
import { emit } from './bus'
import { fold, normalizePhone, now, token, uid } from './util'

/* ------------------------------ configurações ------------------------------ */

export const getSetting = <T>(key: string, fallback: T): T => json<T>(get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value, fallback)
export function setSetting(key: string, value: unknown) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value))
  emit({ type: 'settings' })
}
export const getSecret = (key: string) => get<{ value: string }>('SELECT value FROM secrets WHERE key = ?', key)?.value ?? ''
export function setSecret(key: string, value: string) {
  if (!value) run('DELETE FROM secrets WHERE key = ?', key)
  else run('INSERT INTO secrets (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value)
}

export const DEFAULT_BITRIX: BitrixSettings = { webhookUrl: '', entity: 'deal', categoryId: '0', stageId: '', sourceId: 'WHATSAPP', notifyUserIds: [], mentionUserIds: ['184260', '178968'], syncCalendar: true }  // padrão: Deborah Gomes e Caio Marques
export const DEFAULT_OPERATION: OperationSettings = {
  nudgeAfterMinutes: 60,
  giveUpAfterMinutes: 720,
  debounceSeconds: 8,
  replyDelayMin: 2,
  replyDelayMax: 7,
  firstContactGapMin: 45,
  firstContactGapMax: 120,
  dailyLimitPerNumber: 40,
  businessHours: { enabled: false, start: '08:00', end: '20:00', timezone: 'America/Sao_Paulo' },
  meetingMinutes: 30,
  meetingHours: { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5] },
}
export const DEFAULT_LLM: LlmSettings = { provider: 'openai', models: { openai: 'gpt-4.1-mini', gemini: 'gemini-2.5-flash', anthropic: 'claude-sonnet-5-5' } }
export const DEFAULT_LEGAL: LegalSettings = { datajudKey: '', cpfLookupUrl: '' }

export const bitrixSettings = (): BitrixSettings => ({ ...DEFAULT_BITRIX, ...getSetting<Partial<BitrixSettings>>('bitrix', {}) })
export const operationSettings = (): OperationSettings => {
  const s = getSetting<Partial<OperationSettings>>('operation', {})
  return { ...DEFAULT_OPERATION, ...s, businessHours: { ...DEFAULT_OPERATION.businessHours, ...s.businessHours }, meetingHours: { ...DEFAULT_OPERATION.meetingHours, ...s.meetingHours } }
}
export const llmSettings = (): LlmSettings => {
  const s = getSetting<Partial<LlmSettings>>('llm', {})
  return { provider: s.provider ?? DEFAULT_LLM.provider, models: { ...DEFAULT_LLM.models, ...s.models } }
}
/** Controle de Julgamento (critérios de avaliação do lead); em cache porque a nota é calculada a cada conversa listada */
let judgmentCache: JudgmentSettings | null = null
export const judgmentSettings = (): JudgmentSettings => (judgmentCache ??= mergeJudgment(getSetting<Partial<JudgmentSettings> | null>('judgment', null)))
export function saveJudgment(j: JudgmentSettings) {
  setSetting('judgment', j)
  judgmentCache = mergeJudgment(j)
}
export const legalSettings = (): LegalSettings => ({ ...DEFAULT_LEGAL, ...getSetting<Partial<LegalSettings>>('legal', {}) })

/* ------------------------------ webhooks de entrada de números ------------------------------ */

export interface HookRec {
  id: string
  name: string
  token: string
  enabled: boolean
  prospectStageId: string
  destination: BitrixDestination | null
  /** números que atendem este webhook/funil/etapa (vazio = qualquer número com agente ligado) */
  instanceIds?: string[]
  /** informações do card entregues à IA ao prospectar */
  cardFields?: CardField[]
  /** como a IA conduz os leads deste webhook */
  playbook?: HookPlaybook | null
}

/** lista os webhooks; na 1ª vez cria o "Webhook principal" (aproveitando o token e o filtro antigos, se existirem) */
export function listHooks(): HookRec[] {
  const stored = getSetting<HookRec[] | null>('hooks', null)
  if (stored) {
    return stored.map(migrateHook)
  }
  const legacy = getSetting<{ prospectStageId?: string }>('bitrix', {})
  const first: HookRec = { id: uid(), name: 'Webhook principal', token: getSecret('lead_webhook_token') || token(24), enabled: true, prospectStageId: legacy.prospectStageId ?? '', destination: null, instanceIds: [] }
  setSetting('hooks', [first])
  return [first]
}
export const saveHooks = (h: HookRec[]) => setSetting('hooks', h.map(({ agents: _a, agentId: _g, ...r }: HookRec & { agents?: unknown; agentId?: unknown }) => ({ ...r, instanceIds: r.instanceIds ?? [], cardFields: r.cardFields ?? [] })))

/** formatos antigos: um agente (agentId) ou agentes em rodízio (agents) viram "os números desses agentes" */
function migrateHook(h: HookRec & { agents?: { agentId: string; enabled: boolean }[]; agentId?: string | null }): HookRec {
  const { agents, agentId, ...rest } = h
  if (rest.instanceIds) return rest
  const ids = new Set([...(agents ?? []).filter((a) => a.enabled).map((a) => a.agentId), ...(agentId ? [agentId] : [])])
  return { ...rest, instanceIds: ids.size ? listInstances().filter((i) => i.agentId && ids.has(i.agentId)).map((i) => i.id) : [] }
}

/** webhooks vistos pelo agente: quais números dele atendem cada funil/etapa */
export function hooksOfAgent(agentId: string): AgentHookLink[] {
  const mine = new Set(getAgent(agentId)?.instanceIds ?? [])
  return listHooks().map((h) => ({
    hookId: h.id,
    name: h.name,
    enabled: h.enabled,
    prospectStageId: h.prospectStageId,
    instanceIds: (h.instanceIds ?? []).filter((id) => mine.has(id)),
    totalInstances: (h.instanceIds ?? []).length,
    cardFields: h.cardFields ?? [],
  }))
}
/** define, para cada webhook, quais números deste agente o atendem; os números de outros agentes não são tocados */
export function setAgentHooks(agentId: string, links: { hookId: string; instanceIds: string[] }[]) {
  const mine = new Set(getAgent(agentId)?.instanceIds ?? [])
  const want = new Map(links.map((l) => [l.hookId, new Set(l.instanceIds.filter((id) => mine.has(id)))]))
  saveHooks(
    listHooks().map((h) => {
      const chosen = want.get(h.id)
      if (!chosen) return h
      return { ...h, instanceIds: [...(h.instanceIds ?? []).filter((id) => !mine.has(id)), ...chosen] }
    }),
  )
}
/** números permitidos para os leads deste lead (os do webhook de origem); vazio = qualquer número */
export function hookInstanceIds(leadId: string): string[] {
  const hookId = get<{ hook_id: string | null }>('SELECT hook_id FROM leads WHERE id = ?', leadId)?.hook_id
  const ids = hookById(hookId)?.instanceIds ?? []
  const alive = new Set(listInstances().map((i) => i.id))
  return ids.filter((id) => alive.has(id))
}
export const hookByToken = (t: string) => listHooks().find((h) => h.token === t)
/** data.manual dos leads de um webhook (finalidade, tom e instrução): a IA conduz como na Prospecção manual */
export function playbookData(hookId: string | null | undefined): { manual?: Record<string, unknown> } {
  const p = hookById(hookId)?.playbook
  if (!p) return {}
  const base = MANUAL_KINDS.find((k) => k.value === p.kind)?.instruction ?? ''
  return { manual: { kind: p.kind, tone: p.tone, company: '', instruction: p.instruction.trim() || base, ...(p.opening?.trim() ? { opening: p.opening.trim() } : {}) } }
}
export const hookById = (id: string | null | undefined) => (id ? listHooks().find((h) => h.id === id) : undefined)
export const defaultDestination = (): BitrixDestination => {
  const b = bitrixSettings()
  return { entity: b.entity, categoryId: b.categoryId, stageId: b.stageId, sourceId: b.sourceId }
}
export function setLeadHook(leadId: string, hookId: string) {
  run('UPDATE leads SET hook_id = ? WHERE id = ?', hookId, leadId)
}
/** agente que deve atender este lead (definido pelo webhook de origem); null = qualquer */
export function setLeadAgent(leadId: string, agentId: string | null) {
  run('UPDATE leads SET agent_id = ? WHERE id = ?', agentId, leadId)
}
export const leadAgentId = (leadId: string) => {
  const id = get<{ agent_id: string | null }>('SELECT agent_id FROM leads WHERE id = ?', leadId)?.agent_id
  return getAgent(id)?.id ?? null
}
/** funil onde o card qualificado deste lead deve cair (o do webhook de origem, senão o padrão) */
export function destinationForLead(leadId: string): BitrixDestination {
  const hookId = get<{ hook_id: string | null }>('SELECT hook_id FROM leads WHERE id = ?', leadId)?.hook_id
  return hookById(hookId)?.destination ?? defaultDestination()
}

/* ------------------------------ eventos (log) ------------------------------ */

export function logEvent(type: string, text: string, o: { conversationId?: string | null; level?: 'info' | 'warn' | 'error'; data?: unknown } = {}) {
  try {
    run('INSERT INTO events (id, conversation_id, type, level, text, data, ts) VALUES (?, ?, ?, ?, ?, ?, ?)', uid(), o.conversationId ?? null, type, o.level ?? 'info', text, o.data === undefined ? null : JSON.stringify(o.data), now())
  } catch {
    /* log nunca derruba o fluxo */
  }
  if (o.level === 'error') console.error(`[${type}] ${text}`)
}

/* ------------------------------ colaboradores ------------------------------ */

const toCollab = (r: any): Collaborator => ({
  id: r.id,
  bitrixUserId: r.bitrix_user_id,
  name: r.name,
  email: r.email,
  admin: !!r.admin,
  canTakeover: !!r.admin || !!r.can_takeover,
  canUploadDocs: !!r.admin || !!r.can_upload_docs,
  canViewReports: !!r.admin || !!r.can_view_reports,
  isSeller: !!r.is_seller,
  active: !!r.active,
  hasAccessKey: !!r.access_key,
  createdAt: r.created_at,
})
export const listCollaborators = () => all('SELECT * FROM collaborators ORDER BY name COLLATE NOCASE').map(toCollab)
export const getCollaborator = (id: string) => {
  const r = get('SELECT * FROM collaborators WHERE id = ?', id)
  return r ? toCollab(r) : undefined
}
export const collaboratorByKey = (key: string) => {
  if (!key) return undefined
  const r = get('SELECT * FROM collaborators WHERE access_key = ? AND active = 1', key)
  return r ? toCollab(r) : undefined
}
export const sellers = () => listCollaborators().filter((c) => c.active && c.isSeller)

export function upsertCollaborator(p: Partial<Omit<Collaborator, 'id' | 'createdAt' | 'hasAccessKey'>> & { id?: string; name: string }) {
  const existing = p.id ? get('SELECT * FROM collaborators WHERE id = ?', p.id) : p.bitrixUserId ? get('SELECT * FROM collaborators WHERE bitrix_user_id = ?', p.bitrixUserId) : undefined
  if (existing) {
    run(
      'UPDATE collaborators SET name = ?, email = ?, admin = ?, can_takeover = ?, can_upload_docs = ?, can_view_reports = ?, is_seller = ?, active = ? WHERE id = ?',
      p.name ?? existing.name,
      p.email ?? existing.email,
      +(p.admin ?? !!existing.admin),
      +(p.canTakeover ?? !!existing.can_takeover),
      +(p.canUploadDocs ?? !!existing.can_upload_docs),
      +(p.canViewReports ?? !!existing.can_view_reports),
      +(p.isSeller ?? !!existing.is_seller),
      +(p.active ?? !!existing.active),
      existing.id,
    )
    emit({ type: 'collaborator' })
    return getCollaborator(existing.id)!
  }
  const id = uid()
  run(
    'INSERT INTO collaborators (id, bitrix_user_id, name, email, admin, can_takeover, can_upload_docs, can_view_reports, is_seller, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    p.bitrixUserId ?? null,
    p.name,
    p.email ?? null,
    +(p.admin ?? false),
    +(p.canTakeover ?? false),
    +(p.canUploadDocs ?? false),
    +(p.canViewReports ?? false),
    +(p.isSeller ?? false),
    +(p.active ?? true),
    now(),
  )
  emit({ type: 'collaborator' })
  return getCollaborator(id)!
}
export function setAccessKey(id: string, key: string | null) {
  run('UPDATE collaborators SET access_key = ? WHERE id = ?', key, id)
  emit({ type: 'collaborator' })
}
export function deleteCollaborator(id: string) {
  run('DELETE FROM collaborators WHERE id = ?', id)
  emit({ type: 'collaborator' })
}

/* ------------------------------ instâncias ------------------------------ */

export const DEFAULT_AGENT: AgentConfig = { enabled: true, name: 'Ana', role: '', company: '', extra: '', tts: false, ttsVoice: 'nova', messages: { ...DEFAULT_MESSAGES }, reaskEnabled: true }
const today = () => new Date().toISOString().slice(0, 10)

/* ------------------------------ agentes ------------------------------ */

const docCountsOf = (agentId: string | null): [number, number, number] => {
  const docs = agentId ? all<{ slot: number; n: number }>('SELECT slot, COUNT(*) AS n FROM agent_docs WHERE agent_id = ? GROUP BY slot', agentId) : []
  const count = (s: number) => docs.find((d) => d.slot === s)?.n ?? 0
  return [count(1), count(2), count(3)]
}
const toAgent = (r: any): Agent => ({
  id: r.id,
  label: r.label,
  name: r.name,
  role: r.role ?? '',
  sellerIds: (() => {
    try {
      const v = JSON.parse(r.seller_ids || '[]')
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  })(),
  company: r.company,
  extra: r.extra,
  tts: !!r.tts,
  ttsVoice: r.tts_voice || 'nova',
  messages: { confirm: r.msg_confirm || DEFAULT_MESSAGES.confirm, reask: r.msg_reask || DEFAULT_MESSAGES.reask, nudge: r.msg_nudge || DEFAULT_MESSAGES.nudge, afterConfirm: r.msg_after || DEFAULT_MESSAGES.afterConfirm },
  reaskEnabled: !r.msg_reask_off,
  docCounts: docCountsOf(r.id),
  instanceIds: all<{ id: string }>('SELECT id FROM instances WHERE agent_id = ? ORDER BY priority, created_at', r.id).map((i) => i.id),
  createdAt: r.created_at,
})
export const listAgents = () => all('SELECT * FROM agents ORDER BY label COLLATE NOCASE').map(toAgent)
export const getAgent = (id: string | null | undefined) => {
  const r = id ? get('SELECT * FROM agents WHERE id = ?', id) : undefined
  return r ? toAgent(r) : undefined
}
/** acha o agente pelo ID ou, se nao for ID, pelo nome de gestao / nome do SDR (sem acento e sem diferenciar maiusculas) */
export function resolveAgent(ref: string): Agent | undefined {
  const t = ref.trim()
  if (!t) return undefined
  const byId = getAgent(t)
  if (byId) return byId
  const list = listAgents()
  const f = fold(t)
  return list.find((a) => fold(a.label) === f) ?? list.find((a) => fold(a.name) === f)
}
export function createAgent(p: { label: string; name?: string; role?: string; company?: string; extra?: string }) {
  const id = uid()
  run('INSERT INTO agents (id, label, name, role, company, extra, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, p.label, p.name?.trim() || DEFAULT_AGENT.name, p.role?.trim() ?? '', p.company ?? '', p.extra ?? '', now())
  emit({ type: 'agent' })
  return getAgent(id)!
}
export function patchAgent(id: string, p: { label?: string; name?: string; role?: string; sellerIds?: string[]; company?: string; extra?: string; tts?: boolean; ttsVoice?: string; messages?: Partial<AgentMessages>; reaskEnabled?: boolean }) {
  const cur = getAgent(id)
  if (!cur) return undefined
  run('UPDATE agents SET label = ?, name = ?, role = ?, company = ?, extra = ?, tts = ?, tts_voice = ? WHERE id = ?', p.label ?? cur.label, p.name?.trim() || cur.name, p.role?.trim() ?? cur.role, p.company ?? cur.company, p.extra ?? cur.extra, +(p.tts ?? cur.tts), p.ttsVoice ?? cur.ttsVoice, id)
  if (p.messages) {
    const m = { ...cur.messages, ...p.messages }
    // texto igual ao padrão (ou vazio) = usa o padrão
    const own = (k: keyof AgentMessages) => (m[k].trim() && m[k].trim() !== DEFAULT_MESSAGES[k] ? m[k].trim() : '')
    run('UPDATE agents SET msg_confirm = ?, msg_reask = ?, msg_nudge = ?, msg_after = ? WHERE id = ?', own('confirm'), own('reask'), own('nudge'), own('afterConfirm'), id)
  }
  if (p.sellerIds) run('UPDATE agents SET seller_ids = ? WHERE id = ?', JSON.stringify([...new Set(p.sellerIds)]), id)
  if (p.reaskEnabled !== undefined) run('UPDATE agents SET msg_reask_off = ? WHERE id = ?', +!p.reaskEnabled, id)
  emit({ type: 'agent' })
  return getAgent(id)!
}
/** remove o agente; webhooks e leads que apontavam para ele passam a "qualquer agente" */
export function deleteAgent(id: string) {
  run('UPDATE leads SET agent_id = NULL WHERE agent_id = ?', id)
  run('DELETE FROM agents WHERE id = ?', id)
  emit({ type: 'agent' })
}
/** números com agente_id apontando para um agente que não existe mais ficam sem agente (pausados) até alguém escolher outro */
export function ensureInstanceAgents() {
  const orphans = all<{ id: string }>('SELECT id FROM instances WHERE agent_id IS NOT NULL AND agent_id NOT IN (SELECT id FROM agents)')
  if (!orphans.length) return 0
  for (const o of orphans) run('UPDATE instances SET agent_id = NULL WHERE id = ?', o.id)
  logEvent('agent', `${orphans.length} número(s) tinham um agente que foi excluído e ficaram sem agente (pausados).`, { level: 'warn' })
  return orphans.length
}
/* ------------------------------ instancias ------------------------------ */

const toInstance = (r: any): Instance => {
  const sentToday = r.sent_date === today() ? r.sent_today : 0
  const agent = getAgent(r.agent_id)
  const own = json<Partial<AgentConfig>>(r.agent, {})
  return {
    id: r.id,
    label: r.label,
    phone: r.phone,
    status: r.status as InstanceStatus,
    enabled: !!r.enabled,
    priority: r.priority,
    sentToday,
    lastError: r.last_error,
    lastOpenAt: r.last_open_at,
    createdAt: r.created_at,
    agentId: agent?.id ?? null,
    // a chave do numero so vale se ele tem agente; nome, empresa e instrucoes vem do agente
    agent: { enabled: (own.enabled ?? true) && !!agent, name: agent?.name ?? DEFAULT_AGENT.name, role: agent?.role ?? '', company: agent?.company ?? '', extra: agent?.extra ?? '', tts: agent?.tts ?? false, ttsVoice: agent?.ttsVoice ?? 'nova', messages: agent?.messages ?? { ...DEFAULT_MESSAGES }, reaskEnabled: agent?.reaskEnabled ?? true },
    docCounts: agent?.docCounts ?? [0, 0, 0],
    activeConversations: get<{ n: number }>("SELECT COUNT(*) AS n FROM conversations WHERE instance_id = ? AND mode != 'closed' AND imported = 0", r.id)?.n ?? 0,
  }
}
export const listInstances = () => all('SELECT * FROM instances ORDER BY priority, created_at').map(toInstance)
export const getInstance = (id: string) => {
  const r = get('SELECT * FROM instances WHERE id = ?', id)
  return r ? toInstance(r) : undefined
}
/** agentId ausente ou vazio = instância criada sem agente (pausada) até alguém vincular um depois */
export function createInstance(label: string, agentId?: string | null) {
  const id = uid()
  const prio = (get<{ m: number }>('SELECT MAX(priority) AS m FROM instances')?.m ?? 0) + 1
  const agent = getAgent(agentId)
  run('INSERT INTO instances (id, label, priority, agent, agent_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, label, prio, JSON.stringify({ enabled: true }), agent?.id ?? null, now())
  emit({ type: 'instance', instanceId: id })
  emit({ type: 'agent' })
  return getInstance(id)!
}
/** agentId: string troca o agente; agentId: null desvincula (número fica pausado); agentId ausente mantém o atual */
export function patchInstance(id: string, p: { label?: string; enabled?: boolean; priority?: number; agent?: { enabled?: boolean }; agentId?: string | null }) {
  const row = get<{ agent: string; agent_id: string | null }>('SELECT agent, agent_id FROM instances WHERE id = ?', id)
  const cur = getInstance(id)
  if (!row || !cur) return undefined
  const own = json<Partial<AgentConfig>>(row.agent, {})
  const nextAgentId = p.agentId === undefined ? row.agent_id : p.agentId === null ? null : getAgent(p.agentId)?.id ?? row.agent_id
  run(
    'UPDATE instances SET label = ?, enabled = ?, priority = ?, agent = ?, agent_id = ? WHERE id = ?',
    p.label ?? cur.label,
    +(p.enabled ?? cur.enabled),
    p.priority ?? cur.priority,
    JSON.stringify({ enabled: p.agent?.enabled ?? own.enabled ?? true }),
    nextAgentId,
    id,
  )
  emit({ type: 'instance', instanceId: id })
  if (p.agentId !== undefined) emit({ type: 'agent' })
  return getInstance(id)!
}
export function setInstanceStatus(id: string, status: InstanceStatus, o: { phone?: string | null; error?: string | null } = {}) {
  run(
    'UPDATE instances SET status = ?, phone = COALESCE(?, phone), last_error = ?, last_open_at = CASE WHEN ? = \'open\' THEN ? ELSE last_open_at END WHERE id = ?',
    status,
    o.phone ?? null,
    o.error === undefined ? null : o.error,
    status,
    now(),
    id,
  )
  emit({ type: 'instance', instanceId: id })
}
export function bumpSent(id: string) {
  const r = get<{ sent_date: string | null }>('SELECT sent_date FROM instances WHERE id = ?', id)
  if (r?.sent_date === today()) run('UPDATE instances SET sent_today = sent_today + 1 WHERE id = ?', id)
  else run('UPDATE instances SET sent_today = 1, sent_date = ? WHERE id = ?', today(), id)
}
export function deleteInstance(id: string) {
  const hooks = listHooks()
  if (hooks.some((h) => h.instanceIds?.includes(id))) saveHooks(hooks.map((h) => ({ ...h, instanceIds: (h.instanceIds ?? []).filter((x) => x !== id) })))
  run('DELETE FROM instances WHERE id = ?', id)
  emit({ type: 'instance', instanceId: id })
  emit({ type: 'agent' })
}

/* ------------------------------ documentos do agente ------------------------------ */

export const listDocs = (agentId: string): AgentDocMeta[] =>
  all('SELECT id, agent_id, slot, name, LENGTH(content) AS chars, uploaded_by, created_at FROM agent_docs WHERE agent_id = ? ORDER BY slot, created_at', agentId).map((r) => ({
    id: r.id,
    agentId: r.agent_id,
    slot: r.slot as DocSlot,
    name: r.name,
    chars: r.chars,
    uploadedBy: r.uploaded_by,
    createdAt: r.created_at,
  }))
export const docContents = (agentId: string | null) => (agentId ? all<{ slot: number; name: string; content: string }>('SELECT slot, name, content FROM agent_docs WHERE agent_id = ? ORDER BY slot, created_at', agentId) : [])
export const getDocText = (id: string) => get<{ name: string; content: string }>('SELECT name, content FROM agent_docs WHERE id = ?', id)
export function addDoc(agentId: string, slot: DocSlot, name: string, content: string, uploadedBy: string) {
  const id = uid()
  run('INSERT INTO agent_docs (id, agent_id, slot, name, content, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, agentId, slot, name, content, uploadedBy, now())
  emit({ type: 'agent' })
  return id
}
export function deleteDoc(id: string) {
  run('DELETE FROM agent_docs WHERE id = ?', id)
  emit({ type: 'agent' })
}

/* ------------------------------ leads ------------------------------ */

const toLead = (r: any): Lead => ({
  id: r.id,
  phone: r.phone,
  name: r.name,
  cpf: r.cpf,
  data: json<Record<string, unknown>>(r.data, {}),
  status: r.status as LeadStatus,
  source: r.source,
  bitrixId: r.bitrix_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
})
export const getLead = (id: string) => {
  const r = get('SELECT * FROM leads WHERE id = ?', id)
  return r ? toLead(r) : undefined
}
export const leadByPhone = (phone: string) => {
  const r = get('SELECT * FROM leads WHERE phone = ?', phone)
  return r ? toLead(r) : undefined
}
/** cria o lead; se o telefone já existe, devolve o existente (sem duplicar) */
export function createLead(p: { phone: string; name?: string | null; cpf?: string | null; data?: Record<string, unknown>; source?: string }): { lead: Lead; created: boolean } {
  const ex = leadByPhone(p.phone)
  if (ex) return { lead: ex, created: false }
  const id = uid()
  const t = now()
  run('INSERT INTO leads (id, phone, name, cpf, data, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, p.phone, p.name ?? null, p.cpf ?? null, JSON.stringify(p.data ?? {}), p.source ?? 'manual', t, t)
  emit({ type: 'lead' })
  return { lead: getLead(id)!, created: true }
}
export function setLeadStatus(id: string, status: LeadStatus) {
  run('UPDATE leads SET status = ?, updated_at = ? WHERE id = ?', status, now(), id)
  emit({ type: 'lead' })
}
export function patchLead(id: string, p: { name?: string; cpf?: string; data?: Record<string, unknown>; bitrixId?: string }) {
  const l = getLead(id)
  if (!l) return
  run('UPDATE leads SET name = ?, cpf = ?, data = ?, bitrix_id = ?, updated_at = ? WHERE id = ?', p.name ?? l.name, p.cpf ?? l.cpf, JSON.stringify({ ...l.data, ...p.data }), p.bitrixId ?? l.bitrixId, now(), id)
}
export const queuedLeadCount = () => get<{ n: number }>("SELECT COUNT(*) AS n FROM leads WHERE status IN ('new','queued')")?.n ?? 0
export const pendingLeads = (limit = 50) => all<{ id: string }>("SELECT id FROM leads WHERE status = 'new' AND paused = 0 ORDER BY created_at LIMIT ?", limit).map((r) => r.id)
/** parar (paused=1) ou liberar (paused=0) o disparo automático destes leads */
export function setLeadPaused(ids: string[], paused: boolean) {
  for (const id of ids) run('UPDATE leads SET paused = ? WHERE id = ?', paused ? 1 : 0, id)
}
/** leads de um agente (ou de todos) esperando disparo: "queued" e "new", na ordem em que vão sair */
export const waitingLeadIds = (agentId?: string) =>
  all<{ id: string }>(`SELECT id FROM leads WHERE status IN ('queued','new')${agentId ? ' AND agent_id = ?' : ''}`, ...(agentId ? [agentId] : [])).map((r) => r.id)
/** fila de disparo para a lista "Conversas": quem está "Na fila" (queued) e quem aguarda (new), do próximo ao último */
export const queuedLeadList = (limit = 200): QueuedLead[] =>
  all<{ id: string; name: string | null; phone: string; status: LeadStatus; bitrix_id: string | null; paused: number; agent_label: string | null; updated_at: number }>(
    `SELECT l.id, l.name, l.phone, l.status, l.bitrix_id, l.paused, a.label AS agent_label, l.updated_at FROM leads l LEFT JOIN agents a ON a.id = l.agent_id
     WHERE l.status IN ('queued','new') ORDER BY CASE l.status WHEN 'queued' THEN 0 ELSE 1 END, l.updated_at, l.created_at LIMIT ?`,
    limit,
  ).map((r) => ({ id: r.id, name: r.name, phone: r.phone, status: r.status, bitrixId: r.bitrix_id, paused: !!r.paused, agentLabel: r.agent_label, updatedAt: r.updated_at }))
/** lista fictícia de teste: leads (source 'teste') com telefones inexistentes; nada deles vai ao WhatsApp */
const TEST_NAMES = ['Maria Aparecida Souza', 'João Batista Lima', 'Ana Paula Ferreira', 'Carlos Eduardo Alves', 'Fernanda Ribeiro', 'Paulo Henrique Costa', 'Luciana Martins', 'Roberto Carlos Pinto', 'Sandra Regina Dias', 'Antônio Marcos Rocha', 'Patrícia Gomes', 'José Ricardo Nunes', 'Cláudia Teixeira', 'Marcos Vinícius Melo', 'Teresa Cristina Barros']
export function createTestLeads(n: number): string[] {
  const t = now()
  const base = get<{ n: number }>("SELECT COUNT(*) AS n FROM leads WHERE source = 'teste'")?.n ?? 0
  const ids: string[] = []
  for (let i = 0; i < n; i++) {
    const k = base + i + 1
    const id = uid()
    run("INSERT INTO leads (id, phone, name, data, source, created_at, updated_at) VALUES (?, ?, ?, '{}', 'teste', ?, ?)", id, `55000000${String(k).padStart(5, '0')}`, `[TESTE] ${TEST_NAMES[(k - 1) % TEST_NAMES.length]}`, t + i, t + i)
    ids.push(id)
  }
  emit({ type: 'lead' })
  return ids
}
/** apaga toda a lista fictícia (leads, conversas e mensagens de teste) */
export function clearTestLeads(): number {
  const leads = all<{ id: string }>("SELECT id FROM leads WHERE source = 'teste'").map((r) => r.id)
  for (const id of leads) {
    for (const c of all<{ id: string }>('SELECT id FROM conversations WHERE lead_id = ?', id)) {
      run('DELETE FROM events WHERE conversation_id = ?', c.id)
      run('DELETE FROM conversations WHERE id = ?', c.id)
    }
    run('DELETE FROM leads WHERE id = ?', id)
  }
  emit({ type: 'lead' })
  emit({ type: 'agent' })
  return leads.length
}
export const needsHumanCount = () => get<{ n: number }>("SELECT COUNT(*) AS n FROM conversations WHERE mode != 'closed' AND needs_human = 1")?.n ?? 0

/* ------------------------------ conversas ------------------------------ */

const CONV_SELECT = `SELECT c.*, l.name AS lead_name, l.phone AS lead_phone, l.bitrix_id AS bitrix_id, i.label AS instance_label, i.phone AS from_phone, col.name AS assigned_name,
  (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.direction = 'in' AND m.author = 'lead') AS in_count,
  EXISTS (SELECT 1 FROM meetings mt WHERE mt.conversation_id = c.id AND mt.status != 'cancelled') AS has_meeting
  FROM conversations c JOIN leads l ON l.id = c.lead_id LEFT JOIN instances i ON i.id = c.instance_id LEFT JOIN collaborators col ON col.id = c.assigned_to`

const toConv = (r: any): Conversation => ({
  id: r.id,
  score: scoreOf({ stage: r.stage, unanswered: r.unanswered, needsHuman: !!r.needs_human, inCount: r.in_count, lastMessageAt: r.last_message_at, hasMeeting: !!r.has_meeting }, Date.now(), judgmentSettings().score),
  traits: r.triage
    ? { hostility: r.hostility ?? 0, understanding: r.understanding ?? 5, reception: r.reception ?? 5, temperature: r.temperature ?? 5, avgReplySeconds: r.avg_reply_sec ?? null, triage: r.triage as Triage }
    : r.avg_reply_sec != null
      ? { hostility: 0, understanding: 5, reception: 5, temperature: 5, avgReplySeconds: r.avg_reply_sec, triage: 'undecided' }
      : null,
  leadId: r.lead_id,
  leadName: r.lead_name,
  leadPhone: r.lead_phone,
  instanceId: r.instance_id,
  instanceLabel: r.instance_label,
  fromPhone: r.from_phone,
  mode: r.mode as ConvMode,
  stage: r.stage as ConvStage,
  outcome: r.outcome as Outcome | null,
  outcomeKind: r.outcome_kind as OutcomeKind | null,
  outcomeNote: r.outcome_note,
  needsHuman: !!r.needs_human,
  assignedTo: r.assigned_name,
  unread: r.unread,
  unanswered: r.unanswered,
  lastMessageAt: r.last_message_at,
  lastMessagePreview: r.last_message_preview,
  createdAt: r.created_at,
  closedAt: r.closed_at,
  summary: r.summary || '',
  bitrixId: r.bitrix_id ?? null,
  imported: !!r.imported,
})
export const getConversation = (id: string) => {
  const r = get(`${CONV_SELECT} WHERE c.id = ?`, id)
  return r ? toConv(r) : undefined
}
/** campos crus que o fluxo precisa (e a view não expõe) */
export const convRaw = (id: string) => get<{ id: string; lead_id: string; instance_id: string | null; jid: string; lid: string | null; summary: string; next_action_at: number | null; closing_since: number | null; assigned_to: string | null; first_reply_at: number | null }>('SELECT * FROM conversations WHERE id = ?', id)

/**
 * "Veio do Bitrix": a conversa é de prospecção (não foi importada do histórico) ou o contato tem card no Bitrix.
 * Serve para esconder as conversas corporativas/pessoais trazidas do WhatsApp.
 */
const ONLY_BITRIX = '(c.imported = 0 OR l.bitrix_id IS NOT NULL)'

export function listConversations(o: { state: 'running' | 'finished'; limit?: number; instanceId?: string; onlyBitrix?: boolean } = { state: 'running' }) {
  const where = o.state === 'running' ? "c.mode != 'closed'" : "c.mode = 'closed'"
  // em andamento: a prospecção ativa vem antes das conversas importadas do histórico
  const order = o.state === 'running' ? 'c.imported, c.last_message_at DESC' : 'COALESCE(c.closed_at, c.last_message_at) DESC'
  const inst = (o.instanceId ? ' AND c.instance_id = ?' : '') + (o.onlyBitrix ? ` AND ${ONLY_BITRIX}` : '')
  return all(`${CONV_SELECT} WHERE ${where}${inst} ORDER BY ${order} LIMIT ?`, ...(o.instanceId ? [o.instanceId] : []), o.limit ?? 100).map(toConv)
}
/** conversas concluídas ou fracassadas de contatos que vieram do Bitrix (lead criado pelo webhook do Bitrix ou com card no Bitrix) */
export const listBitrixFinished = (limit = 2000) =>
  all(
    `${CONV_SELECT} WHERE c.mode = 'closed' AND c.outcome IN ('success', 'failed') AND (l.source = 'bitrix' OR l.bitrix_id IS NOT NULL) ORDER BY COALESCE(c.closed_at, c.last_message_at) DESC LIMIT ?`,
    limit,
  ).map(toConv)
export const countRunning = (onlyBitrix = false) =>
  get<{ n: number }>(`SELECT COUNT(*) AS n FROM conversations c JOIN leads l ON l.id = c.lead_id WHERE c.mode != 'closed'${onlyBitrix ? ` AND ${ONLY_BITRIX}` : ''}`)?.n ?? 0

const likeEsc = (t: string) => `%${t.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
/**
 * busca nas conversas em andamento. Cada palavra precisa aparecer em algum destes: nome, telefone, ID do card Bitrix,
 * dados do lead (valor, CPF, campos do Bitrix…), resumo ou qualquer mensagem da conversa.
 */
export function searchConversations(q: string, limit = 200, onlyBitrix = false) {
  const terms = [...new Set(q.split(/\s+/).map((t) => t.replace(/^#/, '').trim()).filter(Boolean))].slice(0, 6)
  if (!terms.length) return []
  const cond = terms.map(
    () =>
      "(l.name LIKE ? ESCAPE '\\' OR l.phone LIKE ? ESCAPE '\\' OR l.bitrix_id LIKE ? ESCAPE '\\' OR l.data LIKE ? ESCAPE '\\' OR c.summary LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.text LIKE ? ESCAPE '\\'))",
  )
  const params = terms.flatMap((t) => {
    const like = likeEsc(t)
    const d = t.replace(/\D/g, '')
    return [like, d ? likeEsc(d) : like, like, like, like, like]
  })
  return all(`${CONV_SELECT} WHERE c.mode != 'closed'${onlyBitrix ? ` AND ${ONLY_BITRIX}` : ''} AND ${cond.join(' AND ')} ORDER BY c.imported, c.last_message_at DESC LIMIT ?`, ...params, limit).map(toConv)
}

export function deleteConversation(id: string) {
  run('DELETE FROM conversations WHERE id = ?', id)
  emit({ type: 'conversation', conversationId: id })
}
/** conversas abertas penduradas em instância que caiu ou foi desativada */
export const orphanConversations = () =>
  all<{ id: string; instance_id: string }>(
    "SELECT c.id, c.instance_id FROM conversations c JOIN instances i ON i.id = c.instance_id WHERE c.mode != 'closed' AND c.imported = 0 AND (i.status = 'logged_out' OR i.enabled = 0)",
  )
/** conversa ativa DESTE lead criada pela prospecção (as importadas do histórico do WhatsApp não contam: o contato ainda não foi prospectado) */
export const activeConversationForLead = (leadId: string) => get<{ id: string }>("SELECT id FROM conversations WHERE lead_id = ? AND mode != 'closed' AND imported = 0 LIMIT 1", leadId)?.id

/**
 * Um lead que já existe (mesmo telefone) deve ser prospectado de novo quando o card cai na etapa? Só se ainda NÃO foi prospectado:
 * sem conversa criada pela prospecção, fora da fila e com número válido no WhatsApp. (Contatos do histórico importado entram.)
 */
export function prospectable(leadId: string): { ok: true } | { ok: false; why: string } {
  const l = getLead(leadId)
  if (!l) return { ok: false, why: 'lead não encontrado' }
  if (get("SELECT 1 FROM conversations WHERE lead_id = ? AND imported = 0 LIMIT 1", leadId)) return { ok: false, why: 'esse contato já foi prospectado (existe conversa)' }
  if (l.status === 'queued') return { ok: false, why: 'já está na fila de prospecção' }
  if (l.status === 'invalid') return { ok: false, why: 'o número não tem WhatsApp (marcado como inválido)' }
  if (l.status === 'opted_out') return { ok: false, why: 'o contato pediu para não ser procurado' }
  return { ok: true }
}

/** o que o Bitrix mandou por último para cada webhook (aparece na checagem de prontidão) */
export interface HookStat {
  at: number
  result: string
}
export const hookStats = () => getSetting<Record<string, HookStat>>('hook_stats', {})
export function touchHookStat(hookId: string, result: string) {
  const all = hookStats()
  all[hookId] = { at: Date.now(), result: result.slice(0, 240) }
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', 'hook_stats', JSON.stringify(all))
}
export const lastConversationForLead = (leadId: string) => get<{ id: string }>('SELECT id FROM conversations WHERE lead_id = ? ORDER BY created_at DESC LIMIT 1', leadId)?.id

export function createConversation(p: { leadId: string; instanceId: string | null; jid: string; lid?: string | null }) {
  const id = uid()
  const t = now()
  run('INSERT INTO conversations (id, lead_id, instance_id, jid, lid, last_message_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, p.leadId, p.instanceId, p.jid, p.lid ?? null, t, t)
  emit({ type: 'conversation', conversationId: id })
  return getConversation(id)!
}

type ConvPatch = Partial<{
  instanceId: string | null
  jid: string
  lid: string | null
  mode: ConvMode
  stage: ConvStage
  outcome: Outcome | null
  outcomeKind: OutcomeKind | null
  outcomeNote: string
  needsHuman: boolean
  assignedTo: string | null
  unread: number
  unanswered: number
  nextActionAt: number | null
  closingSince: number | null
  summary: string
  closedAt: number | null
  firstReplyAt: number | null
  hostility: number | null
  understanding: number | null
  reception: number | null
  temperature: number | null
  triage: Triage | null
  avgReplySec: number | null
}>
const COLS: Record<keyof ConvPatch, string> = {
  instanceId: 'instance_id',
  jid: 'jid',
  lid: 'lid',
  mode: 'mode',
  stage: 'stage',
  outcome: 'outcome',
  outcomeKind: 'outcome_kind',
  outcomeNote: 'outcome_note',
  needsHuman: 'needs_human',
  assignedTo: 'assigned_to',
  unread: 'unread',
  unanswered: 'unanswered',
  nextActionAt: 'next_action_at',
  closingSince: 'closing_since',
  summary: 'summary',
  closedAt: 'closed_at',
  firstReplyAt: 'first_reply_at',
  hostility: 'hostility',
  understanding: 'understanding',
  reception: 'reception',
  temperature: 'temperature',
  triage: 'triage',
  avgReplySec: 'avg_reply_sec',
}
export function patchConversation(id: string, p: ConvPatch) {
  const keys = (Object.keys(p) as (keyof ConvPatch)[]).filter((k) => k in COLS)
  if (!keys.length) return getConversation(id)
  run(`UPDATE conversations SET ${keys.map((k) => `${COLS[k]} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => (typeof p[k] === 'boolean' ? +(p[k] as boolean) : (p[k] ?? null))), id)
  emit({ type: 'conversation', conversationId: id })
  return getConversation(id)
}

/** acha a conversa aberta (ou a mais recente) pelo JID do cliente, preferindo a instância que recebeu */
export function findConversation(instanceId: string, jids: string[]) {
  if (!jids.length) return undefined
  const ph = jids.map(() => '?').join(',')
  const r = get<{ id: string }>(
    `SELECT id FROM conversations WHERE (jid IN (${ph}) OR lid IN (${ph})) ORDER BY (instance_id = ?) DESC, (mode != 'closed') DESC, last_message_at DESC LIMIT 1`,
    ...jids,
    ...jids,
    instanceId,
  )
  return r ? getConversation(r.id) : undefined
}

export function rememberLid(lid: string, jid: string) {
  run('INSERT INTO lid_map (lid, jid) VALUES (?, ?) ON CONFLICT(lid) DO UPDATE SET jid = excluded.jid', lid, jid)
}
export const jidForLid = (lid: string) => get<{ jid: string }>('SELECT jid FROM lid_map WHERE lid = ?', lid)?.jid

/* ------------------------------ mensagens ------------------------------ */

/** como achar a mídia de uma mensagem: dados para baixar do WhatsApp (mediaKey/directPath/url) ou arquivo local (áudio TTS) */
export interface MediaDesc {
  type: 'audio' | 'image' | 'sticker'
  mimetype: string
  seconds?: number
  /** arquivo já salvo em data/media */
  file?: string
  url?: string
  directPath?: string
  /** base64 */
  mediaKey?: string
}
const mediaType = (r: any): Message['media'] => (r.media ? (json<Partial<MediaDesc>>(r.media, {}).type ?? null) : null)
const toMsg = (r: any): Message => ({ id: r.id, conversationId: r.conversation_id, direction: r.direction, author: r.author as MessageAuthor, kind: r.kind, media: mediaType(r), text: r.text, status: r.status, ts: r.ts })
export const getMessageMedia = (id: string) => {
  const r = get<{ media: string | null }>('SELECT media FROM messages WHERE id = ?', id)
  return r?.media ? json<MediaDesc | null>(r.media, null) : null
}
export const setMessageMedia = (id: string, media: MediaDesc) => void run('UPDATE messages SET media = ? WHERE id = ?', JSON.stringify(media), id)
export const messageExists = (waId: string) => !!get('SELECT 1 FROM messages WHERE wa_id = ?', waId)
export const listMessages = (conversationId: string, limit = 300): Message[] =>
  all('SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? ORDER BY ts DESC LIMIT ?) ORDER BY ts', conversationId, limit).map(toMsg)

/** o banco guarda só as primeiras N mensagens de cada conversa, em texto compacto (espaços colapsados, truncado) */
export const MAX_STORED_MESSAGES = 20
const MAX_STORED_TEXT = 300
const compactText = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, MAX_STORED_TEXT)
const storedCount = (conversationId: string) => get<{ n: number }>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?', conversationId)?.n ?? 0

export function addMessage(m: { conversationId: string; direction: 'in' | 'out'; author: MessageAuthor; kind?: Message['kind']; text: string; waId?: string | null; ts?: number; media?: MediaDesc | null }) {
  const id = uid()
  const ts = m.ts ?? now()
  // além da 20ª mensagem não grava o texto; o resto (última atividade, não lidas) continua sendo atualizado abaixo
  if (storedCount(m.conversationId) < MAX_STORED_MESSAGES)
    run('INSERT INTO messages (id, conversation_id, direction, author, kind, text, wa_id, ts, media) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, m.conversationId, m.direction, m.author, m.kind ?? 'text', compactText(m.text), m.waId ?? null, ts, m.media ? JSON.stringify(m.media) : null)
  if (m.author !== 'system') {
    const preview = (m.kind && m.kind !== 'text' && !m.text ? `[${m.kind}]` : m.text).replace(/\s+/g, ' ').slice(0, 140)
    run('UPDATE conversations SET last_message_at = ?, last_message_preview = ?, unread = CASE WHEN ? = \'in\' THEN unread + 1 ELSE unread END WHERE id = ?', ts, preview, m.direction, m.conversationId)
  }
  emit({ type: 'message', conversationId: m.conversationId })
  return id
}

/* ------------------------------ histórico do WhatsApp (importação) ------------------------------ */

export interface HistoryChat {
  /** JIDs do contato (telefone e/ou @lid) */
  jids: string[]
  lid: string | null
  name: string | null
  messages: { waId: string; fromMe: boolean; kind: Message['kind']; text: string; ts: number; media?: MediaDesc | null }[]
}

/** o mesmo celular brasileiro com e sem o 9º dígito (o WhatsApp antigo e o cadastro do Bitrix divergem) */
const phoneVariants = (p: string) => {
  const v = [p]
  if (p.startsWith('55')) {
    if (p.length === 12 && /[6-9]/.test(p[4])) v.push(`${p.slice(0, 4)}9${p.slice(4)}`)
    if (p.length === 13 && p[4] === '9') v.push(`${p.slice(0, 4)}${p.slice(5)}`)
  }
  return v
}

/**
 * Traz conversas que o número já tinha antes de ser vinculado. Cada chat vira uma conversa "importada": modo humano
 * (o agente NUNCA responde), fora dos relatórios e do fallback. O contato é ligado ao lead pelo telefone (e ao card do
 * Bitrix, quando o lead tem um); se não existir lead, cria um já como "contatado" para não entrar na fila de prospecção.
 * Pode ser chamada várias vezes com o mesmo chat (o histórico chega em lotes): mensagens repetidas são ignoradas.
 */
export function importChats(instanceId: string, chats: HistoryChat[]) {
  const stat = { conversations: 0, messages: 0, skipped: 0 }
  const touched = new Set<string>()
  db.exec('BEGIN')
  try {
    for (const ch of chats) {
      if (!ch.messages.length) continue
      const pnJid = ch.jids.find((j) => j.endsWith('@s.whatsapp.net')) ?? ch.jids.map((j) => (j.endsWith('@lid') ? jidForLid(j) : undefined)).find(Boolean)
      const phone = normalizePhone(pnJid?.split('@')[0].split(':')[0])
      if (!pnJid || !phone) {
        stat.skipped++
        continue
      }
      const jid = `${phone}@s.whatsapp.net`
      const msgs = [...ch.messages].sort((a, b) => a.ts - b.ts)
      const hasIn = msgs.some((m) => !m.fromMe)

      let lead = phoneVariants(phone).map(leadByPhone).find(Boolean)
      if (!lead) lead = createLead({ phone, name: ch.name, source: 'whatsapp_import' }).lead
      else if (!lead.name && ch.name) patchLead(lead.id, { name: ch.name })
      // quem já conversa com a equipe não pode receber a primeira mensagem fria do agente
      if (lead.status === 'new' || lead.status === 'queued') setLeadStatus(lead.id, hasIn ? 'replied' : 'contacted')

      let convId = findConversation(instanceId, [...ch.jids, jid])?.id
      if (!convId) {
        convId = uid()
        run(
          "INSERT INTO conversations (id, lead_id, instance_id, jid, lid, mode, stage, imported, last_message_at, created_at) VALUES (?, ?, ?, ?, ?, 'human', 'engaged', 1, ?, ?)",
          convId,
          lead.id,
          instanceId,
          jid,
          ch.lid,
          msgs[msgs.length - 1].ts,
          msgs[0].ts,
        )
        stat.conversations++
      }
      const have = new Set(all<{ wa_id: string }>('SELECT wa_id FROM messages WHERE conversation_id = ? AND wa_id IS NOT NULL', convId).map((r) => r.wa_id))
      let last: (typeof msgs)[number] | undefined
      let stored = storedCount(convId)
      for (const m of msgs) {
        if (stored >= MAX_STORED_MESSAGES) break
        if (have.has(m.waId)) continue
        have.add(m.waId)
        stored++
        run(
          'INSERT INTO messages (id, conversation_id, direction, author, kind, text, wa_id, ts, media) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          uid(),
          convId,
          m.fromMe ? 'out' : 'in',
          m.fromMe ? 'human' : 'lead',
          m.kind,
          compactText(m.text),
          m.waId,
          m.ts,
          m.media ? JSON.stringify(m.media) : null,
        )
        stat.messages++
        last = m
      }
      if (last) {
        const preview = (last.kind !== 'text' && !last.text ? `[${last.kind}]` : last.text).replace(/\s+/g, ' ').slice(0, 140)
        run('UPDATE conversations SET last_message_preview = CASE WHEN ? >= last_message_at THEN ? ELSE last_message_preview END, last_message_at = MAX(last_message_at, ?) WHERE id = ?', last.ts, preview, last.ts, convId)
        touched.add(convId)
      }
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  // lotes grandes: um aviso só (o painel recarrega tudo) em vez de um por conversa
  if (touched.size > 40) emit({ type: 'lead' })
  else for (const id of touched) emit({ type: 'conversation', conversationId: id })
  return stat
}

/* ------------------------------ reuniões ------------------------------ */

const MEET_SELECT = `SELECT m.*, l.name AS lead_name, l.phone AS lead_phone, c.name AS assignee_name FROM meetings m LEFT JOIN leads l ON l.id = m.lead_id LEFT JOIN collaborators c ON c.id = m.assignee_id`
const toMeeting = (r: any): Meeting => ({
  id: r.id,
  conversationId: r.conversation_id,
  leadId: r.lead_id,
  leadName: r.lead_name,
  leadPhone: r.lead_phone,
  title: r.title,
  startTs: r.start_ts,
  endTs: r.end_ts,
  assigneeId: r.assignee_id,
  assigneeName: r.assignee_name,
  status: r.status,
  notes: r.notes,
  bitrixEventId: r.bitrix_event_id,
  createdAt: r.created_at,
})
export const getMeeting = (id: string) => {
  const r = get(`${MEET_SELECT} WHERE m.id = ?`, id)
  return r ? toMeeting(r) : undefined
}
export const meetingForConversation = (conversationId: string) => {
  const r = get(`${MEET_SELECT} WHERE m.conversation_id = ? AND m.status != 'cancelled' ORDER BY m.created_at DESC LIMIT 1`, conversationId)
  return r ? toMeeting(r) : undefined
}
export const listMeetings = (from: number, to: number) => all(`${MEET_SELECT} WHERE m.start_ts >= ? AND m.start_ts < ? AND m.status != 'cancelled' ORDER BY m.start_ts`, from, to).map(toMeeting)
export const busyRanges = (from: number, to: number) => all<{ assignee_id: string | null; start_ts: number; end_ts: number }>("SELECT assignee_id, start_ts, end_ts FROM meetings WHERE status = 'scheduled' AND end_ts > ? AND start_ts < ?", from, to)

export function addMeeting(p: { conversationId?: string | null; leadId?: string | null; title: string; startTs: number; endTs: number; assigneeId: string | null; notes?: string }) {
  const id = uid()
  run('INSERT INTO meetings (id, conversation_id, lead_id, title, start_ts, end_ts, assignee_id, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, p.conversationId ?? null, p.leadId ?? null, p.title, p.startTs, p.endTs, p.assigneeId, p.notes ?? '', now())
  emit({ type: 'meeting' })
  return getMeeting(id)!
}
export function patchMeeting(id: string, p: { status?: Meeting['status']; bitrixEventId?: string; assigneeId?: string | null; startTs?: number; endTs?: number; notes?: string }) {
  const m = getMeeting(id)
  if (!m) return undefined
  run('UPDATE meetings SET status = ?, bitrix_event_id = ?, assignee_id = ?, start_ts = ?, end_ts = ?, notes = ? WHERE id = ?', p.status ?? m.status, p.bitrixEventId ?? m.bitrixEventId, p.assigneeId === undefined ? m.assigneeId : p.assigneeId, p.startTs ?? m.startTs, p.endTs ?? m.endTs, p.notes ?? m.notes, id)
  emit({ type: 'meeting' })
  return getMeeting(id)
}

/* ------------------------------ agendador ------------------------------ */

/** conversas abertas, em modo agente, cuja próxima ação (cutucada / desistência) já venceu */
export const dueConversations = (t = now()) => all<{ id: string }>("SELECT id FROM conversations WHERE mode = 'agent' AND next_action_at IS NOT NULL AND next_action_at <= ? LIMIT 100", t).map((r) => r.id)
/** o cliente escreveu e o agente não respondeu (queda no meio do caminho) */
export const unansweredByAgent = () =>
  all<{ id: string }>(
    `SELECT c.id FROM conversations c WHERE c.mode = 'agent' AND c.stage != 'confirming'
     AND (SELECT direction FROM messages m WHERE m.conversation_id = c.id AND m.author != 'system' ORDER BY ts DESC LIMIT 1) = 'in'
     AND c.last_message_at > ? AND c.last_message_at < ?`,
    now() - 6 * 3600_000,
    now() - 90_000,
  ).map((r) => r.id)
