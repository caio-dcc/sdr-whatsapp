import type { BitrixCardField, BitrixDestination, BitrixPipeline, BitrixUser } from '@shared/types'
import { bitrixSettings } from './repo'
import { errMsg } from './util'

/*
 * Cliente mínimo do Bitrix24 via webhook de entrada (https://empresa.bitrix24.com.br/rest/<usuario>/<token>/).
 * Toda chamada é "best effort": falhas viram erro legível, nunca derrubam a conversa.
 */

export class BitrixError extends Error {}

const base = (url?: string) => {
  const u = (url ?? bitrixSettings().webhookUrl).trim()
  if (!/^https:\/\/.+\/rest\/\d+\/[A-Za-z0-9]+\/?$/.test(u)) throw new BitrixError('Webhook do Bitrix inválido. Formato: https://empresa.bitrix24.com.br/rest/1/xxxxxxxx/')
  return u.replace(/\/?$/, '/')
}
export const bitrixConfigured = () => /^https:\/\/.+\/rest\/\d+\/[A-Za-z0-9]+\/?$/.test(bitrixSettings().webhookUrl.trim())

export async function call<T = any>(method: string, params: Record<string, unknown> = {}, url?: string): Promise<{ result: T; next?: number; total?: number }> {
  let res: Response
  try {
    res = await fetch(`${base(url)}${method}.json`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal: AbortSignal.timeout(20_000) })
  } catch (e) {
    throw new BitrixError(`Bitrix inacessível: ${errMsg(e)}`)
  }
  const body: any = await res.json().catch(() => null)
  if (!res.ok || body?.error) {
    const desc = body?.error_description ?? body?.error ?? `HTTP ${res.status}`
    throw new BitrixError(res.status === 401 || res.status === 403 || /WRONG_AUTH|INVALID_CREDENTIALS|insufficient/i.test(String(body?.error)) ? `Bitrix recusou o webhook (${desc}). Confira o token e as permissões (CRM, usuários, calendário, IM).` : `Bitrix: ${desc}`)
  }
  return { result: body.result as T, next: body.next, total: body.total }
}

export async function testWebhook(url: string) {
  const { result } = await call<{ ID: string; NAME?: string; LAST_NAME?: string }>('profile', {}, url)
  return { id: String(result.ID), name: [result.NAME, result.LAST_NAME].filter(Boolean).join(' ') }
}

