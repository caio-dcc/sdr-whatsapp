import type { Instance } from '@shared/types'
import { manualOf } from '../agent/prompt'
import { createConversation, activeConversationForLead, addMessage, deleteConversation, getAgent, getInstance, getLead, hookInstanceIds, leadAgentId, listInstances, logEvent, operationSettings, pendingLeads, setLeadPaused, setLeadStatus, waitingLeadIds, getConversation, patchConversation } from '../repo'
import { errMsg, rand, sleep } from '../util'
import * as wa from '../whatsapp/manager'
import { buildOpening, confirmText, inBusinessHours, sendFixed, sendFixedParts } from './converse'

/*
 * Prospecção ativa. Os leads entram numa fila única e são contatados um a um, com intervalo aleatório (reduz risco
 * de bloqueio) e só dentro do horário comercial, se configurado. Cada lead vai para o número com menos envios no dia;
 * se um número cair ou falhar no envio, o lead PULA para o próximo número conectado.
 */

const queue: string[] = []
let running = false

/** estado do disparador (para a aba Fila do agente) */
export const queueState = () => ({ running, waiting: queue.length })

/** número que vai iniciar a próxima conversa: conectado, ligado, com agente ativo e abaixo do limite diário */
export function pickInstance(exclude: string[] = [], agentId?: string | null, allowed: string[] = []): Instance | null {
  const limit = operationSettings().dailyLimitPerNumber
  return (
    listInstances()
      .filter((n) => n.enabled && n.agent.enabled && (!agentId || n.agentId === agentId) && (!allowed.length || allowed.includes(n.id)) && n.status === 'open' && !exclude.includes(n.id) && wa.isOpen(n.id) && (limit <= 0 || n.sentToday < limit))
      .sort((a, b) => a.sentToday - b.sentToday || a.priority - b.priority)[0] ?? null
  )
}

/** prospecção manual pode citar outra empresa só nesta conversa */
const withCompany = (inst: Instance, company?: string): Instance => (company?.trim() ? { ...inst, agent: { ...inst.agent, company: company.trim() } } : inst)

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
      if (outcome === 'retry' || outcome === 'error' || outcome === 'wait') setLeadStatus(leadId, 'new')
      if (outcome === 'wait') continue
      if (outcome === 'retry') {
        for (const id of queue.splice(0)) setLeadStatus(id, 'new')
        break
      }
      if (queue.length) {
        const op = operationSettings()
        // lista fictícia: intervalo curto (2–4 s) para o teste não demorar
        await sleep(getLead(leadId)?.source === 'teste' ? rand(2, 4) * 1000 : rand(op.firstContactGapMin, op.firstContactGapMax) * 1000)
      }
    }
  } finally {
    running = false
  }
}

/** wait: os números deste lead (do webhook ou do agente pedido) não estão disponíveis agora (não trava os leads de outros agentes) */
type Result = 'sent' | 'retry' | 'wait' | 'skipped' | 'error'

async function contactLead(leadId: string): Promise<Result> {
  const lead = getLead(leadId)
  if (!lead || lead.status !== 'queued') return 'skipped'
  if (activeConversationForLead(lead.id)) {
    logEvent('first_contact', `Nada enviado a ${lead.name ?? lead.phone}: já existe uma conversa ativa com este número (encerre-a ou exclua-a e inicie de novo).`, { level: 'warn' })
    return 'skipped'
  }
  if (lead.source === 'teste') return contactTestLead(leadId)
  if (!inBusinessHours()) return 'retry'
  const agentId = leadAgentId(lead.id) // agente pedido explicitamente na requisição (?agent=), se houve
  const allowed = hookInstanceIds(lead.id) // números escolhidos no webhook/funil/etapa de origem (vazio = qualquer)

  const tried: string[] = []
  for (let attempt = 0; attempt < 4; attempt++) {
    const inst = pickInstance(tried, agentId, allowed)
    if (!inst && (agentId || allowed.length) && !tried.length) {
      const who = agentId ? `do agente “${getAgent(agentId)?.label}”` : 'escolhido(s) neste webhook'
      logEvent('first_contact', `Nenhum número ${who} conectado (ou todos no limite diário): o lead de ${lead.name ?? lead.phone} espera na fila.`, { level: 'warn' })
      return 'wait'
    }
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
      const manual = manualOf(lead)
      const used = withCompany(getInstance(inst.id) ?? inst, manual?.company)
      // 1ª mensagem: a decisão (confirmação, IA, abertura padrão…) fica em converse.ts/buildOpening, a mesma do playground dos agentes
      const opening = await buildOpening(used, lead, conv, (type, text, level) => logEvent(type, text, { conversationId: conv.id, level }))
      if (manual?.kind === 'sdr') patchConversation(conv.id, { stage: 'engaged' }) // SDR: sem confirmação de identidade obrigatória
      if (opening.parts.length > 1) await sendFixedParts(conv.id, opening.parts)
      else await sendFixed(conv.id, opening.parts[0])
      // abertura padrão: a pergunta é "já tem conhecimento?" (não Sim/Não), o agente responde livremente desde a 1ª resposta
      if (opening.stage === 'engaged') patchConversation(conv.id, { stage: 'engaged' })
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

/** lead da lista fictícia: passa pela mesma fila e gera a conversa com a 1ª mensagem do agente, mas NADA vai ao WhatsApp */
function contactTestLead(leadId: string): Result {
  const lead = getLead(leadId)
  const agent = getAgent(leadAgentId(leadId))
  if (!lead || !agent) return 'skipped'
  const inst = agent.instanceIds[0] ? getInstance(agent.instanceIds[0]) : undefined
  const conv = createConversation({ leadId, instanceId: inst?.id ?? null, jid: `teste-${leadId}@s.whatsapp.net`, lid: null })
  addMessage({ conversationId: conv.id, direction: 'out', author: 'system', kind: 'other', text: 'Disparo FICTÍCIO (lista de teste): nada foi enviado ao WhatsApp.' })
  const fake = { agent: { name: agent.name, company: agent.company, messages: agent.messages } } as unknown as Instance
  addMessage({ conversationId: conv.id, direction: 'out', author: 'agent', text: confirmText(fake, lead.name?.replace('[TESTE] ', '') ?? null) })
  patchConversation(conv.id, { stage: 'engaged' })
  setLeadStatus(leadId, 'contacted')
  logEvent('first_contact', `Disparo fictício a ${lead.name} (lista de teste; nada enviado).`, { conversationId: conv.id })
  return 'sent'
}

/** leads "novos" aguardando contato (ex.: nenhum número estava conectado quando chegaram) */
export function pickupPending() {
  for (const id of pendingLeads()) enqueueLead(id)
}

/**
 * Para os disparos: esvazia a fila em memória e marca como "parados" os leads que ainda não receberam a 1ª mensagem
 * (continuam "novos", mas o agendador não os recoloca na fila). Quem já está sendo enviado agora termina o envio.
 * Sem agente = todos. Devolve quantos contatos saíram da fila.
 */
export function stopQueue(agentId?: string): number {
  const ids = new Set(waitingLeadIds(agentId))
  for (let i = queue.length - 1; i >= 0; i--) if (ids.has(queue[i])) queue.splice(i, 1)
  setLeadPaused([...ids], true)
  for (const id of ids) if (getLead(id)?.status === 'queued') setLeadStatus(id, 'new')
  return ids.size
}

export function resetQueued() {
  for (const id of queue.splice(0)) setLeadStatus(id, 'new')
}
