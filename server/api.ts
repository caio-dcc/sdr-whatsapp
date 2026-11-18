import express, { Router } from 'express'
import { z } from 'zod'
import type { AllSettings, ConversationDetail, DashboardData, DocSlot, HookPlaybook, HookTestResult, LeadHook, LlmSettingsView, ManualKind, ManualTone, Provider } from '@shared/types'
import { MANUAL_KINDS, MANUAL_TONES, PROVIDERS, TTS_VOICES } from '@shared/types'
import { COOKIE, loginAllowed, loginFailed, meOf, requireAuth, requirePerm, resolveKey } from './auth'
import * as bx from './bitrix'
import { importCard, isBitrixEvent, leadFromBitrixEvent } from './bitrixIntake'
import { ALLOWED_ORIGINS, PUBLIC_URL } from './config'
import { buildAgentsOverview, buildDossier } from './agent/dossier'
import { listModels } from './agent/llm'
import { emptyState, playgroundOpening, playgroundPrompt, playgroundReply } from './agent/sandbox'
import { respond, sendHuman, sendHumanVoice, setMode } from './flows/converse'
import { enqueueLead, pickInstance, pickupPending } from './flows/outbound'
import { finishConversation, summarize } from './flows/outcome'
import { ARGUMENTS, analyzeConversation, guideAgent } from './flows/guide'
import { buildAgentQueue, newLeadIds } from './agent/queue'
import { listStageCards, startDispatch, startTestDispatch, stopDispatch } from './dispatch'
import { bookMeetingInBitrix } from './flows/bookMeeting'
import { brTs } from './flows/schedule'
import { buildInsights } from './insights'
import { paymentSettings } from './payments'
import { readiness } from './readiness'
import { completeSetup, setupStatus } from './setup'
import { mergeJudgment } from '@shared/judgment'
import { buildReport } from './reports'
import * as repo from './repo'
import { all } from './db'
import { clip, errMsg, findCpfs, normalizePhone, token, uid, validCpf } from './util'
import * as wa from './whatsapp/manager'
import { fileOf } from './whatsapp/media'
import { MAX_VOICE_BYTES, toVoice } from './whatsapp/voice'

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}
const bad = (m: string) => new HttpError(400, m)
const notFound = (m = 'Não encontrado.') => new HttpError(404, m)

export function originAllowed(origin: string | undefined) {
  if (!origin) return true
  try {
    const u = new URL(origin)
    return ['localhost', '127.0.0.1'].includes(u.hostname) || ALLOWED_ORIGINS.includes(origin) || ALLOWED_ORIGINS.includes(u.host)
  } catch {
    return false
  }
}

/** garante que exista ao menos o webhook principal */
export const ensureHooks = () => repo.listHooks()
const hookUrl = (tk: string) => `${PUBLIC_URL}/webhook/leads/${tk}`
const hooksView = (): LeadHook[] => repo.listHooks().map((h) => ({ id: h.id, name: h.name, enabled: h.enabled, prospectStageId: h.prospectStageId, destination: h.destination, instanceIds: h.instanceIds ?? [], cardFields: h.cardFields ?? [], playbook: h.playbook ?? null, url: hookUrl(h.token) }))

/* ------------------------------ leads: entrada tolerante ------------------------------ */

interface LeadIn {
  phone: string
  name: string | null
  cpf: string | null
  data: Record<string, unknown>
}
const PHONE_KEYS = ['phone', 'telefone', 'whatsapp', 'celular', 'numero', 'número', 'fone', 'tel']
const NAME_KEYS = ['name', 'nome', 'cliente', 'full_name']
const CPF_KEYS = ['cpf', 'documento']

const pick = (o: Record<string, unknown>, keys: string[]) => {
  for (const k of Object.keys(o)) if (keys.includes(k.toLowerCase())) return o[k]
  return undefined
}

function fromObject(o: Record<string, unknown>): LeadIn | null {
  const raw = pick(o, PHONE_KEYS)
  const phone = normalizePhone(Array.isArray(raw) ? (raw[0] as any)?.VALUE ?? raw[0] : typeof raw === 'object' && raw ? (raw as any).VALUE : raw)
  if (!phone) return null
  const name = pick(o, NAME_KEYS)
  const cpf = validCpf(pick(o, CPF_KEYS))
  const data: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) if (typeof v === 'string' && v && !PHONE_KEYS.includes(k.toLowerCase()) && !NAME_KEYS.includes(k.toLowerCase()) && !CPF_KEYS.includes(k.toLowerCase())) data[k.slice(0, 40)] = clip(v, 200)
  return { phone, name: typeof name === 'string' && name.trim() ? name.trim() : null, cpf, data }
}

function fromLine(line: string): LeadIn | null {
  const parts = line.split(/[;,\t]/).map((s) => s.trim()).filter(Boolean)
  let phone: string | null = null
  let cpf: string | null = null
  const names: string[] = []
  for (const p of parts) {
    const asCpf = findCpfs(p)[0]
    if (asCpf && !cpf) cpf = asCpf
    else if (!phone && normalizePhone(p)) phone = normalizePhone(p)
    else if (/[a-zA-ZÀ-ÿ]/.test(p)) names.push(p)
  }
  return phone ? { phone, name: names[0] ?? null, cpf, data: {} } : null
}

export function parseLeads(body: unknown): { leads: LeadIn[]; rejected: number } {
  const items: unknown[] = []
  const walk = (b: unknown) => {
    if (Array.isArray(b)) return void b.forEach(walk)
    if (b && typeof b === 'object') {
      const o = b as Record<string, unknown>
      if (Array.isArray(o.leads)) return void o.leads.forEach(walk)
      if (typeof o.text === 'string') return void o.text.split(/\r?\n/).forEach((l) => l.trim() && items.push(l))
      items.push(o)
    } else if (typeof b === 'string') b.split(/\r?\n/).forEach((l) => l.trim() && items.push(l))
  }
  walk(body)
  const leads: LeadIn[] = []
  let rejected = 0
  for (const it of items) {
    const l = typeof it === 'string' ? fromLine(it) : fromObject(it as Record<string, unknown>)
    if (l) leads.push(l)
    else rejected++
  }
  return { leads, rejected }
}

/** agentId: fixo, ou uma função chamada a cada lead novo (agente pedido na requisição, se houver) */
export function ingestLeads(body: unknown, source: string, hookId?: string, agentId?: string | null | (() => string | null)) {
  const { leads, rejected } = parseLeads(body)
  let created = 0
  let duplicated = 0
  for (const l of leads) {
    const r = repo.createLead({ phone: l.phone, name: l.name, cpf: l.cpf, data: { ...l.data, ...repo.playbookData(hookId) }, source })
    if (r.created) {
      created++
      if (hookId) repo.setLeadHook(r.lead.id, hookId)
      const agent = typeof agentId === 'function' ? agentId() : agentId
      if (agent) repo.setLeadAgent(r.lead.id, agent)
      enqueueLead(r.lead.id)
    } else duplicated++
  }
  pickupPending()
  return { received: leads.length + rejected, created, duplicated, rejected }
}

