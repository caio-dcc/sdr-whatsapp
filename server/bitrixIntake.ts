import { call, bitrixConfigured, fieldMeta, fieldText } from './bitrix'
import { BitrixError } from './bitrix'
import { logEvent, type HookRec } from './repo'
import { errMsg, fold, normalizePhone } from './util'

/*
 * Entrada de leads pelo webhook de SAÍDA do Bitrix24 (eventos ONCRMLEADADD/UPDATE, ONCRMDEALADD/UPDATE,
 * ONCRMCONTACTADD/UPDATE). O Bitrix só manda o ID do item: buscamos o registro pelo webhook de entrada
 * e extraímos nome e telefone (do próprio lead/contato, ou do contato do negócio).
 */

export interface BitrixLeadIn {
  phone: string
  name: string | null
  bitrixRef: string
  title: string | null
  /** informações do card escolhidas no webhook, por nome (o que a IA recebe) */
  fields: Record<string, string>
}

const phoneOf = (list: unknown): string | null => {
  const arr = Array.isArray(list) ? list : []
  // prefere celular/WhatsApp; senão o primeiro telefone válido
  const sorted = [...arr].sort((a: any, b: any) => (/MOBILE|WHATSAPP/i.test(String(b?.VALUE_TYPE)) ? 1 : 0) - (/MOBILE|WHATSAPP/i.test(String(a?.VALUE_TYPE)) ? 1 : 0))
  for (const p of sorted) {
    const n = normalizePhone((p as any)?.VALUE ?? p)
    if (n) return n
  }
  return null
}
const stripLabel = (l: string) => fold(l).replace(/^\s*\[[^\]]*\]\s*/, '').trim()
const metaLabel = (code: string, m: any) => String(m?.[code]?.formLabel || m?.[code]?.listLabel || m?.[code]?.title || code)
/** valor do 1º campo do registro cujo rótulo bate com a expressão (ignora prefixos como "[+]" e "[S]") */
const byLabel = (rec: any, meta: Record<string, any>, re: RegExp): unknown => {
  for (const [code, v] of Object.entries(rec ?? {})) if (re.test(stripLabel(metaLabel(code, meta))) && v != null && v !== '') return v
  return undefined
}
const phoneFrom = (v: unknown): string | null => (Array.isArray(v) ? phoneOf(v) : typeof v === 'string' ? normalizePhone(v) : null)

/**
 * Telefone do cliente num card. Nem todo card tem contato vinculado (ex.: leads de landing page) e o telefone pode estar num
 * campo do próprio card. Ordem: campo “número correto” → telefone do card/lead → telefone do contato → outros campos de telefone.
 */
export function findPhone(rec: any, meta: Record<string, any>, contact?: any): string | null {
  return phoneFrom(byLabel(rec, meta, /^numero correto/)) ?? phoneOf(rec?.PHONE) ?? (contact ? phoneOf(contact.PHONE) : null) ?? phoneFrom(byLabel(rec, meta, /^(telefone|celular|whatsapp|fone)\b/))
}
const nameFrom = (rec: any, meta: Record<string, any>): string | null => {
  const v = byLabel(rec, meta, /^(nome|nome do cliente|cliente)$/)
  return typeof v === 'string' && v.trim() ? v.trim() : null
}
const fullName = (o: any) => [o?.NAME, o?.LAST_NAME].filter(Boolean).join(' ').trim() || null

/** lê do registro os campos escolhidos no webhook (card e, nos negócios, também o contato) */
async function pickFields(hook: HookRec, kind: 'deal' | 'lead', card: any, contact?: any): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const wanted = hook.cardFields ?? []
  if (!wanted.length) return out
  const none: Awaited<ReturnType<typeof fieldMeta>> = {}
  const [cm, ct] = await Promise.all([fieldMeta(kind).catch(() => none), contact ? fieldMeta('contact').catch(() => none) : Promise.resolve(none)])
  for (const f of wanted) {
    const isContact = f.source === 'contact' || f.code.startsWith('contact:')
    const code = f.code.replace(/^contact:/, '')
    const src = isContact ? contact : card
    if (!src) continue
    const text = fieldText(src[code], (isContact ? ct : cm)[code])
    if (text) out[f.label] = text
  }
  return out
}

