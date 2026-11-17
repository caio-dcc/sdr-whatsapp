import type { DispatchCard, DispatchList, LeadStatus } from '@shared/types'
import { call, bitrixConfigured, fieldMeta, BitrixError } from './bitrix'
import { findPhone, importCard } from './bitrixIntake'
import { all } from './db'
import { enqueueLead, pickupPending, stopQueue } from './flows/outbound'
import * as repo from './repo'
import { errMsg } from './util'

/*
 * Lista de disparos: os cards de UMA etapa de UM funil do Bitrix, em ordem (do mais antigo ao mais novo), prospectados
 * um a um pela fila de prospecção (intervalo aleatório, horário comercial e escolha do número já existentes).
 */

const MAX_CARDS = 150
const fullName = (o: any) => [o?.NAME, o?.LAST_NAME].filter(Boolean).join(' ').trim() || null

async function listAll(method: string, params: Record<string, unknown>, max: number): Promise<any[]> {
  const out: any[] = []
  let start = 0
  for (let page = 0; page < 10 && out.length < max; page++) {
    const r = await call<any[]>(method, { ...params, start })
    out.push(...(Array.isArray(r.result) ? r.result : []))
    if (r.next === undefined) break
    start = r.next
  }
  return out.slice(0, max)
}

/** cards da etapa, em ordem de criação, com o telefone já resolvido e a situação do contato no sistema */
export async function listStageCards(entity: 'deal' | 'lead', pipelineId: string, stageId: string): Promise<DispatchList> {
  if (!bitrixConfigured()) throw new BitrixError('Webhook de entrada do Bitrix não configurado (Configurações → Bitrix24).')
  const meta = await fieldMeta(entity).catch(() => ({}) as Record<string, any>)
  const cards: DispatchCard[] = []
  if (entity === 'lead') {
    const rows = await listAll('crm.lead.list', { filter: { STATUS_ID: stageId }, select: ['*', 'PHONE', 'UF_*'], order: { ID: 'ASC' } }, MAX_CARDS)
    for (const l of rows) cards.push(toCard('lead', l, findPhone(l, meta), fullName(l) ?? l.TITLE ?? null))
  } else {
    const rows = await listAll('crm.deal.list', { filter: { CATEGORY_ID: pipelineId, STAGE_ID: stageId }, select: ['*', 'UF_*'], order: { ID: 'ASC' } }, MAX_CARDS)
    const ids = [...new Set(rows.map((d) => String(d.CONTACT_ID ?? '')).filter((x) => x && x !== '0'))]
    const contacts = new Map<string, any>()
    for (let i = 0; i < ids.length; i += 50) {
      const part = await call<any[]>('crm.contact.list', { filter: { ID: ids.slice(i, i + 50) }, select: ['ID', 'NAME', 'LAST_NAME', 'PHONE'] }).catch(() => ({ result: [] as any[] }))
      for (const c of part.result) contacts.set(String(c.ID), c)
    }
    for (const d of rows) {
      const c = contacts.get(String(d.CONTACT_ID))
      cards.push(toCard('deal', d, findPhone(d, meta, c), (c ? fullName(c) : null) ?? d.TITLE ?? null))
    }
  }
  // situação de cada número no sistema (ainda não disparado / na fila / contatado / respondeu…)
  const phones = [...new Set(cards.map((c) => c.phone).filter((p): p is string => !!p))]
  const status = new Map<string, LeadStatus>()
  for (let i = 0; i < phones.length; i += 400) {
    const part = phones.slice(i, i + 400)
    for (const r of all<{ phone: string; status: LeadStatus }>(`SELECT phone, status FROM leads WHERE phone IN (${part.map(() => '?').join(',')})`, ...part)) status.set(r.phone, r.status)
  }
  for (const c of cards) c.status = (c.phone && status.get(c.phone)) || null
  return { cards, truncated: cards.length >= MAX_CARDS, importing }
}

const toCard = (entity: 'deal' | 'lead', rec: any, phone: string | null, name: string | null): DispatchCard => ({ ref: `${entity}:${rec.ID}`, entity, title: rec.TITLE ?? null, name, phone, status: null })