/* ------------------------------ roteador ------------------------------ */

export const api = Router()
api.use(express.json({ limit: '3mb' }))

api.get('/health', (_req, res) => void res.json({ ok: true }))

api.post('/auth/login', (req, res) => {
  const key = String(req.body?.key ?? '').trim()
  const me = resolveKey(key)
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(key || 'admin')}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`)
  res.json(me)
})
api.post('/auth/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`)
  res.json({ ok: true })
})
api.get('/auth/me', (req, res) => {
  const me = meOf(req)
  res.json(me)
})

api.use(requireAuth)
const admin = requirePerm('admin')
const takeover = requirePerm('takeover')
const upload = requirePerm('upload')
const reports = requirePerm('reports')

/* ------------------------------ dashboard ------------------------------ */

api.get('/dashboard', (_req, res) => {
  const data: DashboardData = {
    instances: wa.viewAll(),
    running: repo.listConversations({ state: 'running', limit: 150 }),
    runningTotal: repo.countRunning(),
    runningBitrixTotal: repo.countRunning(true),
    finished: repo.listConversations({ state: 'finished', limit: 100 }),
    needsHuman: repo.needsHumanCount(),
    queuedLeads: repo.queuedLeadCount(),
    queue: repo.queuedLeadList(),
  }
  res.json(data)
})

/** busca nas conversas em andamento: palavra-chave (mensagens, nome, telefone), valor/dados do lead ou ID do card Bitrix */
api.get('/conversations', (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 120)
  const onlyBitrix = req.query.bitrix === '1' // ignora conversas de números que não vieram do Bitrix
  res.json(q ? repo.searchConversations(q, 200, onlyBitrix) : repo.listConversations({ state: 'running', limit: 150, onlyBitrix }))
})

api.get('/conversations/:id', (req, res) => {
  const conv = repo.getConversation(String(req.params.id))
  if (!conv) throw notFound('Conversa não encontrada.')
  const lead = repo.getLead(conv.leadId)!
  const detail: ConversationDetail = { ...conv, messages: repo.listMessages(conv.id), lead: { ...lead, cpf: lead.cpf ? `***.***.***-${lead.cpf.slice(9)}` : null }, meeting: repo.meetingForConversation(conv.id) ?? null }
  res.json(detail)
})
/** áudio/imagem/figurinha de uma mensagem (baixa do WhatsApp na 1ª vez e guarda em disco) */
api.get('/messages/:id/media', async (req, res) => {
  let m
  try {
    m = await fileOf(String(req.params.id))
  } catch (e) {
    repo.logEvent('api_error', errMsg(e), { level: 'error' })
    throw new HttpError(404, 'Este arquivo não está mais disponível.')
  }
  if (!m) throw notFound('Esta mensagem não tem mídia.')
  res.setHeader('Content-Type', m.mimetype)
  res.setHeader('Cache-Control', 'private, max-age=86400')
  res.sendFile(m.file, { dotfiles: 'allow' })
})
api.post('/conversations/:id/read', (req, res) => {
  repo.patchConversation(String(req.params.id), { unread: 0 })
  res.json({ ok: true })
})
api.get('/conversations/:id/summary', async (req, res) => {
  const id = String(req.params.id)
  const conv = repo.getConversation(id)
  if (!conv) throw notFound('Conversa não encontrada.')
  let text = conv.summary
  if (!text) {
    text = await summarize(id)
    if (text) repo.patchConversation(id, { summary: text })
  }
  res.json({ summary: text || '' })
})
api.post('/conversations/:id/summarize', async (req, res) => {
  const id = String(req.params.id)
  const conv = repo.getConversation(id)
  if (!conv) throw notFound('Conversa não encontrada.')
  const text = await summarize(id)
  if (text) repo.patchConversation(id, { summary: text })
  res.json({ summary: text || '' })
})
/** botão "Agendar reunião no Bitrix": a IA lê a conversa (ou usa o horário informado, AAAA-MM-DDTHH:mm de Brasília), agenda no calendário de um vendedor sorteado e o avisa */
api.post('/conversations/:id/book-meeting', takeover, async (req, res) => {
  const b = z.object({ inicio: z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/).optional() }).parse(req.body ?? {})
  try {
    res.json(await bookMeetingInBitrix(String(req.params.id), { startTs: b.inicio ? brTs(b.inicio.slice(0, 10), b.inicio.slice(11, 16)) : undefined, by: req.me!.name }))
  } catch (e) {
    repo.logEvent('api_error', errMsg(e), { level: 'error' })
    throw bad('Não foi possível agendar a reunião. Tente novamente.')
  }
})
/** vendedores ativos (para escolher no agente quem recebe as reuniões) */
api.get('/sellers', (_req, res) => void res.json(repo.sellers().map((s) => ({ id: s.id, name: s.name, hasBitrixUser: !!s.bitrixUserId }))))
api.post('/conversations/:id/takeover', takeover, (req, res) => {
  const out = setMode(String(req.params.id), 'human', { id: req.me!.id, name: req.me!.name })
  if (!out) throw notFound()
  res.json(out)
})
api.post('/conversations/:id/release', takeover, (req, res) => {
  const out = setMode(String(req.params.id), 'agent', { id: req.me!.id, name: req.me!.name })
  if (!out) throw notFound()
  res.json(out)
})
api.post('/conversations/:id/messages', takeover, async (req, res) => {
  const text = String(req.body?.text ?? '').trim()
  if (!text) throw bad('Digite a mensagem.')
  if (text.length > 4000) throw bad('Mensagem muito longa.')
  try {
    await sendHuman(String(req.params.id), text, { id: req.me!.id, name: req.me!.name })
  } catch (e) {
    repo.logEvent('api_error', errMsg(e), { level: 'error' })
    throw new HttpError(502, 'Não foi possível enviar a mensagem. Tente novamente.')
  }
  res.json({ ok: true })
})
/** mensagem de voz do atendente: o navegador manda o áudio gravado (corpo bruto) e o servidor converte para ogg/opus */
api.post('/conversations/:id/audio', takeover, express.raw({ type: () => true, limit: MAX_VOICE_BYTES }), async (req, res) => {
  const body = req.body as Buffer
  if (!Buffer.isBuffer(body) || body.length < 200) throw bad('Áudio vazio. Grave de novo.')
  try {
    const { audio, seconds } = await toVoice(body)
    await sendHumanVoice(String(req.params.id), audio, seconds, { id: req.me!.id, name: req.me!.name })
  } catch (e) {
    repo.logEvent('api_error', errMsg(e), { level: 'error' })
    throw new HttpError(502, 'Não foi possível enviar o áudio. Tente novamente.')
  }
  res.json({ ok: true })
})
api.post('/conversations/:id/close', takeover, async (req, res) => {
  const b = z.object({ outcome: z.enum(['success', 'failed']), note: z.string().max(400).optional() }).parse(req.body)
  await finishConversation(String(req.params.id), b.outcome, b.outcome === 'success' ? 'other' : 'declined', b.note ?? `Marcada por ${req.me!.name}`)
  res.json({ ok: true })
})
api.delete('/conversations/:id', takeover, (req, res) => {
  const id = String(req.params.id)
  if (!repo.getConversation(id)) throw notFound('Conversa não encontrada.')
  repo.deleteConversation(id)
  repo.logEvent('conversation_deleted', `Conversa removida por ${req.me!.name}.`)
  res.json({ ok: true })
})
api.post('/conversations/:id/nudge-agent', takeover, (req, res) => {
  void respond(String(req.params.id))
  res.json({ ok: true })
})

