import express, { Router } from 'express'
import { z } from 'zod'
import type { AllSettings, ConversationDetail, DashboardData, DocSlot, LeadHook, LlmSettingsView, Provider } from '@shared/types'
import { PROVIDERS } from '@shared/types'
import { COOKIE, loginAllowed, loginFailed, meOf, requireAuth, requirePerm, resolveKey } from './auth'
import * as bx from './bitrix'
import { isBitrixEvent, leadFromBitrixEvent } from './bitrixIntake'
import { ALLOWED_ORIGINS, PUBLIC_URL } from './config'
import { listModels } from './agent/llm'
import { respond, sendHuman, setMode } from './flows/converse'
import { enqueueLead, pickupPending } from './flows/outbound'
import { finishConversation } from './flows/outcome'
import { buildReport } from './reports'
import * as repo from './repo'
import { all } from './db'
import { clip, errMsg, findCpfs, normalizePhone, token, uid, validCpf } from './util'
import * as wa from './whatsapp/manager'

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
const hooksView = (): LeadHook[] => repo.listHooks().map((h) => ({ id: h.id, name: h.name, enabled: h.enabled, prospectStageId: h.prospectStageId, destination: h.destination, url: hookUrl(h.token) }))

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

export function ingestLeads(body: unknown, source: string, hookId?: string) {
  const { leads, rejected } = parseLeads(body)
  let created = 0
  let duplicated = 0
  for (const l of leads) {
    const r = repo.createLead({ phone: l.phone, name: l.name, cpf: l.cpf, data: l.data, source })
    if (r.created) {
      created++
      if (hookId) repo.setLeadHook(r.lead.id, hookId)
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
    finished: repo.listConversations({ state: 'finished', limit: 100 }),
    needsHuman: repo.listConversations({ state: 'running', limit: 500 }).filter((c) => c.needsHuman).length,
    queuedLeads: repo.queuedLeadCount(),
  }
  res.json(data)
})

/** busca nas conversas em andamento: palavra-chave (mensagens, nome, telefone), valor/dados do lead ou ID do card Bitrix */
api.get('/conversations', (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 120)
  res.json(q ? repo.searchConversations(q, 200) : repo.listConversations({ state: 'running', limit: 150 }))
})

api.get('/conversations/:id', (req, res) => {
  const conv = repo.getConversation(String(req.params.id))
  if (!conv) throw notFound('Conversa não encontrada.')
  const lead = repo.getLead(conv.leadId)!
  const detail: ConversationDetail = { ...conv, messages: repo.listMessages(conv.id), lead: { ...lead, cpf: lead.cpf ? `***.***.***-${lead.cpf.slice(9)}` : null }, meeting: repo.meetingForConversation(conv.id) ?? null }
  res.json(detail)
})
api.post('/conversations/:id/read', (req, res) => {
  repo.patchConversation(String(req.params.id), { unread: 0 })
  res.json({ ok: true })
})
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
    throw new HttpError(502, `Não foi possível enviar: ${errMsg(e)}`)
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
  const inst = repo.createInstance(label.slice(0, 60))
  void wa.connect(inst.id)
  res.json(wa.view(inst))
})

api.patch('/instances/:id', (req, res) => {
  const id = String(req.params.id)
  const b = z.object({ label: z.string().min(1).max(60).optional(), enabled: z.boolean().optional(), priority: z.number().int().min(1).max(999).optional(), agent: z.object({ enabled: z.boolean().optional(), name: z.string().max(60).optional(), company: z.string().max(120).optional(), extra: z.string().max(6000).optional() }).optional() }).parse(req.body)
  const needsAdmin = b.label !== undefined || b.enabled !== undefined || b.priority !== undefined || b.agent?.enabled !== undefined
  const me = req.me!
  if (needsAdmin && !me.admin) throw new HttpError(403, 'Somente administradores alteram a conexão.')
  if (b.agent && !(me.admin || me.canUploadDocs)) throw new HttpError(403, 'Você não tem permissão para treinar o agente.')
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
    throw bad(errMsg(e))
  }
})

