import type { Instance } from '@shared/types'
import { createConversation, activeConversationForLead, addMessage, deleteConversation, getInstance, getLead, listInstances, logEvent, operationSettings, pendingLeads, setLeadStatus, getConversation } from '../repo'
import { errMsg, rand, sleep } from '../util'
import * as wa from '../whatsapp/manager'
import { confirmText, inBusinessHours, sendFixed } from './converse'

/*
 * Prospecção ativa. Os leads entram numa fila única e são contatados um a um, com intervalo aleatório (reduz risco
 * de bloqueio) e só dentro do horário comercial, se configurado. Cada lead vai para o número com menos envios no dia;
 * se um número cair ou falhar no envio, o lead PULA para o próximo número conectado.
 */

const queue: string[] = []
let running = false

/** número que vai iniciar a próxima conversa: conectado, ligado, com agente ativo e abaixo do limite diário */
export function pickInstance(exclude: string[] = []): Instance | null {
  const limit = operationSettings().dailyLimitPerNumber
  return (
    listInstances()
      .filter((n) => n.enabled && n.agent.enabled && n.status === 'open' && !exclude.includes(n.id) && wa.isOpen(n.id) && (limit <= 0 || n.sentToday < limit))
      .sort((a, b) => a.sentToday - b.sentToday || a.priority - b.priority)[0] ?? null
  )
}

export function enqueueLead(leadId: string) {
  if (queue.includes(leadId)) return
  const lead = getLead(leadId)
  if (!lead || lead.status !== 'new') return
  queue.push(leadId)
  setLeadStatus(leadId, 'queued')
  if (!running) void work()
}

async function work() {
  if (running) return
  running = true
  try {
    while (queue.length) {
      const leadId = queue.shift()!
      const outcome = await contactLead(leadId).catch((e) => {
        logEvent('first_contact', `Falha no primeiro contato: ${errMsg(e)}`, { level: 'error' })
        return 'error' as const
      })
      // sem número / fora do horário: volta a "novo"; o agendador tenta de novo
      if (outcome === 'retry' || outcome === 'error') setLeadStatus(leadId, 'new')
      if (outcome === 'retry') {
        for (const id of queue.splice(0)) setLeadStatus(id, 'new')
        break
      }
      if (queue.length) {
        const op = operationSettings()
        await sleep(rand(op.firstContactGapMin, op.firstContactGapMax) * 1000)
      }
    }
  } finally {
    running = false
  }
}

type Result = 'sent' | 'retry' | 'skipped' | 'error'

async function contactLead(leadId: string): Promise<Result> {
  const lead = getLead(leadId)
  if (!lead || lead.status !== 'queued') return 'skipped'
  if (activeConversationForLead(lead.id)) return 'skipped'
  if (!inBusinessHours()) return 'retry'

  const tried: string[] = []
  for (let attempt = 0; attempt < 4; attempt++) {
    const inst = pickInstance(tried)
    if (!inst) {
      logEvent('first_contact', tried.length ? 'Todos os números conectados falharam neste contato: o lead volta para a fila.' : 'Nenhum número conectado (ou todos no limite diário): o contato fica na fila.', { level: 'warn' })
      return 'retry'
    }
    tried.push(inst.id)
    let resolved
    try {
      resolved = await wa.resolveJid(inst.id, lead.phone)
    } catch (e) {
      logEvent('fallback', `Número "${inst.label}" indisponível para contatar ${lead.phone} (${errMsg(e)}); tentando outro número.`, { level: 'warn' })
      continue
    }
    if (!resolved) {
      setLeadStatus(lead.id, 'invalid')
      logEvent('first_contact', `${lead.phone} não está no WhatsApp.`, { level: 'warn' })
      return 'skipped'
    }
    const conv = createConversation({ leadId: lead.id, instanceId: inst.id, jid: resolved.jid, lid: resolved.lid })
    addMessage({ conversationId: conv.id, direction: 'out', author: 'system', kind: 'other', text: `Prospecção iniciada pelo número "${inst.label}"${inst.phone ? ` (+${inst.phone})` : ''}.` })
    try {
      await sendFixed(conv.id, confirmText(getInstance(inst.id) ?? inst, lead.name))
    } catch (e) {
      // nada foi enviado: remove a conversa e o lead pula para o próximo número
      if (!getConversation(conv.id)?.lastMessagePreview) deleteConversation(conv.id)
      logEvent('fallback', `Envio falhou pelo número "${inst.label}" (${errMsg(e)}); o lead pula para outro número.`, { level: 'warn' })
      continue
    }
    setLeadStatus(lead.id, 'contacted')
    logEvent('first_contact', `Confirmação enviada a ${lead.name ?? lead.phone} pelo número "${inst.label}".`, { conversationId: conv.id })
    return 'sent'
  }
  return 'retry'
}

/** leads "novos" aguardando contato (ex.: nenhum número estava conectado quando chegaram) */
export function pickupPending() {
  for (const id of pendingLeads()) enqueueLead(id)
}

export function resetQueued() {
  for (const id of queue.splice(0)) setLeadStatus(id, 'new')
}