/* ------------------------------ instâncias ------------------------------ */

api.get('/instances', (_req, res) => void res.json(wa.viewAll()))

api.post('/instances', admin, (req, res) => {
  const label = String(req.body?.label ?? '').trim()
  if (!label) throw bad('Dê um nome para a conexão.')
  const agentId = String(req.body?.agentId ?? '')
  if (!agentId) throw bad('Escolha o agente que vai atender este número.')
  if (!repo.getAgent(agentId)) throw bad('Agente não encontrado.')
  const inst = repo.createInstance(label.slice(0, 60), agentId)
  void wa.connect(inst.id)
  res.json(wa.view(inst))
})

api.patch('/instances/:id', (req, res) => {
  const id = String(req.params.id)
  const b = z.object({ label: z.string().min(1).max(60).optional(), enabled: z.boolean().optional(), priority: z.number().int().min(1).max(999).optional(), agent: z.object({ enabled: z.boolean().optional() }).optional(), agentId: z.string().min(1).max(40).optional() }).parse(req.body)
  const needsAdmin = b.label !== undefined || b.enabled !== undefined || b.priority !== undefined || b.agent?.enabled !== undefined || b.agentId !== undefined
  const me = req.me!
  if (needsAdmin && !me.admin) throw new HttpError(403, 'Somente administradores alteram a conexão.')
  if (b.agentId && !repo.getAgent(b.agentId)) throw bad('Agente não encontrado.')
  const out = repo.patchInstance(id, b)
  if (!out) throw notFound()
  if (b.enabled === false) void wa.disconnect(id)
  if (b.enabled === true && out.status !== 'logged_out') void wa.connect(id)
  res.json(wa.view(out))
})

api.delete('/instances/:id', admin, async (req, res) => {
  const id = String(req.params.id)
  await wa.destroy(id)
  repo.deleteInstance(id)
  res.json({ ok: true })
})
api.post('/instances/:id/connect', admin, async (req, res) => {
  const id = String(req.params.id)
  if (!repo.getInstance(id)) throw notFound()
  // reconectar depois de logout: apaga o estado "logged_out" para permitir novo QR
  repo.setInstanceStatus(id, 'disconnected', { error: null })
  void wa.connect(id)
  res.json({ ok: true })
})
api.post('/instances/:id/disconnect', admin, async (req, res) => {
  await wa.disconnect(String(req.params.id), { logout: req.body?.logout === true })
  res.json({ ok: true })
})
api.post('/instances/:id/pair', admin, async (req, res) => {
  try {
    res.json({ code: await wa.pairingCode(String(req.params.id), String(req.body?.phone ?? '')) })
  } catch (e) {
    repo.logEvent('api_error', errMsg(e), { level: 'error' })
    throw bad('Não foi possível gerar o código. Confira o número e tente de novo.')
  }
})

/* agentes: identidade, instruções e documentos de treinamento (3 entradas). Um agente atende vários números */
const trainer = (req: express.Request) => {
  if (!(req.me!.admin || req.me!.canUploadDocs)) throw new HttpError(403, 'Você não tem permissão para treinar o agente.')
}
api.get('/agents', (_req, res) => void res.json(repo.listAgents()))
api.get('/agents/overview', (_req, res) => void res.json(buildAgentsOverview()))
api.post('/agents', admin, (req, res) => {
  const b = z.object({ label: z.string().min(1).max(60), name: z.string().max(60).optional(), role: z.string().max(60).optional(), company: z.string().max(120).optional() }).parse(req.body)
  res.json(repo.createAgent(b))
})
api.patch('/agents/:id', (req, res) => {
  trainer(req)
  const b = z.object({ label: z.string().min(1).max(60).optional(), name: z.string().max(60).optional(), role: z.string().max(60).optional(), sellerIds: z.array(z.string().max(40)).max(50).optional(), company: z.string().max(120).optional(), extra: z.string().max(6000).optional(), tts: z.boolean().optional(), ttsVoice: z.enum(TTS_VOICES.map((v) => v.value) as [string, ...string[]]).optional(), messages: z.object({ confirm: z.string().max(800), reask: z.string().max(800), nudge: z.string().max(800), afterConfirm: z.string().max(1200) }).partial().optional(), reaskEnabled: z.boolean().optional() }).parse(req.body)
  const out = repo.patchAgent(String(req.params.id), b)
  if (!out) throw notFound('Agente não encontrado.')
  res.json(out)
})
/* dossiê do agente (identidade, números, webhooks, documentos, desempenho e comportamento) */
api.get('/agents/:id/dossier', (req, res) => {
  const d = buildDossier(String(req.params.id))
  if (!d) throw notFound('Agente não encontrado.')
  res.json(d)
})

/* fila de disparos do agente: acompanhamento e botão "Disparar fila" (coloca os leads novos dele na fila agora) */
api.get('/agents/:id/queue', (req, res) => {
  const id = String(req.params.id)
  if (!repo.getAgent(id)) throw notFound('Agente não encontrado.')
  res.json(buildAgentQueue(id))
})
api.post('/agents/:id/queue/start', takeover, (req, res) => {
  const id = String(req.params.id)
  const agent = repo.getAgent(id)
  if (!agent) throw notFound('Agente não encontrado.')
  const ids = newLeadIds(id)
  repo.setLeadPaused(ids, false)
  for (const leadId of ids) enqueueLead(leadId)
  repo.logEvent('first_contact', `Fila do agente “${agent.label}” disparada pela equipe: ${ids.length} lead(s) enfileirado(s).`)
  res.json({ started: ids.length, queue: buildAgentQueue(id) })
})

/* lista de disparos: cards de uma etapa de um funil do Bitrix, prospectados em ordem pelo agente escolhido */
api.get('/dispatch/pipelines', takeover, async (_req, res) => {
  try {
    const [deal, lead] = await Promise.all([bx.listPipelines('deal'), bx.listPipelines('lead')])
    res.json({ deal, lead })
  } catch (e) {
    bitrixGuard(e)
  }
})
api.get('/dispatch/cards', takeover, async (req, res) => {
  const b = z.object({ entity: z.enum(['deal', 'lead']), pipeline: z.string().max(20).default('0'), stage: z.string().min(1).max(40) }).parse(req.query)
  try {
    res.json(await listStageCards(b.entity, b.pipeline, b.stage))
  } catch (e) {
    bitrixGuard(e)
  }
})
api.post('/dispatch/start', takeover, (req, res) => {
  const b = z.object({ agentId: z.string().min(1), refs: z.array(z.string().max(30)).min(1).max(150) }).parse(req.body)
  try {
    res.json({ accepted: startDispatch(b.refs, b.agentId) })
  } catch (e) {
    repo.logEvent('api_error', errMsg(e), { level: 'error' })
    throw bad('Não foi possível iniciar os disparos. Tente novamente.')
  }
})

