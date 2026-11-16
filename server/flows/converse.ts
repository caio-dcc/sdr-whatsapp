import type { Instance } from '@shared/types'
import { friendlyError, hasLlm } from '../agent/llm'
import { runAgent, splitParts } from '../agent/runner'
import { canSpeak, synthesize } from '../agent/tts'
import { addMessage, bumpSent, convRaw, getConversation, getInstance, getLead, listMessages, logEvent, operationSettings, patchConversation, setLeadStatus } from '../repo'
import { clip, errMsg, keyedQueue, rand, sleep } from '../util'
import * as wa from '../whatsapp/manager'
import { saveLocal } from '../whatsapp/media'
import { finishConversation } from './outcome'

/** uma conversa por vez: evita duas respostas do agente em paralelo */
export const convQueue = keyedQueue()

/* ------------------------------ textos fixos ------------------------------ */

const firstName = (n: string | null) => (n ? n.trim().split(/\s+/)[0] : null)

/** primeira mensagem: só confirma a identidade, sem citar nada sigiloso */
export function confirmText(inst: Instance, leadName: string | null) {
  const who = inst.agent.name.trim() || 'Ana'
  const co = inst.agent.company.trim()
  const intro = `Olá! Aqui é ${who}${co ? `, da ${co}` : ''}.`
  const fn = firstName(leadName)
  return fn ? `${intro} Estou falando com ${fn}? Por favor, responda apenas *Sim* ou *Não*.` : `${intro} Estou falando com o(a) titular deste número? Por favor, responda apenas *Sim* ou *Não*.`
}
export const reAskText = (leadName: string | null) => {
  const fn = firstName(leadName)
  return `Para continuarmos, preciso só confirmar: ${fn ? `o(a) senhor(a) é ${fn}` : 'o(a) senhor(a) é o(a) titular deste número'}? Responda *Sim* ou *Não*, por favor.`
}
/** 2ª mensagem quando o cliente não responde */
export const NUDGE_TEXT = 'Olá, o(a) senhor(a) está aí?! Há um processo sobre o qual você precisa saber e estamos aqui para ajudar.'

/* ------------------------------ horário ------------------------------ */

