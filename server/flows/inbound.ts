import { MANUAL_KINDS, type Instance } from '@shared/types'
import { addMessage, convRaw, createConversation, createLead, findConversation, getConversation, getInstance, getLead, leadByPhone, listInstances, listMessages, logEvent, messageExists, operationSettings, patchConversation, setLeadStatus } from '../repo'
import { digits, normalizePhone } from '../util'
import * as wa from '../whatsapp/manager'
import { fileOf } from '../whatsapp/media'
import type { Incoming } from '../whatsapp/manager'
import { manualOf } from '../agent/prompt'
import { classifyReply, contextOf } from './classify'
import { agentMessages, confirmText, reAskText, respond, sendFixed } from './converse'
import { finishConversation } from './outcome'
import { isHostileText, scheduleAssess, touchReplyTime } from './triage'

/** junta mensagens seguidas do cliente: só responde depois de `debounceSeconds` de silêncio */
const timers = new Map<string, ReturnType<typeof setTimeout>>()

const HUMAN_RE = /\b(atendente|humano|pessoa de verdade|falar com (uma )?pessoa|falar com algu[eé]m|gerente|supervisor)\b/i
const OPTOUT_RE = /(parar|pare |descadastr|spam|bloque|n[aã]o (me )?(envie|mande|chame|ligue)|me tire|me remova|sair da lista)/i

/** últimas mensagens da conversa (sem avisos do sistema), para a IA julgar a resposta do cliente no contexto */
function lastAgentText(convId: string) {
  return contextOf(listMessages(convId, 12).filter((m) => m.author !== 'system').map((m) => ({ who: m.direction === 'in' ? ('lead' as const) : ('agent' as const), text: m.text })))
}