/** lista fictícia para testar a fila, o botão de parar e as conversas, sem enviar nada ao WhatsApp */
api.post('/dispatch/test', takeover, (req, res) => {
  const b = z.object({ agentId: z.string().min(1), count: z.number().int().min(1).max(30).default(5) }).parse(req.body)
  try {
    res.json({ created: startTestDispatch(b.agentId, b.count) })
  } catch (e) {
    repo.logEvent('api_error', errMsg(e), { level: 'error' })
    throw bad('Não foi possível criar a lista de teste. Tente novamente.')
  }
})
api.delete('/dispatch/test', takeover, (_req, res) => {
  res.json({ removed: repo.clearTestLeads() }) // quem estava na fila em memória é ignorado (o lead não existe mais)
})
/** botão "Parar disparos": tira da fila os contatos que ainda não receberam a 1ª mensagem (sem agentId = todos os agentes) */
api.post('/dispatch/stop', takeover, (req, res) => {
  const b = z.object({ agentId: z.string().min(1).optional() }).parse(req.body ?? {})
  res.json({ stopped: stopDispatch(b.agentId) })
})

/*
 * playground: conversa de teste com o agente, SEM WhatsApp e sem gravar nada (cliente fictício; consulta paga, Bitrix e pagamento são simulados).
 * Gasta tokens da IA, então exige a permissão de assumir conversas. O estado das ferramentas volta ao navegador e é reenviado a cada pedido.
 */
