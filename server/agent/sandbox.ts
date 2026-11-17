import { MANUAL_KINDS, type Agent, type Conversation, type ConvStage, type Instance, type Lead, type ManualProspect, type Message, type PlaygroundResult, type PlaygroundScenario, type PlaygroundState, type PlaygroundTurn } from '@shared/types'
import { classifyReply, contextOf } from '../flows/classify'
import { agentMessages, buildOpening, reAskText } from '../flows/converse'
import { errMsg } from '../util'
import { friendlyError, hasLlm } from './llm'
import { compilePrompt } from './prompt'
import { retrieveDocs } from './retriever'
import { runAgent, splitParts } from './runner'
import type { Pending, ToolIO } from './tools'

/*
 * Playground dos agentes: conversa de teste com o MESMO código do envio real (buildOpening, runAgent, ferramentas, revisor e conferências),
 * mas sem tocar no banco nem no WhatsApp. O cliente é fictício (cenário) e o estado que as ferramentas mudam (CPF, etapa de fechamento,
 * dados anotados) volta ao navegador e é reenviado a cada pedido: o servidor não guarda nada.
 * Consulta paga, Bitrix e link de pagamento são simulados (ver `simulate` em tools.ts).
 */

export const emptyState = (): PlaygroundState => ({ stage: 'engaged', closingSince: null, name: null, cpf: null, data: {} })

/** instância fictícia: o agente de verdade, com os campos que o teste pode trocar (nome, empresa, instruções extras) */
function sandboxInstance(agent: Agent, sc: PlaygroundScenario): Instance {
  // como no envio real (outbound.withCompany): a empresa da prospecção vale só nesta conversa
  const company = sc.company.trim() || (sc.agentCompany ?? agent.company)
  return {
    id: 'playground',
    label: 'Playground',
    phone: null,
    status: 'open',
    enabled: true,
    priority: 0,
    sentToday: 0,
    lastError: null,
    lastOpenAt: null,
    createdAt: Date.now(),
    agentId: agent.id,
    agent: { enabled: true, name: sc.agentName?.trim() || agent.name, role: agent.role, company, extra: sc.agentExtra ?? agent.extra, tts: false, ttsVoice: agent.ttsVoice, messages: agent.messages, reaskEnabled: agent.reaskEnabled },
    docCounts: agent.docCounts,
    activeConversations: 0,
  }
}

/** o cliente fictício: igual a um lead de prospecção manual (data.manual + data.card) */
function sandboxLead(sc: PlaygroundScenario, state: PlaygroundState): Lead {
  const manual: ManualProspect = {
    kind: sc.kind,
    tone: sc.tone,
    company: sc.company.trim(),
    instruction: sc.instruction.trim(),
    ...(sc.opening.trim() ? { opening: sc.opening.trim() } : {}),
    ...(sc.confirm ? { confirm: true } : {}),
    vars: Object.fromEntries(Object.entries(sc.vars ?? {}).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)),
  }
  const t = Date.now()
  return {
    id: 'playground-lead',
    phone: '5500000000000',
    name: state.name ?? (sc.name.trim() || null),
    cpf: state.cpf,
    data: { manual, ...(Object.keys(sc.card ?? {}).length ? { card: sc.card } : {}), ...state.data },
    status: 'contacted',
    source: 'playground',
    bitrixId: null,
    createdAt: t,
    updatedAt: t,
  }
}

function sandboxConversation(lead: Lead, stage: ConvStage): Conversation {
  const t = Date.now()
  return {
    id: 'playground-conv',
    leadId: lead.id,
    leadName: lead.name,
    leadPhone: lead.phone,
    instanceId: 'playground',
    instanceLabel: 'Playground',
    fromPhone: null,
    mode: 'agent',
    stage,
    outcome: null,
    outcomeKind: null,
    outcomeNote: '',
    needsHuman: false,
    assignedTo: null,
    unread: 0,
    unanswered: 0,
    score: 5,
    traits: null,
    lastMessageAt: t,
    lastMessagePreview: '',
    createdAt: t,
    closedAt: null,
    bitrixId: null,
    imported: false,
  }
}

/** histórico do teste → mensagens; a última fica "agora" (as ferramentas comparam a data da resposta do cliente com a da etapa de fechamento) */
function toMessages(history: PlaygroundTurn[]): Message[] {
  const now = Date.now()
  return history.map((h, i) => ({
    id: String(i),
    conversationId: 'playground-conv',
    direction: h.who === 'lead' ? 'in' : 'out',
    author: h.who === 'lead' ? 'lead' : 'agent',
    kind: 'text',
    media: null,
    text: h.text,
    status: 'sent',
    ts: now - (history.length - 1 - i) * 60_000,
  }))
}