export async function onIncoming(m: Incoming) {
  if (messageExists(m.waId)) return
  const inst = getInstance(m.instanceId)
  if (!inst) return

  // conversa pelo número que recebeu; senão, qualquer número (o cliente pode responder ao número antigo)
  let conv = findConversation(m.instanceId, m.jids)
  if (!conv) {
    for (const other of listInstances().filter((i) => i.id !== m.instanceId)) {
      conv = findConversation(other.id, m.jids)
      if (conv) break
    }
  }
  // as conversas só nascem da prospecção feita pelos números da operação (leads vindos do Bitrix): o resto é ignorado
  if (!conv) {
    logEvent('inbound_unknown', `Mensagem de ${m.pushName ?? m.jids[0]} ignorada: número não faz parte da prospecção.`, { data: { jids: m.jids, instanceId: m.instanceId } })
    return
  }

  const text = m.text || (m.kind === 'audio' ? '(áudio — o agente não ouve áudios)' : m.kind === 'image' ? '(imagem)' : '(mensagem sem texto)')
  const msgId = addMessage({ conversationId: conv.id, direction: 'in', author: 'lead', kind: m.kind, text, waId: m.waId, ts: m.ts, media: m.media })
  if (m.media) void fileOf(msgId).catch(() => undefined) // guarda uma cópia agora: o WhatsApp apaga a mídia do servidor depois de um tempo
  const raw = convRaw(conv.id)
  patchConversation(conv.id, { unanswered: 0, nextActionAt: null, ...(m.lid && !raw?.lid ? { lid: m.lid } : {}), ...(raw && !raw.first_reply_at ? { firstReplyAt: m.ts } : {}) })
  setLeadStatus(conv.leadId, 'replied')
  void wa.markRead(conv.instanceId ?? m.instanceId, m.key)
  touchReplyTime(conv.id) // "demora para responder" (sem IA)
  if (!conv.imported) scheduleAssess(conv.id) // hostilidade, entendimento e triagem (agrupa respostas seguidas)

  // conversa encerrada que recebe resposta: só volta se a falha foi "sem resposta"; recusas e pedidos de parada ficam encerrados
  if (conv.mode === 'closed') {
    if (conv.outcomeKind !== 'no_response') return
    patchConversation(conv.id, { mode: 'agent', outcome: null, outcomeKind: null, outcomeNote: '', closedAt: null })
    setLeadStatus(conv.leadId, 'replied')
    addMessage({ conversationId: conv.id, direction: 'out', author: 'system', kind: 'other', text: 'Conversa reaberta: o cliente respondeu.' })
    conv = getConversation(conv.id)!
  }
  if (conv.mode === 'human') return // só registra; o atendente responde pela interface
  if (!inst.agent.enabled) return

  const lead = getLead(conv.leadId)
  // SDR manual: não há confirmação de identidade obrigatória; qualquer resposta já segue a conversa
  if (conv.stage === 'confirming' && lead && manualOf(lead)?.kind === 'sdr' && !manualOf(lead)?.confirm) {
    patchConversation(conv.id, { stage: 'engaged' })
    conv.stage = 'engaged'
  }
  // prospecção manual com instrução PERSONALIZADA da equipe: a instrução vale já na 1ª resposta do cliente,
  // então não há reconfirmação com texto fixo (que ignoraria a instrução); a IA responde seguindo a ordem
  const man = lead ? manualOf(lead) : null
  if (conv.stage === 'confirming' && man && !man.confirm && man.instruction.trim() !== (MANUAL_KINDS.find((k) => k.value === man.kind)?.instruction ?? '')) {
    const v0 = m.text ? await classifyReply(m.text, 'confirming', lastAgentText(conv.id)) : 'neutral'
    if (v0 !== 'wrong' && v0 !== 'stop') {
      patchConversation(conv.id, { stage: 'engaged' })
      conv.stage = 'engaged'
    }
  }
  const stage = conv.stage
  if (m.kind !== 'text' && m.kind !== 'other' && !m.text) {
    // áudio/imagem sem texto: sem como avaliar; segue como mensagem neutra
    if (stage === 'confirming') return void (await reaskOrContinue(conv.id, inst, conv.leadName))
  }
  const verdict = m.text ? await classifyReply(m.text, stage, lastAgentText(conv.id)) : 'neutral'

  // xingamento/grosseria: o motivo do encerramento é a agressividade, não "número errado" nem "resposta negativa"
  if ((verdict === 'wrong' || verdict === 'stop') && m.text && isHostileText(m.text)) {
    await finishConversation(conv.id, 'failed', OPTOUT_RE.test(m.text) ? 'opt_out' : 'declined', `O cliente foi agressivo e xingou: “${m.text.slice(0, 120)}”`)
    return void scheduleAssess(conv.id, 500) // reavalia já com o encerramento gravado
  }
  if (verdict === 'wrong') return void (await finishConversation(conv.id, 'failed', 'wrong_contact', 'O cliente disse que não é a pessoa / número errado'))
  if (verdict === 'stop') return void (await finishConversation(conv.id, 'failed', OPTOUT_RE.test(m.text) ? 'opt_out' : 'declined', `Resposta negativa: “${m.text.slice(0, 120)}”`))

  if (stage === 'confirming') {
    if (verdict === 'yes') {
      patchConversation(conv.id, { stage: 'engaged' })
      const manual = lead ? manualOf(lead) : null
      return schedule(
        conv.id,
        manual
          ? `O cliente acabou de CONFIRMAR a identidade (respondeu "Sim"). Agradeça em uma frase e já entre no assunto da prospecção manual (finalidade: ${manual.kind}), seguindo a instrução da equipe e o tom definido. Não use a abordagem padrão de SDR nem fale de processos judiciais se isso não fizer parte da instrução.`
          : agentMessages(inst).afterConfirm,
      )
    }
    // não entendeu a resposta: pede o Sim/Não de novo (no máximo 2 vezes)
    const asked = listMessages(conv.id, 40).filter((x) => x.direction === 'out' && x.author === 'agent').length
    if (asked >= 3) return void (await finishConversation(conv.id, 'failed', 'other', 'Não confirmou a identidade (Sim/Não)'))
    if (asked === 0) return void (await sendFixed(conv.id, confirmText(inst, conv.leadName)))
    return void (await reaskOrContinue(conv.id, inst, conv.leadName))
  }

  if (HUMAN_RE.test(m.text)) {
    patchConversation(conv.id, { mode: 'human', needsHuman: true, nextActionAt: null })
    logEvent('needs_human', `O cliente pediu atendimento humano: “${m.text.slice(0, 120)}”`, { conversationId: conv.id, level: 'warn' })
    return
  }
  schedule(conv.id)
}

/** resposta que não é Sim/Não: reconfirma (se o agente tem isso ligado) ou segue a conversa direto, sem insistir */
async function reaskOrContinue(convId: string, inst: Instance, leadName: string | null) {
  if (inst.agent.reaskEnabled !== false) return sendFixed(convId, reAskText(inst, leadName))
  patchConversation(convId, { stage: 'engaged' })
  schedule(convId)
}

function schedule(convId: string, instruction?: string) {
  clearTimeout(timers.get(convId))
  // prospecção manual (equipe olhando ao vivo): junta mensagens por no máximo 2 s
  const c = getConversation(convId)
  const l = c && getLead(c.leadId)
  const debounce = l && manualOf(l) ? Math.min(2, operationSettings().debounceSeconds) : operationSettings().debounceSeconds
  const wait = instruction ? 0 : Math.max(0, debounce) * 1000
  timers.set(
    convId,
    setTimeout(() => {
      timers.delete(convId)
      void respond(convId, { instruction })
    }, wait),
  )
}