const playgroundBody = z.object({
  scenario: z.object({
    name: z.string().max(80).default(''),
    kind: z.enum(MANUAL_KINDS.map((k) => k.value) as [string, ...string[]]),
    tone: z.enum(MANUAL_TONES.map((t) => t.value) as [string, ...string[]]),
    company: z.string().max(120).default(''),
    instruction: z.string().max(3000).default(''),
    opening: z.string().max(800).default(''),
    confirm: z.boolean().default(false),
    vars: z.object({ empresa: z.string().max(120).default(''), audiencia: z.string().max(40).default(''), responsavel: z.string().max(80).default('') }).default({ empresa: '', audiencia: '', responsavel: '' }),
    card: z.record(z.string().max(120), z.string().max(1500)).default({}),
    agentName: z.string().max(60).optional(),
    agentCompany: z.string().max(120).optional(),
    agentExtra: z.string().max(6000).optional(),
  }),
  history: z.array(z.object({ who: z.enum(['lead', 'agent']), text: z.string().max(4000) })).max(80).default([]),
  state: z
    .object({ stage: z.enum(['confirming', 'engaged', 'closing']), closingSince: z.number().nullable(), name: z.string().max(120).nullable(), cpf: z.string().max(20).nullable(), data: z.record(z.string().max(60), z.unknown()) })
    .default(emptyState()),
  /** orientação da equipe ("Orientar a IA"): o agente escreve ao cliente com as próprias palavras */
  instruction: z.string().max(1500).optional(),
})
const playground = (req: express.Request) => {
  const agent = repo.getAgent(String(req.params.id))
  if (!agent) throw notFound('Agente não encontrado.')
  const b = playgroundBody.parse(req.body)
  // como na Prospecção manual: instrução vazia = a padrão da finalidade
  const instruction = b.scenario.instruction.trim() || MANUAL_KINDS.find((k) => k.value === b.scenario.kind)!.instruction
  return { agent, ...b, scenario: { ...b.scenario, kind: b.scenario.kind as ManualKind, tone: b.scenario.tone as ManualTone, instruction } }
}
/** erros do playground (sem chave de IA, modelo fora do ar…) chegam à tela com a mensagem, não como "erro interno" */
const shown = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn()
  } catch (e) {
    throw new HttpError(422, errMsg(e))
  }
}
api.post('/agents/:id/playground/opening', takeover, async (req, res) => {
  const p = playground(req)
  res.json(await shown(() => playgroundOpening(p.agent, p.scenario)))
})
api.post('/agents/:id/playground/reply', takeover, async (req, res) => {
  const p = playground(req)
  if (!p.history.length && !p.instruction?.trim()) throw bad('Escreva a fala do cliente (ou uma orientação) para o agente responder.')
  res.json(await shown(() => playgroundReply(p.agent, p.scenario, p.history, p.state, p.instruction)))
})
api.post('/agents/:id/playground/prompt', takeover, async (req, res) => {
  const p = playground(req)
  res.json(await shown(() => playgroundPrompt(p.agent, p.scenario, p.history, p.state)))
})
/** números de teste liberados da trava de "conversa ativa" (já normalizados, com 55) */
const TEST_PHONES = new Set(['5521974026883', '5521959030061'])
/* prospecção manual: a equipe escolhe número, agente, empresa, finalidade, tom e instrução; entra na fila normal */
api.post('/prospect', takeover, (req, res) => {
  const b = z
    .object({
      phone: z.string().min(8).max(30),
      name: z.string().max(80).optional(),
      agentId: z.string().min(1),
      company: z.string().max(120).optional(),
      kind: z.enum(MANUAL_KINDS.map((k) => k.value) as [string, ...string[]]),
      tone: z.enum(MANUAL_TONES.map((t) => t.value) as [string, ...string[]]),
      instruction: z.string().max(3000).optional(),
      opening: z.string().max(800).optional(),
      confirm: z.boolean().optional(),
      /** dados da abertura padrão (formulário): empresa do processo, data da audiência, advogado responsável */
      vars: z.object({ empresa: z.string().max(120).optional(), audiencia: z.string().max(40).optional(), responsavel: z.string().max(80).optional() }).optional(),
      /** card importado do Bitrix: informações (campo → valor) e referência (deal:123) */
      card: z.record(z.string().max(120), z.string().max(500)).optional(),
      bitrixRef: z.string().max(40).optional(),
    })
    .parse(req.body)
  const startedAt = Date.now()
  const phone = normalizePhone(b.phone)
  if (!phone) throw bad('Número inválido. Use DDD + número (ex.: 41 99999-0000).')
  const agent = repo.getAgent(b.agentId)
  if (!agent) throw notFound('Agente não encontrado.')
  if (!agent.instanceIds.length) throw bad(`O agente “${agent.label}” não tem nenhum número. Vincule um número a ele em Conexões de WhatsApp (ou escolha outro agente).`)
  const manual = { kind: b.kind, tone: b.tone, company: b.company?.trim() ?? '', instruction: b.instruction?.trim() || MANUAL_KINDS.find((k) => k.value === b.kind)!.instruction, opening: b.opening?.trim() || undefined, confirm: b.confirm || undefined, vars: Object.fromEntries(Object.entries(b.vars ?? {}).map(([k, v]) => [k, v?.trim()]).filter(([, v]) => v)) }
  const extra = b.card && Object.keys(b.card).length ? { card: b.card } : {}
  // CPF vindo do card: já é "informado" para a consulta de processos desta conversa
  const cpfKey = Object.keys(b.card ?? {}).find((k) => /^cpf/i.test(k.trim()))
  const cardCpf = cpfKey ? validCpf(b.card![cpfKey]) : null
  const r = repo.createLead({ phone, name: b.name?.trim() || null, cpf: cardCpf, data: { manual, ...extra }, source: 'manual' })
  if (!r.created) {
    const active = repo.activeConversationForLead(r.lead.id)
    // número de testes do Caio: pode ser prospectado quantas vezes quiser (encerra a conversa anterior)
    if (active && TEST_PHONES.has(phone)) repo.patchConversation(active, { mode: 'closed', closedAt: Date.now(), nextActionAt: null, needsHuman: false, closingSince: null })
    else if (active) throw new HttpError(409, 'Já existe uma conversa ativa com este número.')
    repo.patchLead(r.lead.id, { name: b.name?.trim() || undefined, data: { manual, ...extra } })
  }
  if (b.bitrixRef && /^(deal|lead):\d+$/.test(b.bitrixRef)) repo.patchLead(r.lead.id, { bitrixId: b.bitrixRef })
  repo.setLeadAgent(r.lead.id, agent.id)
  repo.setLeadStatus(r.lead.id, 'new')
  repo.logEvent('first_contact', `Prospecção manual (${manual.kind}) de ${r.lead.name ?? phone} pelo agente “${agent.label}”.`)
  enqueueLead(r.lead.id)
  pickupPending()
  res.json({ ok: true, leadId: r.lead.id, created: r.created, startedAt })
})
/** acompanha a prospecção manual: a conversa só existe depois que o contato sai (fila, horário comercial, número livre) */
api.get('/prospect/:leadId', takeover, (req, res) => {
  const leadId = String(req.params.leadId)
  const lead = repo.getLead(leadId)
  if (!lead) throw notFound('Lead não encontrado.')
  // só conta a conversa criada por esta prospecção (o lead pode ter conversas antigas/importadas, já fechadas)
  const since = Number(req.query.since) || 0
  const conv = all<{ id: string }>('SELECT id FROM conversations WHERE lead_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1', leadId, since)[0]
  // andamento: o que o sistema fez desde o clique (fila, número escolhido, abertura da IA, avisos e erros)
  const progress = all<{ ts: number; level: string; text: string }>("SELECT ts, level, text FROM events WHERE ts >= ? AND type IN ('first_contact','fallback','agent_error','whatsapp','agent_timing') ORDER BY ts DESC LIMIT 6", since).reverse()
  res.json({ status: lead.status, conversationId: conv?.id ?? null, progress })
})
api.post('/bitrix/card', takeover, async (req, res) => {
  const b = z.object({ entity: z.enum(['deal', 'lead']), id: z.string().regex(/^\d{1,12}$/, 'Informe só o número do card.') }).parse(req.body)
  try {
    res.json(await importCard(b.entity, b.id))
  } catch (e) {
    bitrixGuard(e)
  }
})
api.get('/guide/arguments', takeover, (_req, res) => void res.json(Object.entries(ARGUMENTS).map(([id, a]) => ({ id, label: a.label, hint: a.hint }))))
/** a equipe orienta o agente (não envia mensagem): ele escreve ao cliente com as próprias palavras, no tom escolhido */
api.post('/conversations/:id/guide', takeover, async (req, res) => {
  const b = z.object({ text: z.string().max(1500).optional(), argument: z.string().max(40).optional(), tone: z.string().max(20).default('cordial') }).parse(req.body)
  if (!b.text?.trim() && !b.argument) throw bad('Escreva a orientação ou escolha um argumento.')
  if (b.argument && !ARGUMENTS[b.argument]) throw bad('Argumento desconhecido.')
  const conv = repo.getConversation(String(req.params.id))
  if (!conv) throw notFound('Conversa não encontrada.')
  if (conv.mode !== 'agent') throw new HttpError(409, 'O agente não está atendendo esta conversa (assumida por humano ou encerrada). Devolva-a ao agente para orientá-lo.')
  void guideAgent(conv.id, b)
  res.json({ ok: true })
})
api.post('/conversations/:id/analysis', takeover, async (req, res) => {
  if (!repo.getConversation(String(req.params.id))) throw notFound('Conversa não encontrada.')
  res.json(await analyzeConversation(String(req.params.id)))
})
/** ?cascade=1: exclui também os números (conexões) do agente; as conversas já feitas ficam no histórico, sem número */
api.delete('/agents/:id', admin, async (req, res) => {
  const a = repo.getAgent(String(req.params.id))
  if (!a) throw notFound('Agente não encontrado.')
  const cascade = req.query.cascade === '1'
  if (a.instanceIds.length && !cascade) throw bad(`Este agente ainda atende ${a.instanceIds.length} número(s). Passe os números para outro agente antes de excluir, ou exclua em cascata.`)
  stopDispatch(a.id) // tira da fila os disparos pendentes dele
  for (const id of a.instanceIds) {
    await wa.destroy(id).catch(() => undefined)
    repo.deleteInstance(id)
  }
  repo.deleteAgent(a.id)
  res.json({ ok: true, instancesDeleted: a.instanceIds.length })
})
/** webhooks (funil/etapa) atendidos pelos números do agente; a escolha dos números fica em Configurações → Bitrix24 */
api.get('/agents/:id/hooks', (req, res) => {
  if (!repo.getAgent(String(req.params.id))) throw notFound('Agente não encontrado.')
  res.json(repo.hooksOfAgent(String(req.params.id)))
})
api.put('/agents/:id/hooks', admin, (req, res) => {
  const id = String(req.params.id)
  if (!repo.getAgent(id)) throw notFound('Agente não encontrado.')
  const links = z.array(z.object({ hookId: z.string().max(40), instanceIds: z.array(z.string().max(40)).max(50) })).max(20).parse(req.body)
  repo.setAgentHooks(id, links)
  res.json(repo.hooksOfAgent(id))
})
api.get('/agents/:id/docs', (req, res) => void res.json(repo.listDocs(String(req.params.id))))
api.post('/agents/:id/docs', upload, (req, res) => {
  const id = String(req.params.id)
  if (!repo.getAgent(id)) throw notFound('Agente não encontrado.')
  const b = z.object({ slot: z.number().int().min(1).max(3), name: z.string().min(1).max(160), content: z.string().min(1).max(400_000) }).parse(req.body)
  repo.addDoc(id, b.slot as DocSlot, b.name, b.content.replace(/\u0000/g, ''), req.me!.name)
  res.json(repo.listDocs(id))
})
api.get('/docs/:id', (req, res) => {
  const d = repo.getDocText(String(req.params.id))
  if (!d) throw notFound()
  res.json(d)
})
api.delete('/docs/:id', upload, (req, res) => {
  repo.deleteDoc(String(req.params.id))
  res.json({ ok: true })
})

/* ------------------------------ leads ------------------------------ */

api.post('/leads', (req, res) => void res.json(ingestLeads(req.body, 'manual')))
api.get('/leads', (_req, res) => void res.json(all('SELECT id, phone, name, status, source, created_at FROM leads ORDER BY created_at DESC LIMIT 200')))