export function inBusinessHours() {
  const b = operationSettings().businessHours
  if (!b.enabled) return true
  let cur: string
  try {
    cur = new Intl.DateTimeFormat('en-GB', { timeZone: b.timezone || 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date())
  } catch {
    return true
  }
  return b.start <= b.end ? cur >= b.start && cur < b.end : cur >= b.start || cur < b.end
}

/* ------------------------------ envio ------------------------------ */

async function ensureOpen(instanceId: string) {
  for (let i = 0; i < 10 && !wa.isOpen(instanceId); i++) await sleep(2000)
  if (!wa.isOpen(instanceId)) throw new Error('O número desta conversa está desconectado.')
}

function target(convId: string) {
  const conv = getConversation(convId)
  const raw = convRaw(convId)
  if (!conv?.instanceId || !raw) throw new Error('Conversa sem número associado.')
  return { conv, instanceId: conv.instanceId, jid: raw.jid }
}

/** envia partes de texto com "digitando…" proporcional; grava cada uma no histórico */
export async function sendParts(convId: string, parts: string[], author: 'agent' | 'human' = 'agent') {
  const op = operationSettings()
  for (let i = 0; i < parts.length; i++) {
    const { instanceId, jid } = target(convId)
    await ensureOpen(instanceId)
    const text = parts[i]
    // agente com voz ligada: a mesma mensagem sai como áudio (se a voz falhar, sai escrita)
    const agent = author === 'agent' ? getInstance(instanceId)?.agent : undefined
    if (agent?.tts && canSpeak(text)) {
      let audio: Buffer | null = null
      try {
        audio = await synthesize(text, agent.ttsVoice)
      } catch (e) {
        logEvent('tts_failed', `Não foi possível gerar o áudio; a mensagem foi enviada escrita. ${errMsg(e)}`, { conversationId: convId, level: 'warn' })
      }
      if (audio) {
        await wa.typing(instanceId, jid, Math.min(op.replyDelayMax * 1000, Math.max(op.replyDelayMin * 1000, text.length * 40)) * rand(0.85, 1.15), 'recording')
        const waId = await wa.sendVoice(instanceId, jid, audio)
        bumpSent(instanceId)
        addMessage({ conversationId: convId, direction: 'out', author, kind: 'audio', text, waId, media: await saveLocal('audio', 'audio/ogg; codecs=opus', audio) })
        if (i < parts.length - 1) await sleep(rand(500, 1400))
        continue
      }
    }
    const ms = (author === 'human' ? rand(500, 1200) : Math.min(op.replyDelayMax * 1000, Math.max(op.replyDelayMin * 1000, text.length * 40))) * rand(0.85, 1.15)
    await wa.typing(instanceId, jid, ms)
    const waId = await wa.sendText(instanceId, jid, text)
    bumpSent(instanceId)
    addMessage({ conversationId: convId, direction: 'out', author, kind: 'text', text, waId })
    if (i < parts.length - 1) await sleep(rand(500, 1400))
  }
}

/**
 * Registra que enviamos um "turno" ao cliente: 1 sem resposta → agenda a 2ª mensagem; 2 → agenda a desistência.
 * (O contador zera quando o cliente responde.)
 */
export function armFollowUp(convId: string) {
  const conv = getConversation(convId)
  if (!conv || conv.mode !== 'agent') return
  const op = operationSettings()
  const unanswered = conv.unanswered + 1
  const wait = unanswered >= 2 ? op.giveUpAfterMinutes : op.nudgeAfterMinutes
  patchConversation(convId, { unanswered, nextActionAt: Date.now() + wait * 60_000 })
}

/** envia um texto fixo (confirmação, reconfirmação, 2ª mensagem) e arma o acompanhamento */
export async function sendFixed(convId: string, text: string) {
  await convQueue(convId, async () => {
    await sendParts(convId, [text])
    armFollowUp(convId)
  })
}

/* ------------------------------ resposta do agente ------------------------------ */

export interface RespondOpts {
  instruction?: string
}

/** gera e envia a próxima mensagem do agente. Nunca lança: erros viram eventos. */
export function respond(convId: string, opts: RespondOpts = {}) {
  return convQueue(convId, () => doRespond(convId, opts)).catch((e) => {
    logEvent('agent_error', `Falha ao responder: ${errMsg(e)}`, { conversationId: convId, level: 'error' })
  })
}

async function doRespond(convId: string, opts: RespondOpts) {
  const conv = getConversation(convId)
  if (!conv || conv.mode !== 'agent' || !conv.instanceId) return
  const inst = getInstance(conv.instanceId)
  const lead = getLead(conv.leadId)
  if (!inst || !lead || !inst.agent.enabled) return
  if (!hasLlm()) {
    patchConversation(convId, { needsHuman: true })
    logEvent('agent_error', 'Sem chave de IA configurada: a conversa precisa de atendimento humano. Cadastre a chave em Configurações → Modelos de IA.', { conversationId: convId, level: 'error' })
    return
  }
  const startedAt = Date.now()
  let result
  try {
    result = await runAgent({ instance: inst, conversation: conv, lead, history: listMessages(convId), instruction: opts.instruction, summary: convRaw(convId)?.summary })
  } catch (e) {
    logEvent('agent_error', friendlyError(e), { conversationId: convId, level: 'error', data: errMsg(e) })
    return
  }

  const fresh = getConversation(convId)
  if (!fresh || fresh.mode !== 'agent') {
    logEvent('agent_skipped', 'Resposta do agente descartada: um atendente assumiu a conversa.', { conversationId: convId })
    return
  }
  // o cliente escreveu de novo durante a geração: a próxima rodada responde a tudo de uma vez
  if (listMessages(convId, 6).some((m) => m.direction === 'in' && m.ts > startedAt) && !result.pending.outcome) {
    logEvent('agent_skipped', 'Resposta descartada: chegou outra mensagem do cliente durante a geração.', { conversationId: convId })
    return
  }

  const silent = result.pending.outcome?.kind === 'declined' // recusa: não escreve mais nada
  if (result.text && !silent) {
    try {
      await sendParts(convId, splitParts(result.text, 3))
    } catch (e) {
      logEvent('send_failed', `Não foi possível enviar: ${errMsg(e)}`, { conversationId: convId, level: 'error' })
      return
    }
  }

  if (result.pending.handoff) {
    patchConversation(convId, { mode: 'human', needsHuman: true, nextActionAt: null })
    logEvent('needs_human', `Atendimento humano solicitado: ${clip(result.pending.handoff, 200)}`, { conversationId: convId, level: 'warn' })
    return
  }
  if (result.pending.outcome) {
    const o = result.pending.outcome
    return void (await finishConversation(convId, o.outcome, o.kind, o.note))
  }
  if (result.text) armFollowUp(convId)
}

/* ------------------------------ atendimento humano ------------------------------ */

export function setMode(convId: string, mode: 'agent' | 'human', who: { id: string; name: string }) {
  const conv = getConversation(convId)
  if (!conv) return undefined
  if (conv.mode === 'closed' && mode === 'agent') return conv // conversa encerrada não volta ao agente por aqui
  if (mode === 'human') patchConversation(convId, { mode: 'human', assignedTo: who.id, needsHuman: false, nextActionAt: null, unread: 0 })
  else patchConversation(convId, { mode: 'agent', assignedTo: null, needsHuman: false, unanswered: 0, nextActionAt: null, unread: 0 })
  addMessage({ conversationId: convId, direction: 'out', author: 'system', kind: 'other', text: mode === 'human' ? `${who.name} assumiu a conversa. O agente está pausado.` : `${who.name} devolveu a conversa ao agente.` })
  logEvent('takeover', mode === 'human' ? `${who.name} assumiu a conversa.` : `${who.name} devolveu a conversa ao agente.`, { conversationId: convId })
  if (mode === 'agent') {
    const last = listMessages(convId, 4).filter((m) => m.author !== 'system').pop()
    if (last?.direction === 'in') void respond(convId)
  }
  return getConversation(convId)
}

/** mensagem digitada pelo atendente na interface (assume a conversa se ainda estiver com o agente) */
export async function sendHuman(convId: string, text: string, who: { id: string; name: string }) {
  const conv = getConversation(convId)
  if (!conv) throw new Error('Conversa não encontrada.')
  if (conv.mode !== 'human') {
    if (conv.mode === 'closed') {
      patchConversation(convId, { mode: 'human', assignedTo: who.id, closedAt: null, nextActionAt: null })
      addMessage({ conversationId: convId, direction: 'out', author: 'system', kind: 'other', text: `${who.name} reabriu a conversa para atendimento humano.` })
    } else setMode(convId, 'human', who)
  }
  await convQueue(convId, () => sendParts(convId, [text.trim()], 'human'))
  patchConversation(convId, { unread: 0 })
  setLeadStatus(conv.leadId, 'replied')
}
