import { DEFAULT_MESSAGES, fillMessage, type Instance } from '@shared/types'
import { complete, friendlyError, hasLlm } from '../agent/llm'
import { compilePrompt, manualOf } from '../agent/prompt'
import { composeMessage } from '../agent/compose'
import { runAgent, sanitizeReply, splitParts } from '../agent/runner'
import { canSpeak, synthesize } from '../agent/tts'
import { addMessage, bumpSent, convRaw, getConversation, getInstance, getLead, listMessages, logEvent, operationSettings, patchConversation, setLeadStatus } from '../repo'
import { clip, errMsg, keyedQueue, rand, sleep } from '../util'
import * as wa from '../whatsapp/manager'
import { saveLocal } from '../whatsapp/media'
import { finishConversation } from './outcome'

/** uma conversa por vez: evita duas respostas do agente em paralelo */
export const convQueue = keyedQueue()

/* ------------------------------ textos fixos ------------------------------ */

const HONORIFIC = /^(sr|sra|srta|senhor|senhora|dr|dra|doutor|doutora|prof|profa|dona|seu)\.?$/i
/** primeiro nome de verdade: pula o tratamento ("Senhor Caio" → "Caio"); se só sobrar o tratamento, não há nome */
const firstName = (n: string | null) => (n ? (n.trim().split(/\s+/).find((w) => !HONORIFIC.test(w)) ?? null) : null)

/** textos do agente (editados em Agentes → Mensagens do agente); sem o campo, vale o padrão */
export const agentMessages = (inst: Instance) => ({ ...DEFAULT_MESSAGES, ...(inst.agent.messages ?? {}) })
const vars = (inst: Instance, leadName: string | null) => ({ agente: inst.agent.name.trim() || 'Ana', empresa: inst.agent.company.trim(), nome: firstName(leadName) ?? 'o(a) titular deste número' })

/** primeira mensagem: confirma a identidade (texto do agente) */
export const confirmText = (inst: Instance, leadName: string | null) => fillMessage(agentMessages(inst).confirm, vars(inst, leadName))
export const reAskText = (inst: Instance, leadName: string | null) => fillMessage(agentMessages(inst).reask, vars(inst, leadName))
/** 2ª mensagem quando o cliente não responde (texto do agente) */
export const nudgeText = (inst: Instance, leadName: string | null) => fillMessage(agentMessages(inst).nudge, vars(inst, leadName))
export const NUDGE_TEXT = DEFAULT_MESSAGES.nudge
/**
 * Primeira mensagem de uma prospecção MANUAL: a instrução da equipe prevalece sobre o texto padrão e sobre o agente
 * (ex.: "fale no início que você comprou um novo tapete"). A IA escreve a abertura seguindo a instrução e ainda confirma
 * a identidade (Sim/Não). Sem IA ou com erro, cai no texto padrão do tom escolhido.
 */
export async function manualOpening(inst: Instance, convId: string, fallback: string): Promise<string> {
  const conv = getConversation(convId)
  const lead = conv ? getLead(conv.leadId) : null
  const manual = lead ? manualOf(lead) : null
  if (!conv || !lead || !manual || !hasLlm()) return fallback
  const fn = firstName(lead.name)
  const opening = manual.opening?.trim()
  const team = manual.instruction.trim()
  // as ordens, da mais forte para a mais fraca; o redator (compose.ts) e o revisor (judge.ts) garantem que sejam cumpridas
  const orders = [
    opening ? `ORIENTAÇÃO DE ABERTURA (obrigatória; se ela define como você se apresenta, quem você é ou algo que deve ser dito, faça exatamente isso): ${opening}` : '',
    team ? `Instrução da prospecção (${manual.kind}): ${team}` : '',
    opening ? 'Apresente-se conforme a orientação de abertura' : `Cumprimente e apresente-se pelo seu nome${inst.agent.company.trim() || manual.company?.trim() ? ' e empresa' : ''}`,
    manual.kind === 'sdr' ? 'Termine com UMA pergunta simples sobre ter interesse em conversar com um especialista (sem pedir Sim/Não)' : `Termine confirmando, de forma curta e natural, se está falando com ${fn ?? 'o(a) titular deste número'}`,
  ].filter(Boolean)
  try {
    const r = await composeMessage({ inst, lead, conversation: conv, orders })
    if (!r) return fallback
    if (!r.verified) logEvent('agent_error', 'A IA não conseguiu cumprir toda a orientação da abertura nem na 2ª tentativa; segui com a melhor versão.', { conversationId: convId, level: 'warn' })
    else if (r.attempts > 1) logEvent('agent_check', 'O revisor reprovou a 1ª abertura (não cumpria a orientação); a mensagem foi reescrita.', { conversationId: convId })
    return clip(r.text, 900)
  } catch (e) {
    logEvent('agent_error', `Abertura personalizada falhou, usei o texto padrão: ${friendlyError(e)}`, { conversationId: convId, level: 'warn' })
    return fallback
  }
}
/**
 * Primeira mensagem de um lead que chegou só com NOME e TELEFONE (ex.: webhook de saída do Bitrix): a IA deduz a função
 * a partir das instruções e dos documentos do agente, se apresenta nela e NÃO inventa fatos (processo, audiência, valores).
 * Sem IA ou com erro, usa o texto de confirmação do agente.
 */