/** clientes da agenda: só contatos do Bitrix com conversa concluída ou fracassada (uma linha por conversa) */
api.get('/clients/finished', (_req, res) => void res.json(repo.listBitrixFinished()))

/* ------------------------------ agenda ------------------------------ */

api.get('/meetings', (req, res) => {
  const from = Number(req.query.from) || Date.now() - 31 * 86400_000
  const to = Number(req.query.to) || Date.now() + 62 * 86400_000
  res.json(repo.listMeetings(from, to))
})
api.patch('/meetings/:id', takeover, (req, res) => {
  const b = z.object({ status: z.enum(['scheduled', 'done', 'cancelled']) }).parse(req.body)
  const m = repo.patchMeeting(String(req.params.id), { status: b.status })
  if (!m) throw notFound()
  res.json(m)
})

/* ------------------------------ relatório ------------------------------ */

api.get('/report', reports, (req, res) => {
  const to = Number(req.query.to) || Date.now()
  const from = Number(req.query.from) || to - 7 * 86400_000
  if (to - from > 366 * 86400_000) throw bad('Período máximo: 1 ano.')
  res.json(buildReport(from, to, req.query.instanceId ? String(req.query.instanceId) : undefined))
})

/** desempenho por número + abordagem e contra-argumentação da IA (painel do Calendário) */
api.get('/insights', reports, (req, res) => {
  const to = Number(req.query.to) || Date.now()
  const from = Number(req.query.from) || to - 30 * 86400_000
  if (to - from > 366 * 86400_000) throw bad('Período máximo: 1 ano.')
  res.json(buildInsights(from, to, req.query.instanceId ? String(req.query.instanceId) : undefined))
})

/* ------------------------------ colaboradores (permissões) ------------------------------ */

api.get('/collaborators', admin, (_req, res) => void res.json(repo.listCollaborators()))
api.post('/collaborators', admin, (req, res) => {
  const b = z.object({ name: z.string().min(1).max(100), email: z.string().max(160).nullable().optional(), bitrixUserId: z.string().nullable().optional() }).parse(req.body)
  res.json(repo.upsertCollaborator({ name: b.name, email: b.email ?? null, bitrixUserId: b.bitrixUserId ?? null }))
})
api.patch('/collaborators/:id', admin, (req, res) => {
  const b = z.object({ admin: z.boolean().optional(), canTakeover: z.boolean().optional(), canUploadDocs: z.boolean().optional(), canViewReports: z.boolean().optional(), isSeller: z.boolean().optional(), active: z.boolean().optional(), name: z.string().min(1).optional() }).parse(req.body)
  const cur = repo.getCollaborator(String(req.params.id))
  if (!cur) throw notFound()
  res.json(repo.upsertCollaborator({ ...b, id: cur.id, name: b.name ?? cur.name }))
})
api.post('/collaborators/:id/key', admin, (req, res) => {
  const cur = repo.getCollaborator(String(req.params.id))
  if (!cur) throw notFound()
  const key = token(18)
  repo.setAccessKey(cur.id, key)
  res.json({ key }) // mostrada uma única vez
})
api.delete('/collaborators/:id/key', admin, (req, res) => {
  repo.setAccessKey(String(req.params.id), null)
  res.json({ ok: true })
})
api.delete('/collaborators/:id', admin, (req, res) => {
  repo.deleteCollaborator(String(req.params.id))
  res.json({ ok: true })
})

/* ------------------------------ Bitrix ------------------------------ */

const bitrixGuard = (e: unknown) => {
  throw e instanceof bx.BitrixError ? new HttpError(502, e.message) : e
}
api.post('/bitrix/test', admin, async (req, res) => {
  try {
    res.json(await bx.testWebhook(String(req.body?.url ?? repo.bitrixSettings().webhookUrl)))
  } catch (e) {
    bitrixGuard(e)
  }
})
api.get('/bitrix/users', admin, async (_req, res) => {
  try {
    res.json(await bx.listUsers())
  } catch (e) {
    bitrixGuard(e)
  }
})
api.get('/bitrix/pipelines', admin, async (req, res) => {
  try {
    res.json(await bx.listPipelines(req.query.entity === 'lead' ? 'lead' : 'deal'))
  } catch (e) {
    bitrixGuard(e)
  }
})
api.get('/bitrix/fields', admin, async (req, res) => {
  try {
    res.json(await bx.listCardFields(req.query.entity === 'lead' ? 'lead' : 'deal'))
  } catch (e) {
    bitrixGuard(e)
  }
})
api.post('/bitrix/import-users', admin, async (req, res) => {
  const ids = z.array(z.string()).parse(req.body?.ids)
  try {
    const users = (await bx.listUsers()).filter((u) => ids.includes(u.id))
    for (const u of users) repo.upsertCollaborator({ name: u.name, email: u.email, bitrixUserId: u.id })
    res.json(repo.listCollaborators())
  } catch (e) {
    bitrixGuard(e)
  }
})

/* ------------------------------ configurações ------------------------------ */