// mover o negócio de funil dispara um evento próprio (ONCRMDEALMOVETOCATEGORY); a etapa é conferida na leitura do card
export const isBitrixEvent = (body: any) => typeof body?.event === 'string' && /^ONCRM(LEAD|DEAL|CONTACT)(ADD|UPDATE)$|^ONCRMDEALMOVETOCATEGORY$/i.test(body.event)

/** devolve o lead a prospectar, ou o motivo de ter sido ignorado */
export async function leadFromBitrixEvent(body: any, hook: HookRec): Promise<{ lead?: BitrixLeadIn; ignored?: string }> {
  if (!bitrixConfigured()) return { ignored: 'Webhook de entrada do Bitrix não configurado (Configurações → Bitrix24).' }
  const event = String(body.event).toUpperCase()
  const id = body?.data?.FIELDS?.ID
  if (!id) return { ignored: 'Evento sem ID.' }
  // filtro de etapa: "deal:C2:NEW" / "lead:NEW" (vale só para aquele tipo) ou o ID puro (vale para ambos)
  const raw = hook.prospectStageId.trim()
  // sem funil/etapa configurados o webhook não dispara nada: o contato só é prospectado quando o card cai na etapa definida
  if (!raw) return { ignored: `O webhook “${hook.name}” não tem funil/etapa de disparo configurados (Configurações → Bitrix24).` }
  const m = /^(deal|lead):(.*)$/.exec(raw)
  const only = m ? m[2] : raw
  const onlyKind = m ? m[1] : null
  const kind = event.includes('LEAD') ? 'lead' : event.includes('DEAL') ? 'deal' : 'contact'
  if (only && (kind === 'contact' || (onlyKind && onlyKind !== kind))) return { ignored: `Evento de ${kind} ignorado: o webhook só prospecta ${onlyKind ?? 'itens'} na etapa ${only}.` }
  try {
    if (event.includes('LEAD')) {
      const { result: l } = await call<any>('crm.lead.get', { id })
      if (only && String(l.STATUS_ID) !== only) return { ignored: `Etapa ${l.STATUS_ID} fora do filtro de prospecção.` }
      const lmeta = await fieldMeta('lead').catch(() => ({}) as Record<string, any>)
      const phone = findPhone(l, lmeta)
      return phone ? { lead: { phone, name: fullName(l) ?? nameFrom(l, lmeta) ?? l.TITLE ?? null, bitrixRef: `lead:${id}`, title: l.TITLE ?? null, fields: await pickFields(hook, 'lead', l) } } : { ignored: `Lead ${id} sem telefone válido.` }
    }
    if (event.includes('DEAL')) {
      const { result: d } = await call<any>('crm.deal.get', { id })
      if (only && String(d.STAGE_ID) !== only) return { ignored: `Etapa ${d.STAGE_ID} fora do filtro de prospecção.` }
      // o contato vinculado é opcional: sem ele (ou sem telefone nele) o número vem de campos do próprio card
      const c: any = d.CONTACT_ID ? ((await call<any>('crm.contact.get', { id: d.CONTACT_ID }).catch(() => ({ result: null }))).result ?? null) : null
      const dmeta = await fieldMeta('deal').catch(() => ({}) as Record<string, any>)
      const phone = findPhone(d, dmeta, c)
      const name = (c ? fullName(c) : null) ?? nameFrom(d, dmeta)
      return phone ? { lead: { phone, name, bitrixRef: `deal:${id}`, title: d.TITLE ?? null, fields: await pickFields(hook, 'deal', d, c) } } : { ignored: `Negócio ${id} sem telefone: não há nem no contato vinculado nem em campos do card (telefone, celular, WhatsApp, “número correto”).` }
    }
    const { result: c } = await call<any>('crm.contact.get', { id })
    const phone = phoneOf(c.PHONE)
    return phone ? { lead: { phone, name: fullName(c), bitrixRef: `contact:${id}`, title: null, fields: {} } } : { ignored: `Contato ${id} sem telefone válido.` }
  } catch (e) {
    logEvent('bitrix_intake', `Falha ao ler ${event} #${id}: ${errMsg(e)}`, { level: 'error' })
    return { ignored: errMsg(e) }
  }
}