/** ferramentas em memória: o que elas "gravariam" fica no estado devolvido ao navegador */
function memoryIO(initial: Lead, state: PlaygroundState, messages: Message[]): ToolIO {
  let lead = initial
  const io: ToolIO = {
    simulate: true,
    lead: () => lead,
    patchLead: (p) => {
      lead = { ...lead, name: p.name ?? lead.name, cpf: p.cpf ?? lead.cpf, bitrixId: p.bitrixId ?? lead.bitrixId, data: { ...lead.data, ...p.data } }
      state.name = lead.name
      state.cpf = lead.cpf
      state.data = { ...state.data, ...p.data }
    },
    messages: (n) => messages.slice(-n),
    closing: () => ({ stage: state.stage, since: state.closingSince }),
    setClosing: (on) => {
      state.stage = on ? 'closing' : 'engaged'
      state.closingSince = on ? Date.now() : null
    },
    scheduleMeeting: () => undefined,
    log: () => undefined,
  }
  return io
}

function parts(agent: Agent, sc: PlaygroundScenario, state: PlaygroundState) {
  const instance = sandboxInstance(agent, sc)
  const lead = sandboxLead(sc, state)
  const conversation = sandboxConversation(lead, state.stage)
  return { instance, lead, conversation }
}

const blank = (state: PlaygroundState, llm: boolean): PlaygroundResult => ({ messages: [], toolCalls: [], outcome: null, handoff: null, notes: [], usage: { input: 0, output: 0 }, ms: 0, state, llm })

/** 1ª mensagem, escolhida exatamente como no envio real (confirmação · IA com orientação · abertura padrão · IA pelo agente) */
export async function playgroundOpening(agent: Agent, sc: PlaygroundScenario): Promise<PlaygroundResult> {
  const state = emptyState()
  const { instance, lead, conversation } = parts(agent, sc, state)
  const out = blank(state, hasLlm())
  const t0 = Date.now()
  const o = await buildOpening(instance, lead, conversation, (_type, text) => out.notes.push(text))
  state.stage = o.stage
  return { ...out, messages: o.parts, via: o.via, ms: Date.now() - t0, state }
}

const HUMAN_RE = /\b(atendente|humano|pessoa de verdade|falar com (uma )?pessoa|falar com algu[eé]m|gerente|supervisor)\b/i
const OPTOUT_RE = /(parar|pare |descadastr|spam|bloque|n[aã]o (me )?(envie|mande|chame|ligue)|me tire|me remova|sair da lista)/i

/**
 * O que o sistema faz com a resposta do cliente ANTES de chamar o agente (espelha flows/inbound.ts): "número errado" e recusa
 * encerram a conversa, "quero um atendente" passa para humano, e na confirmação de identidade o "Sim" entra no assunto.
 * Devolve `done` (desfecho ou mensagem fixa já em `out`) ou a ordem interna com que o agente deve responder.
 */