const llmView = (): LlmSettingsView => {
  const s = repo.llmSettings()
  const hasKey = {} as Record<Provider, boolean>
  const keyHint = {} as Record<Provider, string>
  for (const p of PROVIDERS) {
    const k = repo.getSecret(`llm:${p.id}`) || process.env[{ openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' }[p.id]] || ''
    hasKey[p.id] = !!k
    keyHint[p.id] = k ? `…${k.slice(-4)}` : ''
  }
  return { ...s, hasKey, keyHint }
}

api.get('/settings', admin, (_req, res) => {
  const bitrix = repo.bitrixSettings()
  const legal = repo.legalSettings()
  const out: AllSettings = {
    // o token do webhook do Bitrix é um segredo: a interface vê só o necessário para reconhecer
    bitrix: { ...bitrix, webhookUrl: bitrix.webhookUrl },
    operation: repo.operationSettings(),
    llm: llmView(),
    payment: { ...paymentSettings(), hasToken: !!repo.getSecret('payment:mp') },
    legal: { ...legal, cpfLookupHasToken: !!(repo.getSecret('legal:cpfToken') || process.env.CPF_LOOKUP_TOKEN) },
    leadWebhookUrl: hooksView()[0]?.url ?? '',
    hooks: hooksView(),
  }
  res.json(out)
})
api.put('/settings/bitrix', admin, (req, res) => {
  const b = z.object({ webhookUrl: z.string().max(300), entity: z.enum(['deal', 'lead']), categoryId: z.string().max(20), stageId: z.string().max(60), sourceId: z.string().max(40), notifyUserIds: z.array(z.string()), mentionUserIds: z.array(z.string()).default([]), syncCalendar: z.boolean() }).parse(req.body)
  const url = b.webhookUrl.trim()
  if (url && !/^https:\/\/.+\/rest\/\d+\/[A-Za-z0-9]+\/?$/.test(url)) throw bad('URL inválida: precisa ser um webhook de entrada (https://empresa.bitrix24.com.br/rest/1/xxxxxxxx/), e não o endereço de um card. Crie em Aplicativos → Recursos para desenvolvedores → Outro → Webhook de entrada.')
  repo.setSetting('bitrix', { ...b, webhookUrl: url })
  res.json({ ...b, webhookUrl: url })
})
const destSchema = z.object({ entity: z.enum(['deal', 'lead']), categoryId: z.string().max(20), stageId: z.string().max(60), sourceId: z.string().max(40) })
/** substitui a lista de webhooks; quem já existe mantém o token, quem é novo ganha um */
api.put('/settings/hooks', admin, (req, res) => {
  const list = z.array(z.object({ id: z.string().optional(), name: z.string().min(1).max(60), enabled: z.boolean(), prospectStageId: z.string().max(60), destination: destSchema.nullable(), instanceIds: z.array(z.string().max(40)).max(50).default([]), cardFields: z.array(z.object({ code: z.string().min(1).max(120), label: z.string().min(1).max(120), source: z.enum(['card', 'contact']) })).max(60).default([]), playbook: z.object({ kind: z.enum(MANUAL_KINDS.map((k) => k.value) as [string, ...string[]]), tone: z.enum(MANUAL_TONES.map((t) => t.value) as [string, ...string[]]), instruction: z.string().max(3000), opening: z.string().max(800).optional() }).nullable().default(null) })).max(20).parse(req.body)
  const noStage = list.find((h) => h.enabled && !h.prospectStageId.trim())
  if (noStage) throw new HttpError(400, `Webhook “${noStage.name}”: escolha o funil e a etapa que disparam o contato (ou desative o webhook).`)
  const old = new Map(repo.listHooks().map((h) => [h.id, h]))
  repo.saveHooks(list.map((h) => ({ id: h.id && old.has(h.id) ? h.id : uid(), token: (h.id && old.get(h.id)?.token) || token(24), name: h.name, enabled: h.enabled, prospectStageId: h.prospectStageId, destination: h.destination, instanceIds: [...new Set(h.instanceIds)].filter((id) => repo.getInstance(id)), cardFields: [...new Map(h.cardFields.map((f) => [f.code, f])).values()], playbook: h.playbook as HookPlaybook | null })))
  res.json(hooksView())
})
api.post('/settings/hooks/:id/token', admin, (req, res) => {
  const list = repo.listHooks()
  const h = list.find((x) => x.id === String(req.params.id))
  if (!h) throw notFound('Webhook não encontrado.')
  h.token = token(24) // a URL antiga deixa de funcionar
  repo.saveHooks(list)
  res.json(hooksView())
})
/** teste do webhook com um card real: lê o card como o evento leria e diz o que aconteceria (nada é enviado ao cliente) */
api.post('/settings/hooks/:id/test', admin, async (req, res) => {
  const hook = repo.hookById(String(req.params.id))
  if (!hook) throw notFound('Webhook não encontrado. Salve-o antes de testar.')
  const b = z.object({ entity: z.enum(['deal', 'lead']), id: z.string().regex(/^\d{1,12}$/, 'Informe só o número do card.') }).parse(req.body)
  const out = await leadFromBitrixEvent({ event: b.entity === 'deal' ? 'ONCRMDEALUPDATE' : 'ONCRMLEADUPDATE', data: { FIELDS: { ID: b.id } } }, hook)
  const numbersReady = repo.listInstances().filter((i) => i.enabled && i.agent.enabled && i.status === 'open' && (!(hook.instanceIds ?? []).length || (hook.instanceIds ?? []).includes(i.id))).length
  if (!out.lead) return void res.json({ ok: false, ignored: out.ignored, verdict: `Não seria prospectado: ${out.ignored}`, numbersReady } satisfies HookTestResult)
  const existing = repo.leadByPhone(out.lead.phone)
  const can = existing ? repo.prospectable(existing.id) : ({ ok: true } as const)
  const verdict = !hook.enabled ? 'O webhook está desativado: nada seria prospectado.' : !can.ok ? `Não seria prospectado de novo: ${can.why}.` : !numbersReady ? 'Seria enfileirado, mas nenhum número do webhook está conectado com agente ligado: esperaria na fila.' : `Seria prospectado agora por um dos ${numbersReady} número(s) disponível(is).`
  res.json({ ok: hook.enabled && can.ok && numbersReady > 0, phone: out.lead.phone, name: out.lead.name, fields: out.lead.fields, verdict, numbersReady } satisfies HookTestResult)
})
/* Controle de Julgamento: critérios de avaliação do lead (leitura por todos, edição só do administrador) */
api.get('/judgment', (_req, res) => void res.json(repo.judgmentSettings()))
api.put('/settings/judgment', admin, (req, res) => {
  const n = (min: number, max: number) => z.number().min(min).max(max)
  const b = z
    .object({
      score: z.object({ meeting: n(0, 10), confirmingBase: n(0, 10), confirmingReplied: n(0, 10), engagedBase: n(0, 10), engagedPerReply: n(0, 5), engagedMax: n(0, 10), closingBase: n(0, 10), closingBonusMax: n(0, 10), unanswered1: n(0, 10), unanswered2: n(0, 10), needsHuman: n(0, 10), staleHours: n(1, 720), stalePenalty: n(0, 10) }),
      slowness: z.array(z.tuple([n(1, 2_592_000), n(0, 10)])).min(2).max(12),
      insult: z.object({ hostilityFloor: n(0, 10), receptionCap: n(0, 10), temperature: n(0, 10) }),
      ai: z.object({ hostility: z.string().min(5).max(900), reception: z.string().min(5).max(900), temperature: z.string().min(5).max(900), understanding: z.string().min(5).max(900), triage: z.string().min(5).max(900) }),
      goodLead: z.object({ minScore: n(0, 10), minTemperature: n(0, 10), maxHostility: n(0, 10) }),
    })
    .parse(req.body)
  const slow = b.slowness.map((p) => [p[0], p[1]] as [number, number]).sort((x, y) => x[0] - y[0])
  if (new Set(slow.map((p) => p[0])).size !== slow.length) throw bad('Na demora para responder, cada tempo deve ser diferente.')
  const out = mergeJudgment({ ...b, slowness: slow })
  repo.saveJudgment(out)
  repo.logEvent('settings', 'Controle de Julgamento atualizado.')
  res.json(out)
})
/* assistente de primeira configuração */
api.get('/setup/status', admin, (_req, res) => void res.json(setupStatus()))
api.post('/setup/complete', admin, (req, res) => {
  completeSetup(z.object({ done: z.boolean().default(true) }).parse(req.body ?? {}).done)
  res.json(setupStatus())
})
api.get('/readiness', admin, async (_req, res) => void res.json(await readiness()))
api.put('/settings/operation', admin, (req, res) => {
  const t = z.string().regex(/^\d{2}:\d{2}$/)
  const b = z
    .object({
      nudgeAfterMinutes: z.number().min(1).max(10080),
      giveUpAfterMinutes: z.number().min(1).max(20160),
      debounceSeconds: z.number().min(0).max(120),
      replyDelayMin: z.number().min(0).max(60),
      replyDelayMax: z.number().min(0).max(120),
      firstContactGapMin: z.number().min(5).max(3600),
      firstContactGapMax: z.number().min(5).max(7200),
      dailyLimitPerNumber: z.number().int().min(0).max(5000),
      businessHours: z.object({ enabled: z.boolean(), start: t, end: t, timezone: z.string().max(60) }),
      meetingMinutes: z.number().int().min(15).max(240),
      meetingHours: z.object({ start: t, end: t, days: z.array(z.number().int().min(0).max(6)) }),
    })
    .parse(req.body)
  repo.setSetting('operation', b)
  res.json(b)
})
api.put('/settings/llm', admin, (req, res) => {
  const b = z.object({ provider: z.enum(['openai', 'gemini', 'anthropic']), models: z.object({ openai: z.string(), gemini: z.string(), anthropic: z.string() }) }).parse(req.body)
  repo.setSetting('llm', b)
  res.json(llmView())
})
api.put('/settings/secret', admin, (req, res) => {
  const b = z.object({ name: z.enum(['openai', 'gemini', 'anthropic', 'cpfToken']), value: z.string().max(400) }).parse(req.body)
  repo.setSecret(b.name === 'cpfToken' ? 'legal:cpfToken' : `llm:${b.name}`, b.value.trim())
  res.json(llmView())
})
api.put('/settings/payment', admin, (req, res) => {
  const b = z.object({ provider: z.enum(['none', 'template', 'mercadopago']), urlTemplate: z.string().max(600), maxAmount: z.number().min(0).max(100_000_000), token: z.string().max(400).optional() }).parse(req.body)
  if (b.provider === 'template' && !/^https?:\/\/\S+$/.test(b.urlTemplate.trim())) throw bad('Informe a URL do link de pagamento (https://…), com {{valor}} onde o valor entra.')
  if (b.token?.trim()) repo.setSecret('payment:mp', b.token.trim())
  repo.setSetting('payment', { provider: b.provider, urlTemplate: b.urlTemplate.trim(), maxAmount: b.maxAmount })
  res.json({ ...paymentSettings(), hasToken: !!repo.getSecret('payment:mp') })
})
api.put('/settings/legal', admin, (req, res) => {
  const b = z.object({ datajudKey: z.string().max(200), cpfLookupUrl: z.string().max(400) }).parse(req.body)
  repo.setSetting('legal', b)
  res.json(b)
})
api.get('/llm/models', admin, async (req, res) => {
  try {
    res.json(await listModels(String(req.query.provider) as Provider))
  } catch (e) {
    repo.logEvent('api_error', errMsg(e), { level: 'error' })
    throw bad('Não foi possível obter a lista de modelos. Confira a chave cadastrada e tente novamente.')
  }
})

api.get('/events', admin, (req, res) => void res.json(all('SELECT * FROM events ORDER BY ts DESC LIMIT ?', Math.min(Number(req.query.limit) || 100, 500))))

/* ------------------------------ erros ------------------------------ */

api.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message })
  if (err instanceof z.ZodError) {
    repo.logEvent('api_error', `Dados inválidos: ${err.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`, { level: 'error' })
    return void res.status(400).json({ error: 'Há uma ou mais informações preenchidas incorretamente. Confira os campos e tente novamente.' })
  }
  repo.logEvent('api_error', errMsg(err), { level: 'error' })
  res.status(500).json({ error: 'O sistema está indisponível no momento. Tente novamente em instantes.' })
})

