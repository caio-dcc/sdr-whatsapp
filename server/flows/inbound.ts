import { addMessage, convRaw, createConversation, createLead, findConversation, getConversation, getInstance, leadByPhone, listInstances, listMessages, logEvent, messageExists, operationSettings, patchConversation, setLeadStatus } from '../repo'
import { digits, normalizePhone } from '../util'
import * as wa from '../whatsapp/manager'
import { fileOf } from '../whatsapp/media'
import type { Incoming } from '../whatsapp/manager'
import { classifyReply } from './classify'
import { confirmText, reAskText, respond, sendFixed } from './converse'
import { finishConversation } from './outcome'
import { scheduleAssess, touchReplyTime } from './triage'

/** junta mensagens seguidas do cliente: só responde depois de `debounceSeconds` de silêncio */
const timers = new Map<string, ReturnType<typeof setTimeout>>()

const HUMAN_RE = /\b(atendente|humano|pessoa de verdade|falar com (uma )?pessoa|falar com algu[eé]m|gerente|supervisor)\b/i
const OPTOUT_RE = /(parar|pare |descadastr|spam|bloque|n[aã]o (me )?(envie|mande|chame|ligue)|me tire|me remova|sair da lista)/i

function lastAgentText(convId: string) {
  return [...listMessages(convId, 12)].reverse().find((m) => m.direction === 'out' && m.author !== 'system')?.text ?? ''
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

  const stage = conv.stage
  if (m.kind !== 'text' && m.kind !== 'other' && !m.text) {
    // áudio/imagem sem texto: sem como avaliar; segue como mensagem neutra
    if (stage === 'confirming') return void (await sendFixed(conv.id, reAskText(conv.leadName)))
  }
  const verdict = m.text ? await classifyReply(m.text, stage, lastAgentText(conv.id)) : 'neutral'

  if (verdict === 'wrong') return void (await finishConversation(conv.id, 'failed', 'wrong_contact', 'O cliente disse que não é a pessoa / número errado'))
  if (verdict === 'stop') return void (await finishConversation(conv.id, 'failed', OPTOUT_RE.test(m.text) ? 'opt_out' : 'declined', `Resposta negativa: “${m.text.slice(0, 120)}”`))

  if (stage === 'confirming') {
    if (verdict === 'yes') {
      patchConversation(conv.id, { stage: 'engaged' })
      return schedule(conv.id, 'O cliente acabou de CONFIRMAR a identidade (respondeu "Sim"). Agradeça em uma frase, apresente-se brevemente e pergunte como pode ajudar, mencionando que a equipe pode orientar sobre processos judiciais.')
    }
    // não entendeu a resposta: pede o Sim/Não de novo (no máximo 2 vezes)
    const asked = listMessages(conv.id, 40).filter((x) => x.direction === 'out' && x.author === 'agent').length
    if (asked >= 3) return void (await finishConversation(conv.id, 'failed', 'other', 'Não confirmou a identidade (Sim/Não)'))
    return void (await sendFixed(conv.id, asked === 0 ? confirmText(inst, conv.leadName) : reAskText(conv.leadName)))
  }

  if (HUMAN_RE.test(m.text)) {
    patchConversation(conv.id, { mode: 'human', needsHuman: true, nextActionAt: null })
    logEvent('needs_human', `O cliente pediu atendimento humano: “${m.text.slice(0, 120)}”`, { conversationId: conv.id, level: 'warn' })
    return
  }
  schedule(conv.id)
}

function schedule(convId: string, instruction?: string) {
  clearTimeout(timers.get(convId))
  const wait = instruction ? 0 : Math.max(0, operationSettings().debounceSeconds) * 1000
  timers.set(
    convId,
    setTimeout(() => {
      timers.delete(convId)
      void respond(convId, { instruction })
    }, wait),
  )
}