export async function listUsers(): Promise<BitrixUser[]> {
  const out: BitrixUser[] = []
  let start = 0
  for (let page = 0; page < 20; page++) {
    const r = await call<any[]>('user.get', { filter: { ACTIVE: true }, start })
    for (const u of r.result) out.push({ id: String(u.ID), name: [u.NAME, u.LAST_NAME].filter(Boolean).join(' ') || u.EMAIL || `Usuário ${u.ID}`, email: u.EMAIL ?? null, position: u.WORK_POSITION ?? null })
    if (r.next === undefined) break
    start = r.next
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

const stageEntity = (category: string) => (category === '0' || !category ? 'DEAL_STAGE' : `DEAL_STAGE_${category}`)

async function stagesOf(entityId: string): Promise<{ id: string; name: string }[]> {
  const r = await call<any[]>('crm.status.list', { filter: { ENTITY_ID: entityId }, order: { SORT: 'ASC' } })
  return r.result.map((s) => ({ id: String(s.STATUS_ID), name: String(s.NAME) }))
}

/** funis (negócios) ou o "funil" único de leads, cada um com suas etapas */
export async function listPipelines(entity: 'deal' | 'lead'): Promise<BitrixPipeline[]> {
  if (entity === 'lead') return [{ id: '0', name: 'Leads', stages: await stagesOf('STATUS') }]
  let cats: { id: string; name: string }[] = []
  try {
    const r = await call<any>('crm.category.list', { entityTypeId: 2 })
    const list: any[] = Array.isArray(r.result) ? r.result : (r.result?.categories ?? [])
    cats = list.map((c) => ({ id: String(c.id ?? c.ID), name: String(c.name ?? c.NAME) }))
  } catch {
    const r = await call<any[]>('crm.dealcategory.list', {})
    cats = r.result.map((c) => ({ id: String(c.ID), name: String(c.NAME) }))
  }
  if (!cats.some((c) => c.id === '0')) cats.unshift({ id: '0', name: 'Geral' })
  return Promise.all(cats.map(async (c) => ({ ...c, stages: await stagesOf(stageEntity(c.id)).catch(() => []) })))
}

/** metadados de um campo do CRM (crm.*.fields) */
interface FieldMeta {
  title?: string
  formLabel?: string
  listLabel?: string
  type?: string
  isReadOnly?: boolean
  isDeprecated?: boolean
  items?: { ID: string | number; VALUE: string }[]
}

const FIELDS_METHOD = { deal: 'crm.deal.fields', lead: 'crm.lead.fields', contact: 'crm.contact.fields' } as const
const metaCache = new Map<string, { at: number; v: Record<string, FieldMeta> }>()

/** campos de um tipo de item (cache de 5 min: os metadados quase não mudam) */
export async function fieldMeta(kind: 'deal' | 'lead' | 'contact'): Promise<Record<string, FieldMeta>> {
  const key = `${bitrixSettings().webhookUrl}|${kind}`
  const hit = metaCache.get(key)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.v
  const r = await call<Record<string, FieldMeta>>(FIELDS_METHOD[kind], {})
  metaCache.set(key, { at: Date.now(), v: r.result ?? {} })
  return r.result ?? {}
}

const labelOf = (code: string, m: FieldMeta) => String(m.formLabel || m.listLabel || m.title || code).trim()
/** campos que não servem para o agente (técnicos, de sistema ou arquivos) */
const SKIP_TYPE = /^(file|crm_company|crm_contact|crm_lead|crm_deal|user|employee|product_property|crm_quote|crm_entity)$/i
const SKIP_CODE = /^(ID|LEAD_ID|COMPANY_ID|CONTACT_ID|CONTACT_IDS|CREATED_BY_ID|MODIFY_BY_ID|ASSIGNED_BY_ID|DATE_CREATE|DATE_MODIFY|MOVED_BY_ID|MOVED_TIME|LAST_ACTIVITY_BY|LAST_ACTIVITY_TIME|ORIGIN_ID|ORIGINATOR_ID|PHONE|WEB|IM|LINK|UTM_.*|SEARCH_CONTENT|IS_.*|HAS_.*|ADDRESS_.*|CATEGORY_ID|STAGE_SEMANTIC_ID)$/

/** campos do card (negócio/lead) e do contato que o administrador pode entregar à IA */
export async function listCardFields(entity: 'deal' | 'lead'): Promise<BitrixCardField[]> {
  const out: BitrixCardField[] = []
  const add = (meta: Record<string, FieldMeta>, source: 'card' | 'contact') => {
    for (const [code, m] of Object.entries(meta)) {
      if (m.isDeprecated || SKIP_CODE.test(code) || SKIP_TYPE.test(String(m.type))) continue
      const label = labelOf(code, m)
      out.push({ code: source === 'contact' ? `contact:${code}` : code, label: source === 'contact' ? `Contato · ${label}` : label, source, type: String(m.type ?? 'string'), custom: code.startsWith('UF_') })
    }
  }
  add(await fieldMeta(entity), 'card')
  if (entity === 'deal') add(await fieldMeta('contact').catch(() => ({})), 'contact')
  // comuns primeiro, personalizados depois; nome em ordem alfabética dentro de cada grupo
  return out.sort((a, b) => Number(a.source === 'contact') - Number(b.source === 'contact') || Number(a.custom) - Number(b.custom) || a.label.localeCompare(b.label, 'pt-BR'))
}

/** valor do campo como texto legível (lista → rótulo, sim/não, vários valores…); vazio = não informado */
export function fieldText(v: unknown, m?: FieldMeta): string {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map((x) => fieldText(x && typeof x === 'object' && 'VALUE' in x ? (x as { VALUE: unknown }).VALUE : x, m)).filter(Boolean).join(', ')
  if (typeof v === 'object') return ''
  const s = String(v).trim()
  if (!s) return ''
  const item = m?.items?.find((i) => String(i.ID) === s)
  if (item) return item.VALUE
  if (m?.type === 'boolean') return s === 'Y' || s === '1' || s === 'true' ? 'Sim' : 'Não'
  return s.length > 400 ? `${s.slice(0, 399)}…` : s
}

export interface SuccessPayload {
  title: string
  name: string | null
  phone: string
  comments: string
  assignedUserId?: string | null
  /** funil de destino (senão o padrão das configurações) */
  dest?: BitrixDestination
}

/** cria o lead/negócio bem-sucedido no funil configurado; devolve o ID e o tipo */
export async function createSuccessItem(p: SuccessPayload): Promise<{ id: string; entity: 'deal' | 'lead' }> {
  const cfg = p.dest ?? bitrixSettings()
  const phone = [{ VALUE: `+${p.phone}`, VALUE_TYPE: 'WORK' }]
  const assigned = p.assignedUserId ? { ASSIGNED_BY_ID: p.assignedUserId } : {}
  if (cfg.entity === 'lead') {
    const r = await call<number>('crm.lead.add', {
      fields: { TITLE: p.title, NAME: p.name ?? '', PHONE: phone, SOURCE_ID: cfg.sourceId || 'WEB', COMMENTS: p.comments, OPENED: 'Y', ...(cfg.stageId ? { STATUS_ID: cfg.stageId } : {}), ...assigned },
      params: { REGISTER_SONET_EVENT: 'Y' },
    })
    return { id: String(r.result), entity: 'lead' }
  }
  const contact = await call<number>('crm.contact.add', { fields: { NAME: p.name ?? p.phone, PHONE: phone, SOURCE_ID: cfg.sourceId || 'WEB', OPENED: 'Y', ...assigned } }).catch(() => null)
  const r = await call<number>('crm.deal.add', {
    fields: {
      TITLE: p.title,
      CATEGORY_ID: Number(cfg.categoryId || 0),
      ...(cfg.stageId ? { STAGE_ID: cfg.stageId } : {}),
      SOURCE_ID: cfg.sourceId || 'WEB',
      COMMENTS: p.comments,
      OPENED: 'Y',
      ...(contact ? { CONTACT_ID: contact.result } : {}),
      ...assigned,
    },
    params: { REGISTER_SONET_EVENT: 'Y' },
  })
  return { id: String(r.result), entity: 'deal' }
}

export async function addTimelineNote(entity: 'deal' | 'lead', id: string, text: string) {
  await call('crm.timeline.comment.add', { fields: { ENTITY_ID: Number(id), ENTITY_TYPE: entity, COMMENT: text } })
}

/** mensagem direta no chat do Bitrix para um usuário (vendedor); cai para notificação se o chat falhar */
export async function notifyUser(userId: string, message: string) {
  try {
    await call('im.message.add', { DIALOG_ID: userId, MESSAGE: message })
  } catch {
    await call('im.notify.personal.add', { USER_ID: userId, MESSAGE: message })
  }
}

const pad = (n: number) => String(n).padStart(2, '0')
/** "YYYY-MM-DD HH:mm:ss" no fuso informado */
export function bitrixDate(ts: number, timeZone: string) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  const o: Record<string, string> = {}
  for (const p of f.formatToParts(new Date(ts))) o[p.type] = p.value
  return `${o.year}-${o.month}-${o.day} ${pad(Number(o.hour))}:${o.minute}:${o.second}`
}

/** vínculo do evento com o card (campo UF_CRM_CAL_EVENT): D_<id> negócio · L_<id> lead */
export const crmLinkOf = (entity: 'deal' | 'lead', id: string) => `${entity === 'deal' ? 'D' : 'L'}_${id}`

export async function createCalendarEvent(p: { ownerId: string; name: string; description: string; startTs: number; endTs: number; timezone: string; crm?: string }): Promise<string> {
  const sec = await call<any[]>('calendar.section.get', { type: 'user', ownerId: p.ownerId })
  const section = sec.result?.[0]?.ID
  const body = {
    type: 'user',
    ownerId: p.ownerId,
    ...(section ? { section } : {}),
    from: bitrixDate(p.startTs, p.timezone),
    to: bitrixDate(p.endTs, p.timezone),
    timezone_from: p.timezone,
    timezone_to: p.timezone,
    name: p.name,
    description: p.description,
    attendees: [Number(p.ownerId)],
    host: Number(p.ownerId),
    is_meeting: 'Y',
    meeting: { notify: true, open: false, reinvite: false },
    remind: [{ type: 'min', count: 30 }],
  }
  // com o card vinculado, a reunião aparece também no calendário/linha do tempo do negócio; se o portal recusar o vínculo, cria sem ele
  if (p.crm) {
    try {
      return String((await call<number | string>('calendar.event.add', { ...body, UF_CRM_CAL_EVENT: [p.crm] })).result)
    } catch {
      /* tenta sem o vínculo */
    }
  }
  return String((await call<number | string>('calendar.event.add', body)).result)
}

const userNames = new Map<string, string>()
/** nome do usuário do Bitrix (para a menção); sem acesso ao nome, usa o ID */
async function userName(id: string): Promise<string> {
  const hit = userNames.get(id)
  if (hit) return hit
  const r = await call<any[]>('user.get', { ID: id }).catch(() => null)
  const u = r?.result?.[0]
  const name = u ? [u.NAME, u.LAST_NAME].filter(Boolean).join(' ').trim() : ''
  if (name) userNames.set(id, name)
  return name || `Usuário ${id}`
}
/** menções do Bitrix ([USER=id]Nome[/USER]) para colocar em comentários do card */
export async function mentions(ids: string[]): Promise<string> {
  const names = await Promise.all(ids.map(async (id) => `[USER=${id}]${await userName(id)}[/USER]`))
  return names.join(' ')
}