/* ------------------------------ webhook público de leads ------------------------------ */

export const webhookRouter = Router()
webhookRouter.use(express.json({ limit: '2mb' }))
webhookRouter.use(express.urlencoded({ extended: true, limit: '2mb' }))
webhookRouter.post('/leads/:token', (req, res) => {
  const hook = repo.hookByToken(String(req.params.token))
  if (!hook) return void res.status(401).json({ error: 'Token inválido.' })
  if (!hook.enabled) return void res.status(403).json({ error: 'Este webhook está desativado.' })
  // opcional: ?agent=Nome|ID na URL (ou "agent" no corpo) restringe aos números daquele agente
  const asked = [req.query.agent, req.body?.agent, req.body?.agente, req.body?.agent_id].map((v) => (typeof v === 'string' ? v.trim() : '')).find(Boolean)
  const picked = asked ? repo.resolveAgent(asked) : undefined
  if (asked && !picked) return void res.status(400).json({ error: `Agente “${asked}” não encontrado. Use o ID ou o nome exato do agente.`, agents: repo.listAgents().map((a) => ({ id: a.id, label: a.label })) })
  // sem pedido explícito não há agente fixo: quem atende são os números escolhidos no webhook (cada um com o seu agente)
  const nextAgent = () => picked?.id ?? null
  // webhook de saída do Bitrix (só traz o ID): responde já e processa em segundo plano
  if (isBitrixEvent(req.body)) {
    res.json({ ok: true })
    void leadFromBitrixEvent(req.body, hook)
      .then(({ lead, ignored }) => {
        if (!lead) {
          repo.touchHookStat(hook.id, `ignorado: ${ignored}`)
          return repo.logEvent('bitrix_intake', `Evento do Bitrix ignorado: ${ignored}`, { level: 'warn' })
        }
        const play = repo.playbookData(hook.id)
        const r = repo.createLead({ phone: lead.phone, name: lead.name, source: 'bitrix', data: { ...(lead.title ? { bitrix: lead.title } : {}), ...play } })
        // informações do card escolhidas no webhook: a IA as recebe (sempre atualizadas, mesmo que o lead já exista)
        repo.patchLead(r.lead.id, { bitrixId: lead.bitrixRef, data: { ...(Object.keys(lead.fields).length ? { card: lead.fields } : {}), ...(r.created ? {} : play) } })
        // lead novo, ou já existente mas AINDA NÃO prospectado (ex.: contato do histórico do WhatsApp): entra na fila. O resto é ignorado, com aviso
        const can = r.created ? ({ ok: true } as const) : repo.prospectable(r.lead.id)
        if (!can.ok) {
          repo.touchHookStat(hook.id, `ignorado: ${lead.bitrixRef} — ${can.why}`)
          return repo.logEvent('bitrix_intake', `Card ${lead.bitrixRef} (${lead.name ?? lead.phone}) não foi prospectado de novo: ${can.why}.`)
        }
        const agentId = nextAgent()
        repo.setLeadHook(r.lead.id, hook.id)
        if (agentId) repo.setLeadAgent(r.lead.id, agentId)
        if (!r.created) repo.setLeadStatus(r.lead.id, 'new')
        repo.touchHookStat(hook.id, `prospectando ${lead.bitrixRef}`)
        repo.logEvent('bitrix_intake', `Lead do Bitrix (${lead.bitrixRef}) via “${hook.name}”${agentId ? ` para o agente “${repo.getAgent(agentId)?.label}”` : ''} na fila de prospecção.`)
        enqueueLead(r.lead.id)
        pickupPending()
      })
      .catch((e) => repo.logEvent('bitrix_intake', `Falha ao processar o evento do Bitrix: ${errMsg(e)}`, { level: 'error' }))
    return
  }
  res.json(ingestLeads(req.body, 'webhook', hook.id, nextAgent))
})