/* documentos do agente (3 entradas) */
api.get('/instances/:id/docs', (req, res) => void res.json(repo.listDocs(String(req.params.id))))
api.post('/instances/:id/docs', upload, (req, res) => {
  const id = String(req.params.id)
  if (!repo.getInstance(id)) throw notFound()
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

/** lista completa de clientes (leads) para a agenda: já em camelCase, sem o limite de 200 da tela de configurações */
api.get('/leads/all', (_req, res) =>
  void res.json(
    all<{ id: string; phone: string; name: string | null; status: string; source: string; createdAt: number }>(
      'SELECT id, phone, name, status, source, created_at AS createdAt FROM leads ORDER BY name IS NULL, name COLLATE NOCASE, created_at DESC LIMIT 5000',
    ),
  ))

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
    legal: { ...legal, cpfLookupHasToken: !!(repo.getSecret('legal:cpfToken') || process.env.CPF_LOOKUP_TOKEN) },
    leadWebhookUrl: hooksView()[0]?.url ?? '',
    hooks: hooksView(),
  }
  res.json(out)
})
api.put('/settings/bitrix', admin, (req, res) => {
  const b = z.object({ webhookUrl: z.string().max(300), entity: z.enum(['deal', 'lead']), categoryId: z.string().max(20), stageId: z.string().max(60), sourceId: z.string().max(40), notifyUserIds: z.array(z.string()), syncCalendar: z.boolean() }).parse(req.body)
  repo.setSetting('bitrix', b)
  res.json(b)
})
const destSchema = z.object({ entity: z.enum(['deal', 'lead']), categoryId: z.string().max(20), stageId: z.string().max(60), sourceId: z.string().max(40) })
/** substitui a lista de webhooks; quem já existe mantém o token, quem é novo ganha um */
api.put('/settings/hooks', admin, (req, res) => {
  const list = z.array(z.object({ id: z.string().optional(), name: z.string().min(1).max(60), enabled: z.boolean(), prospectStageId: z.string().max(60), destination: destSchema.nullable() })).max(20).parse(req.body)
  const old = new Map(repo.listHooks().map((h) => [h.id, h]))
  repo.saveHooks(list.map((h) => ({ id: h.id && old.has(h.id) ? h.id : uid(), token: (h.id && old.get(h.id)?.token) || token(24), name: h.name, enabled: h.enabled, prospectStageId: h.prospectStageId, destination: h.destination })))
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
api.put('/settings/legal', admin, (req, res) => {
  const b = z.object({ datajudKey: z.string().max(200), cpfLookupUrl: z.string().max(400) }).parse(req.body)
  repo.setSetting('legal', b)
  res.json(b)
})
api.get('/llm/models', admin, async (req, res) => {
  try {
    res.json(await listModels(String(req.query.provider) as Provider))
  } catch (e) {
    throw bad(errMsg(e))
  }
})

api.get('/events', admin, (req, res) => void res.json(all('SELECT * FROM events ORDER BY ts DESC LIMIT ?', Math.min(Number(req.query.limit) || 100, 500))))

/* ------------------------------ erros ------------------------------ */

api.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message })
  if (err instanceof z.ZodError) return void res.status(400).json({ error: `Dados inválidos: ${err.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}` })
  repo.logEvent('api_error', errMsg(err), { level: 'error' })
  res.status(500).json({ error: 'Erro interno do servidor.' })
})

/* ------------------------------ webhook público de leads ------------------------------ */

export const webhookRouter = Router()
webhookRouter.use(express.json({ limit: '2mb' }))
webhookRouter.use(express.urlencoded({ extended: true, limit: '2mb' }))
webhookRouter.post('/leads/:token', (req, res) => {
  const hook = repo.hookByToken(String(req.params.token))
  if (!hook) return void res.status(401).json({ error: 'Token inválido.' })
  if (!hook.enabled) return void res.status(403).json({ error: 'Este webhook está desativado.' })
  // webhook de saída do Bitrix (só traz o ID): responde já e processa em segundo plano
  if (isBitrixEvent(req.body)) {
    res.json({ ok: true })
    void leadFromBitrixEvent(req.body, hook).then(({ lead, ignored }) => {
      if (!lead) return repo.logEvent('bitrix_intake', `Evento do Bitrix ignorado: ${ignored}`, { level: 'warn' })
      const r = repo.createLead({ phone: lead.phone, name: lead.name, source: 'bitrix', data: lead.title ? { bitrix: lead.title } : {} })
      repo.patchLead(r.lead.id, { bitrixId: lead.bitrixRef })
      if (r.created) {
        repo.setLeadHook(r.lead.id, hook.id)
        repo.logEvent('bitrix_intake', `Lead do Bitrix (${lead.bitrixRef}) via “${hook.name}” na fila de prospecção.`)
        enqueueLead(r.lead.id)
        pickupPending()
      }
    })
    return
  }
  res.json(ingestLeads(req.body, 'webhook', hook.id))
})