async function routeIncoming(instance: Instance, lead: Lead, state: PlaygroundState, history: PlaygroundTurn[], out: PlaygroundResult): Promise<{ done: true } | { done: false; instruction?: string }> {
  const last = history[history.length - 1]
  if (!last || last.who !== 'lead') return { done: false }
  const lastAgent = contextOf(history.map((h) => ({ who: h.who === 'lead' ? ('lead' as const) : ('agent' as const), text: h.text })))
  const manual = (lead.data as { manual?: ManualProspect }).manual
  // SDR e prospecção com instrução personalizada da equipe: sem reconfirmação, a IA responde já seguindo a instrução
  const custom = !!manual && manual.instruction.trim() !== (MANUAL_KINDS.find((k) => k.value === manual.kind)?.instruction ?? '')
  if (state.stage === 'confirming' && !manual?.confirm && (manual?.kind === 'sdr' || custom)) {
    const v0 = manual?.kind === 'sdr' ? 'neutral' : await classifyReply(last.text, 'confirming', lastAgent)
    if (v0 !== 'wrong' && v0 !== 'stop') {
      state.stage = 'engaged'
      out.notes.push('Sistema: resposta à abertura; a conversa segue direto, sem reconfirmar a identidade.')
    }
  }
  const stage = state.stage
  const verdict = await classifyReply(last.text, stage, lastAgent)
  const end = (kind: 'wrong_contact' | 'declined' | 'opt_out', note: string) => {
    out.outcome = { outcome: 'failed', kind, note }
    out.notes.push('Sistema: a conversa seria ENCERRADA aqui, sem chamar o agente.')
    return { done: true } as const
  }
  if (verdict === 'wrong') return end('wrong_contact', 'O cliente disse que não é a pessoa / número errado')
  if (verdict === 'stop') return end(OPTOUT_RE.test(last.text) ? 'opt_out' : 'declined', `Resposta negativa: “${last.text.slice(0, 120)}”`)
  if (stage === 'confirming') {
    if (verdict === 'yes') {
      state.stage = 'engaged'
      out.notes.push('Sistema: identidade confirmada (“Sim”); o agente entra no assunto.')
      return {
        done: false,
        instruction: manual
          ? `O cliente acabou de CONFIRMAR a identidade (respondeu "Sim"). Agradeça em uma frase e já entre no assunto da prospecção manual (finalidade: ${manual.kind}), seguindo a instrução da equipe e o tom definido. Não use a abordagem padrão de SDR nem fale de processos judiciais se isso não fizer parte da instrução.`
          : agentMessages(instance).afterConfirm,
      }
    }
    // não respondeu Sim/Não: reconfirma com o texto fixo do agente (ou segue direto, se a reconfirmação está desligada)
    if (instance.agent.reaskEnabled !== false) {
      out.messages = [reAskText(instance, lead.name)]
      out.notes.push('Sistema: a resposta não foi Sim/Não; o agente envia a reconfirmação (texto fixo, sem IA).')
      return { done: true }
    }
    state.stage = 'engaged'
  }
  if (HUMAN_RE.test(last.text)) {
    out.handoff = 'O cliente pediu atendimento humano.'
    out.notes.push('Sistema: pedido de atendente humano; a conversa passaria para uma pessoa, sem chamar o agente.')
    return { done: true }
  }
  return { done: false }
}

/** próxima resposta do agente ao histórico do teste (a última fala é do cliente, ou há uma `instruction` da equipe) */
export async function playgroundReply(agent: Agent, sc: PlaygroundScenario, history: PlaygroundTurn[], previous: PlaygroundState, instruction?: string): Promise<PlaygroundResult> {
  const state: PlaygroundState = { ...previous, data: { ...previous.data } }
  let { instance, lead, conversation } = parts(agent, sc, state)
  const out = blank(state, hasLlm())
  if (!out.llm) throw new Error('Sem chave de IA configurada. Cadastre em Configurações → Modelos de IA para conversar com o agente.')
  const t0 = Date.now()
  let order = instruction?.trim() || undefined
  if (!order) {
    const route = await routeIncoming(instance, lead, state, history, out)
    if (route.done) return { ...out, ms: Date.now() - t0, state }
    order = route.instruction
    // a etapa pode ter mudado (Sim → engaged): remonta a conversa com ela
    ;({ instance, lead, conversation } = parts(agent, sc, state))
  }
  const messages = toMessages(history)
  const io = memoryIO(lead, state, messages)
  const pending: Pending = {}
  const notes = out.notes
  try {
    const r = await runAgent({ instance, conversation, lead, history: messages, instruction: order, io, pending, onNote: (t) => notes.push(t) })
    // como no envio real: recusa não escreve mais nada; o resto vai em até 3 balões
    const silent = pending.outcome?.kind === 'declined'
    return { ...out, messages: r.text && !silent ? splitParts(r.text, 3) : [], toolCalls: r.toolCalls, outcome: pending.outcome ?? null, handoff: pending.handoff ?? null, notes, usage: r.usage, ms: Date.now() - t0, state }
  } catch (e) {
    throw new Error(friendlyError(e) || errMsg(e))
  }
}

/** o prompt de sistema que a IA receberia agora (com os trechos recuperados dos documentos para a última fala do cliente) */
export async function playgroundPrompt(agent: Agent, sc: PlaygroundScenario, history: PlaygroundTurn[], state: PlaygroundState): Promise<{ prompt: string; chars: number }> {
  const { instance, lead, conversation } = parts(agent, sc, state)
  const lastIn = [...history].reverse().filter((h) => h.who === 'lead').slice(0, 2).map((h) => h.text).join(' ')
  const retrieved = await retrieveDocs(agent.id, lastIn).catch(() => '')
  const prompt = compilePrompt(instance, { lead, conversation, retrieved })
  return { prompt, chars: prompt.length }
}
