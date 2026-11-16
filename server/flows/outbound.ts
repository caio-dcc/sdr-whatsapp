import { DEFAULT_MESSAGES, MANUAL_KINDS, fillMessage, type Instance } from '@shared/types'
import { defaultOpening } from '../agent/opening'
import { manualOf } from '../agent/prompt'
import { createConversation, activeConversationForLead, addMessage, deleteConversation, getAgent, getInstance, getLead, hookInstanceIds, leadAgentId, listInstances, logEvent, operationSettings, pendingLeads, setLeadStatus, getConversation, patchConversation } from '../repo'
import { errMsg, rand, sleep } from '../util'
import * as wa from '../whatsapp/manager'
import { hasLlm } from '../agent/llm'
import { agentMessages, agentOpening, confirmText, inBusinessHours, manualOpening, sendFixed, sendFixedParts } from './converse'

/*
 * Prospecção ativa. Os leads entram numa fila única e são contatados um a um, com intervalo aleatório (reduz risco
 * de bloqueio) e só dentro do horário comercial, se configurado. Cada lead vai para o número com menos envios no dia;
 * se um número cair ou falhar no envio, o lead PULA para o próximo número conectado.
 */

const queue: string[] = []
let running = false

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
        await sleep(rand(op.firstContactGapMin, op.firstContactGapMax) * 1000)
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
      const base = confirmText(used, lead.name)
      // 1ª mensagem, por prioridade:
      //  1. orientação de abertura escrita na prospecção manual → a IA escreve a mensagem (nunca é enviada literalmente);
      //  2. instrução manual personalizada → a IA escreve a abertura (a instrução da equipe prevalece sobre o agente);
      //  3. abertura PADRÃO (2 balões) quando há dados do processo (formulário, card ou webhook) e o agente não personalizou o texto;
      //  4. só nome e telefone (ex.: webhook de saída do Bitrix) → a IA deduz a função pelo agente; senão o texto do agente.
      const own = manual?.opening?.trim()
      const customInstruction = !!manual && manual.instruction.trim() !== (MANUAL_KINDS.find((k) => k.value === manual.kind)?.instruction ?? '')
      const agentTouched = agentMessages(used).confirm.trim() !== DEFAULT_MESSAGES.confirm
      const std = !own && !customInstruction && !agentTouched ? defaultOpening(used, lead) : null
      if (manual?.kind === 'sdr') patchConversation(conv.id, { stage: 'engaged' }) // SDR: sem confirmação de identidade obrigatória
      if (manual?.confirm && manual.kind !== 'sdr') {
        // a equipe pediu confirmação de identidade: vai o texto de confirmação do agente (Sim/Não) e a conversa fica em "confirmando";
        // com o "Sim" o agente entra no assunto da prospecção
        await sendFixed(conv.id, base)
      } else if (std) {
        await sendFixedParts(conv.id, std)
        // a pergunta é "já tem conhecimento?" (não Sim/Não): o agente responde livremente desde a 1ª resposta
        patchConversation(conv.id, { stage: 'engaged' })
      } else {
        if (!own && hasLlm() && (manual || !agentTouched)) logEvent('first_contact', `Escrevendo a abertura com a IA para ${lead.name ?? lead.phone}… (até 25 s)`)
        // "Como abrir a conversa" (own) é uma ORIENTAÇÃO para a IA, nunca o texto enviado: a IA escreve a mensagem
        const text = manual
          ? await manualOpening(used, conv.id, base)
          : agentTouched
            ? base
            : await agentOpening(used, conv.id, base)
        await sendFixed(conv.id, text)
      }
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
