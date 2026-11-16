import { call, bitrixConfigured } from './bitrix'
import { logEvent, type HookRec } from './repo'
import { errMsg, normalizePhone } from './util'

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
const fullName = (o: any) => [o?.NAME, o?.LAST_NAME].filter(Boolean).join(' ').trim() || null

export const isBitrixEvent = (body: any) => typeof body?.event === 'string' && /^ONCRM(LEAD|DEAL|CONTACT)(ADD|UPDATE)$/i.test(body.event)

/** devolve o lead a prospectar, ou o motivo de ter sido ignorado */
export async function leadFromBitrixEvent(body: any, hook: HookRec): Promise<{ lead?: BitrixLeadIn; ignored?: string }> {
  if (!bitrixConfigured()) return { ignored: 'Webhook de entrada do Bitrix não configurado (Configurações → Bitrix24).' }
  const event = String(body.event).toUpperCase()
  const id = body?.data?.FIELDS?.ID
  if (!id) return { ignored: 'Evento sem ID.' }
  // filtro de etapa: "deal:C2:NEW" / "lead:NEW" (vale só para aquele tipo) ou o ID puro (vale para ambos)
  const raw = hook.prospectStageId.trim()
  const m = /^(deal|lead):(.*)$/.exec(raw)
  const only = m ? m[2] : raw
  const onlyKind = m ? m[1] : null
  const kind = event.includes('LEAD') ? 'lead' : event.includes('DEAL') ? 'deal' : 'contact'
  if (only && (kind === 'contact' || (onlyKind && onlyKind !== kind))) return { ignored: `Evento de ${kind} ignorado: o webhook só prospecta ${onlyKind ?? 'itens'} na etapa ${only}.` }
  try {
    if (event.includes('LEAD')) {
      const { result: l } = await call<any>('crm.lead.get', { id })
      if (only && String(l.STATUS_ID) !== only) return { ignored: `Etapa ${l.STATUS_ID} fora do filtro de prospecção.` }
      const phone = phoneOf(l.PHONE)
      return phone ? { lead: { phone, name: fullName(l) ?? l.TITLE ?? null, bitrixRef: `lead:${id}`, title: l.TITLE ?? null } } : { ignored: `Lead ${id} sem telefone válido.` }
    }
    if (event.includes('DEAL')) {
      const { result: d } = await call<any>('crm.deal.get', { id })
      if (only && String(d.STAGE_ID) !== only) return { ignored: `Etapa ${d.STAGE_ID} fora do filtro de prospecção.` }
      if (!d.CONTACT_ID) return { ignored: `Negócio ${id} sem contato vinculado.` }
      const { result: c } = await call<any>('crm.contact.get', { id: d.CONTACT_ID })
      const phone = phoneOf(c.PHONE)
      return phone ? { lead: { phone, name: fullName(c), bitrixRef: `deal:${id}`, title: d.TITLE ?? null } } : { ignored: `Contato do negócio ${id} sem telefone válido.` }
    }
    const { result: c } = await call<any>('crm.contact.get', { id })
    const phone = phoneOf(c.PHONE)
    return phone ? { lead: { phone, name: fullName(c), bitrixRef: `contact:${id}`, title: null } } : { ignored: `Contato ${id} sem telefone válido.` }
  } catch (e) {
    logEvent('bitrix_intake', `Falha ao ler ${event} #${id}: ${errMsg(e)}`, { level: 'error' })
    return { ignored: errMsg(e) }
  }
}