export async function agentOpening(inst: Instance, convId: string, fallback: string): Promise<string> {
  const conv = getConversation(convId)
  const lead = conv ? getLead(conv.leadId) : null
  if (!conv || !lead || !hasLlm()) return fallback
  const instruction = `Esta é a PRIMEIRA mensagem da conversa (o cliente ainda não respondeu). O Bitrix informou apenas o nome e o telefone do cliente: DEDUZA qual é a sua função e o motivo do contato a partir das suas instruções e dos documentos de treinamento, e apresente-se nessa função. NÃO invente fatos que não estejam nos dados (processo, audiência, valores, empresa). Escreva SOMENTE o texto, em até 3 frases curtas, sem aspas, no tom de voz definido. Cumprimente conforme o horário, apresente-se e termine pedindo a confirmação de identidade, adaptando este modelo configurado no agente (mantenha o pedido de resposta nele): «${fallback}». Não use ferramentas.`
  try {
    const out = sanitizeReply(await complete(compilePrompt(inst, { lead, conversation: conv, instruction }), 'Escreva a primeira mensagem.', { maxTokens: 300, timeoutMs: 15_000, temperature: 0.8 }))
    return out.length >= 10 ? clip(out, 900) : fallback
  } catch (e) {
    logEvent('agent_error', `Abertura pela IA falhou, usei o texto do agente: ${friendlyError(e)}`, { conversationId: convId, level: 'warn' })
    return fallback
  }
}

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
  const manualLive = (() => {
    const c = getConversation(convId)
    const l = c && getLead(c.leadId)
    return !!(l && manualOf(l))
  })()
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
    // prospecção manual: a equipe está olhando a tela, então o "digitando…" é curto
    const ms = (author === 'human' || manualLive ? rand(500, 1200) : Math.min(op.replyDelayMax * 1000, Math.max(op.replyDelayMin * 1000, text.length * 40))) * rand(0.85, 1.15)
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

/** várias mensagens seguidas (ex.: a abertura padrão em 2 balões); arma o acompanhamento no fim */
export async function sendFixedParts(convId: string, parts: string[]) {
  await convQueue(convId, async () => {
    await sendParts(convId, parts)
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

  logEvent('agent_timing', `Resposta da IA gerada em ${((Date.now() - startedAt) / 1000).toFixed(1)} s${result.usage.input + result.usage.output ? ` (${result.usage.input} tokens lidos, ${result.usage.output} escritos)` : ''}.`, { conversationId: convId })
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
/** garante que a conversa está em atendimento humano (reabre/assume se preciso) */
function ensureHuman(convId: string, who: { id: string; name: string }) {
  const conv = getConversation(convId)
  if (!conv) throw new Error('Conversa não encontrada.')
  if (conv.mode !== 'human') {
    if (conv.mode === 'closed') {
      patchConversation(convId, { mode: 'human', assignedTo: who.id, closedAt: null, nextActionAt: null })
      addMessage({ conversationId: convId, direction: 'out', author: 'system', kind: 'other', text: `${who.name} reabriu a conversa para atendimento humano.` })
    } else setMode(convId, 'human', who)
  }
  return conv
}

export async function sendHuman(convId: string, text: string, who: { id: string; name: string }) {
  const conv = ensureHuman(convId, who)
  await convQueue(convId, () => sendParts(convId, [text.trim()], 'human'))
  patchConversation(convId, { unread: 0 })
  setLeadStatus(conv.leadId, 'replied')
}

/** atendente envia uma mensagem de voz (ogg/opus já convertido) em qualquer conversa */
export async function sendHumanVoice(convId: string, audio: Buffer, seconds: number, who: { id: string; name: string }) {
  const conv = ensureHuman(convId, who)
  await convQueue(convId, async () => {
    const { instanceId, jid } = target(convId)
    await ensureOpen(instanceId)
    await wa.typing(instanceId, jid, rand(400, 900), 'recording')
    const waId = await wa.sendVoice(instanceId, jid, audio, seconds || undefined)
    bumpSent(instanceId)
    addMessage({ conversationId: convId, direction: 'out', author: 'human', kind: 'audio', text: '', waId, media: await saveLocal('audio', 'audio/ogg; codecs=opus', audio) })
  })
  patchConversation(convId, { unread: 0 })
  setLeadStatus(conv.leadId, 'replied')
}