export interface ImportedCard {
  ref: string
  entity: 'deal' | 'lead'
  title: string | null
  name: string | null
  phone: string | null
  company: string | null
  /** todas as informações preenchidas do card (e do contato, nos negócios), por nome do campo */
  fields: Record<string, string>
}

const SKIP = /^(ID|LEAD_ID|COMPANY_ID|CONTACT_ID|CONTACT_IDS|CREATED_BY_ID|MODIFY_BY_ID|ASSIGNED_BY_ID|DATE_CREATE|DATE_MODIFY|MOVED_BY_ID|MOVED_TIME|LAST_ACTIVITY_BY|LAST_ACTIVITY_TIME|ORIGIN_ID|ORIGINATOR_ID|PHONE|WEB|IM|LINK|UTM_.*|SEARCH_CONTENT|IS_.*|HAS_.*|OPENED|CATEGORY_ID|STAGE_SEMANTIC_ID)$/

/** só estas informações do card vão para a IA (rótulo sem prefixos como "[+]" / "[S]" / "Contato ·") */
const KEEP = [/^telefone/, /^cpf/, /^informacoes extras/, /^numero correto/, /^total$/, /^nome$/, /^estado$/]
const keepLabel = (label: string) => {
  const t = fold(label).replace(/^contato\s*·\s*/, '').replace(/^\s*\[[^\]]*\]\s*/, '').trim()
  return KEEP.some((r) => r.test(t))
}

/** lê um card do Bitrix pelo ID (para preencher a prospecção manual) */
export async function importCard(entity: 'deal' | 'lead', id: string): Promise<ImportedCard> {
  if (!bitrixConfigured()) throw new BitrixError('Webhook de entrada do Bitrix não configurado (Configurações → Bitrix24).')
  const none: Awaited<ReturnType<typeof fieldMeta>> = {}
  const dump = (rec: any, meta: Record<string, any>, prefix: string, out: Record<string, string>) => {
    for (const [code, v] of Object.entries(rec ?? {})) {
      if (SKIP.test(code)) continue
      const text = fieldText(v, meta[code])
      const label = String(meta[code]?.formLabel || meta[code]?.listLabel || meta[code]?.title || code).trim()
      if (text && text !== '0' && keepLabel(label)) out[`${prefix}${label}`.replace(/^Contato · /, '')] = text
    }
  }
  const fields: Record<string, string> = {}
  if (entity === 'lead') {
    const { result: l } = await call<any>('crm.lead.get', { id })
    if (!l) throw new BitrixError(`Lead ${id} não encontrado.`)
    dump(l, await fieldMeta('lead').catch(() => none), '', fields)
    const name = fullName(l) ?? l.TITLE ?? null
    const phone = phoneOf(l.PHONE)
    if (name && !fields['Nome']) fields['Nome'] = name
    if (phone && !fields['Telefone']) fields['Telefone'] = `+${phone}`
    return { ref: `lead:${id}`, entity, title: l.TITLE ?? null, name, phone: findPhone(l, await fieldMeta('lead').catch(() => ({}) as Record<string, any>)) ?? phone, company: l.COMPANY_TITLE ?? null, fields }
  }
  const { result: d } = await call<any>('crm.deal.get', { id })
  if (!d) throw new BitrixError(`Negócio ${id} não encontrado.`)
  dump(d, await fieldMeta('deal').catch(() => none), '', fields)
  let c: any = null
  if (d.CONTACT_ID) {
    c = (await call<any>('crm.contact.get', { id: d.CONTACT_ID }).catch(() => ({ result: null }))).result
    if (c) dump(c, await fieldMeta('contact').catch(() => none), 'Contato · ', fields)
  }
  const dmeta = await fieldMeta('deal').catch(() => ({}) as Record<string, any>)
  const name = (c ? fullName(c) : null) ?? nameFrom(d, dmeta)
  const phone = findPhone(d, dmeta, c)
  if (name && !fields['Nome']) fields['Nome'] = name
  if (phone && !fields['Telefone']) fields['Telefone'] = `+${phone}`
  return { ref: `deal:${id}`, entity, title: d.TITLE ?? null, name, phone, company: c?.COMPANY_TITLE ?? null, fields }
}