let importing = 0
/** leituras em segundo plano em andamento, por agente (para o botão "Parar disparos" interromper a importação dos cards) */
const runs = new Map<string, Set<{ cancelled: boolean }>>()

/** lista fictícia: cria N contatos de teste e os coloca na fila do agente (sem WhatsApp, sem Bitrix) */
export function startTestDispatch(agentId: string, count: number): number {
  const agent = repo.getAgent(agentId)
  if (!agent) throw new Error('Agente não encontrado.')
  const ids = repo.createTestLeads(Math.max(1, Math.min(30, count)))
  for (const id of ids) {
    repo.setLeadAgent(id, agent.id)
    repo.setLeadPaused([id], false)
    enqueueLead(id)
  }
  repo.logEvent('first_contact', `Lista fictícia de ${ids.length} contato(s) colocada na fila do agente “${agent.label}” (teste).`)
  return ids.length
}

/** para os disparos do agente (ou de todos): interrompe a leitura dos cards e tira os contatos da fila. Devolve quantos saíram da fila. */
export function stopDispatch(agentId?: string): number {
  for (const [id, set] of runs) if (!agentId || id === agentId) for (const r of set) r.cancelled = true
  const n = stopQueue(agentId)
  repo.logEvent('first_contact', `Disparos parados pela equipe${agentId ? ` (agente “${repo.getAgent(agentId)?.label ?? agentId}”)` : ''}: ${n} contato(s) saíram da fila.`)
  return n
}

/**
 * Coloca os cards na fila de prospecção NA ORDEM recebida. A leitura de cada card no Bitrix é lenta, então roda em
 * segundo plano; a tela acompanha pelo status de cada contato. Devolve quantos foram aceitos para processar.
 */
export function startDispatch(refs: string[], agentId: string): number {
  const agent = repo.getAgent(agentId)
  if (!agent) throw new Error('Agente não encontrado.')
  if (!agent.instanceIds.length) throw new Error(`O agente “${agent.label}” não tem nenhum número. Vincule um número a ele em Conexões de WhatsApp.`)
  const list = refs.filter((r) => /^(deal|lead):\d{1,12}$/.test(r)).slice(0, MAX_CARDS)
  if (!list.length) return 0
  importing += list.length
  const run = { cancelled: false }
  runs.set(agent.id, (runs.get(agent.id) ?? new Set()).add(run))
  void (async () => {
    let queued = 0
    for (const ref of list) {
      if (run.cancelled) {
        importing--
        continue
      }
      try {
        const [entity, id] = ref.split(':') as ['deal' | 'lead', string]
        const card = await importCard(entity, id)
        if (run.cancelled) continue
        if (!card.phone) {
          repo.logEvent('bitrix_intake', `Disparos: card ${ref} sem telefone válido; pulado.`, { level: 'warn' })
          continue
        }
        const r = repo.createLead({ phone: card.phone, name: card.name, source: 'bitrix', data: card.title ? { bitrix: card.title } : {} })
        repo.patchLead(r.lead.id, { bitrixId: ref, data: Object.keys(card.fields).length ? { card: card.fields } : {} })
        if (!r.created) {
          const can = repo.prospectable(r.lead.id)
          if (!can.ok) {
            repo.logEvent('bitrix_intake', `Disparos: card ${ref} (${card.name ?? card.phone}) não foi disparado: ${can.why}.`)
            continue
          }
          repo.setLeadStatus(r.lead.id, 'new')
        }
        repo.setLeadAgent(r.lead.id, agent.id)
        repo.setLeadPaused([r.lead.id], false)
        enqueueLead(r.lead.id)
        queued++
      } catch (e) {
        repo.logEvent('bitrix_intake', `Disparos: falha ao ler o card ${ref}: ${errMsg(e)}`, { level: 'error' })
      } finally {
        importing--
      }
    }
    runs.get(agent.id)?.delete(run)
    if (run.cancelled) return
    repo.logEvent('first_contact', `Lista de disparos do agente “${agent.label}”: ${queued} de ${list.length} card(s) entraram na fila, em ordem.`)
    pickupPending()
  })()
  return list.length
}
