import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages'
import type { Conversation, Instance, Lead, Message } from '@shared/types'
import { getLead, logEvent } from '../repo'
import { digits, errMsg, validCpf } from '../util'
import { firstNameOf } from '@shared/opening'
import { fixPerson, issuesOf, stripUngrounded } from './guard'
import { followsOrder } from './judge'
import { createModel, hasLlm, modelWithFallbacks, slot, textOf } from './llm'
import { compilePrompt, groundedText } from './prompt'
import { retrieveDocs } from './retriever'
import { buildTools, type Pending, type ToolIO } from './tools'

export interface RunResult {
  text: string
  pending: Pending
  toolCalls: { name: string; args: unknown; result: string }[]
  /** tokens gastos nesta resposta (todas as chamadas) */
  usage: { input: number; output: number }
}

const HISTORY_LIMIT = 30
const MAX_ROUNDS = 5

const INTERNAL = (instruction?: string) => `[ORDEM INTERNA DA EQUIPE, dirigida a você. NÃO é uma fala do cliente e o cliente não a vê. Execute-a com as suas palavras; nunca a repita, cite ou escreva como se fosse dita a ele.] ${instruction ?? 'Continue a conversa de forma natural.'}`

/**
 * Histórico → mensagens do LangChain. Falas seguidas do mesmo lado (a IA manda 2-3 balões; o cliente manda várias) viram UMA mensagem:
 * alguns provedores exigem alternância usuário/assistente e isso também economiza tokens.
 */
export function toMessages(history: Message[], instruction?: string): BaseMessage[] {
  const turns: { human: boolean; text: string }[] = []
  for (const m of history.slice(-HISTORY_LIMIT)) {
    if (m.author === 'system' || !m.text.trim()) continue
    const human = m.direction === 'in'
    const last = turns[turns.length - 1]
    if (last && last.human === human) last.text += `\n${m.text}`
    else turns.push({ human, text: m.text })
  }
  const out: BaseMessage[] = turns.map((t) => (t.human ? new HumanMessage(t.text) : new AIMessage(t.text)))
  // a última mensagem precisa ser do "usuário": quando foi a IA que falou por último, entra a ordem interna da equipe
  if (!out.length || out[out.length - 1] instanceof AIMessage) out.push(new HumanMessage(INTERNAL(instruction)))
  return out
}

/**
 * Rodada com ORDEM da equipe (orientação, 1ª resposta depois do "Sim"…): a conversa vai como TRANSCRIÇÃO dentro de UMA mensagem,
 * seguida da ordem como tarefa. Assim o modelo não confunde a ordem com uma fala do cliente (antes ele respondia "Entendi!" a ela).
 */
export function orderTask(history: Message[], instruction: string): BaseMessage {
  const turns = history.slice(-HISTORY_LIMIT).filter((m) => m.author !== 'system' && m.text.trim())
  const transcript = turns.map((m) => `${m.direction === 'in' ? 'Cliente' : 'Você'}: ${m.text}`).join('\n')
  return new HumanMessage(`CONVERSA ATÉ AGORA:\n${transcript || '(ainda sem mensagens)'}\n\n[ORDEM DA EQUIPE — dirigida a você; NÃO é fala do cliente e ele não a vê. Cumpra-a por inteiro, com as suas palavras; nunca a repita, cite ou use os verbos de comando dela como texto.]\n${instruction}\n\nEscreva agora a sua próxima mensagem ao cliente (somente o texto).`)
}

/** WhatsApp usa *negrito* com um asterisco; tira markdown que sobra */
export function formatForWhatsApp(text: string) {
  return text
    .replace(/\r/g, '')
    .replace(/\*\*(.+?)\*\*/gs, '*$1*')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-•]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** nomes de ferramentas e marcas de instrução interna: nunca podem aparecer para o cliente */
const LEAK = /\b(horarios_disponiveis|agendar_reuniao|buscar_processos_cpf|atualizar_dados_lead|iniciar_confirmacao_fechamento|confirmar_fechamento_contrato|cancelar_fechamento|registrar_desfecho_negativo|chamar_atendente_humano|data_hora_atual|gerar_link_pagamento|criar_card_bitrix|avisar_equipe_messenger|listar_advogados)\b|ordem interna|orienta[çc][ãa]o da equipe|instru[çc][ãa]o (interna|da equipe)|como (uma )?ia\b.*\b(modelo|linguagem)/i

/** tira da resposta o que não é para o cliente: linhas que vazam ferramenta/instrução, prefixos de papel ("SDR:") e aspas em volta */
export function sanitizeReply(text: string): string {
  let t = text
    .split('\n')
    .filter((l) => !LEAK.test(l))
    .join('\n')
    .trim()
  t = t.replace(/^(sdr|assistente|agente|resposta|mensagem)\s*(\(ia\))?\s*:\s*/i, '')
  if (/^["“«].*["”»]$/s.test(t) && !/["“”«»]/.test(t.slice(1, -1))) t = t.slice(1, -1).trim()
  return t
}

/** barreira final de sigilo: CPFs que não são do cliente da conversa nunca saem; o do cliente sai mascarado */
export function guardOutput(text: string, ownCpf: string | null) {
  return text.replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, (m) => {
    const c = validCpf(m)
    if (!c) return m
    return ownCpf && digits(c) === ownCpf ? `***.***.***-${c.slice(9)}` : '[CPF omitido]'
  })
}

/** divide a resposta em até `max` mensagens, nos parágrafos */
export function splitParts(text: string, max: number) {
  const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  if (paras.length <= 1 || max <= 1) return [text.trim()].filter(Boolean)
  if (paras.length <= max) return paras
  return [...paras.slice(0, max - 1), paras.slice(max - 1).join('\n\n')]
}

/** soma dos tokens de uma resposta (os provedores informam em usage_metadata) */
const tokensOf = (r: AIMessage) => ({ input: r.usage_metadata?.input_tokens ?? 0, output: r.usage_metadata?.output_tokens ?? 0 })

export interface RunInput {
  instance: Instance
  conversation: Conversation
  lead: Lead
  history: Message[]
  instruction?: string
  summary?: string
  /** playground dos agentes: estado em memória (nada é gravado no banco nem nos eventos) */
  io?: ToolIO
  /** playground: onde as ferramentas registram desfecho/transferência (o chamador lê depois) */
  pending?: Pending
  /** playground: recebe os avisos do sistema (revisor reprovou, conferência reescreveu…) em vez de gravá-los como eventos */
  onNote?: (text: string) => void
}

export async function runAgent(input: RunInput): Promise<RunResult> {
  const { instance, conversation } = input
  const io = input.io
  const lead = io ? io.lead() : input.lead
  const pending: Pending = input.pending ?? {}
  // playground: nada vai para a tabela de eventos; os avisos voltam por onNote
  const log = (type: string, text: string, o?: Parameters<typeof logEvent>[2]) => (io ? input.onNote?.(text) : void logEvent(type, text, o))
  const tools = buildTools({ instance, conversationId: conversation.id, leadId: lead.id, pending, io })
  const byName = new Map(tools.map((t) => [t.name, t]))
  const callOpts = { temperature: 0.4, maxTokens: 500 }
  // com ferramentas, e com provedor reserva (LangChain withFallbacks) se o principal falhar
  const model = modelWithFallbacks(callOpts, (m) => (typeof m.bindTools === 'function' ? m.bindTools(tools) : m))
  const plain = createModel(callOpts) // sem ferramentas: usado para forçar a resposta final em texto
  // treinamento por recuperação: trechos dos documentos do agente mais relevantes para o que o cliente acabou de dizer
  const lastIn = [...input.history].reverse().filter((m) => m.direction === 'in' && m.author === 'lead').slice(0, 2).map((m) => m.text).join(' ')
  const retrieved = await retrieveDocs(instance.agentId, `${lastIn} ${input.instruction ?? ''}`).catch(() => '')
  // o resumo só entra quando o histórico foi cortado (senão repete o que a IA já vê e pode contradizê-lo)
  const truncated = input.history.filter((m) => m.author !== 'system').length > HISTORY_LIMIT
  const system = compilePrompt(instance, { lead, conversation, instruction: input.instruction, summary: truncated ? input.summary : undefined, retrieved })
  const msgs: BaseMessage[] = [new SystemMessage(system), ...(input.instruction ? [orderTask(input.history, input.instruction)] : toMessages(input.history, input.instruction))]
  const signal = () => AbortSignal.timeout(45_000)
  const toolCalls: RunResult['toolCalls'] = []
  const usage = { input: 0, output: 0 }
  const invoke = async (m: { invoke: (x: BaseMessage[], o: { signal: AbortSignal }) => Promise<unknown> }) => {
    const r = (await slot(() => m.invoke(msgs, { signal: signal() }))) as AIMessage
    const u = tokensOf(r)
    usage.input += u.input
    usage.output += u.output
    return r
  }

  let res = await invoke(model)
  for (let round = 0; round < MAX_ROUNDS && res.tool_calls?.length; round++) {
    msgs.push(res)
    for (const call of res.tool_calls) {
      const t = byName.get(call.name)
      let result: string
      if (!t) result = `Ferramenta desconhecida: ${call.name}`
      else {
        try {
          result = String(await t.invoke(call.args))
        } catch (e) {
          result = `Erro: ${errMsg(e)}`
        }
      }
      toolCalls.push({ name: call.name, args: call.args, result: result.slice(0, 1200) })
      msgs.push(new ToolMessage({ content: result, tool_call_id: call.id ?? call.name, name: call.name }))
    }
    res = await invoke(model)
  }
  // o modelo ainda pedia ferramentas depois do limite de rodadas: encerra as chamadas pendentes e força a resposta em texto
  if (res.tool_calls?.length) {
    msgs.push(res)
    for (const call of res.tool_calls) msgs.push(new ToolMessage({ content: 'Limite de chamadas atingido: responda ao cliente agora, só em texto.', tool_call_id: call.id ?? call.name, name: call.name }))
    res = await invoke(plain)
  }

  if (toolCalls.length) log('agent_tools', `Ferramentas: ${toolCalls.map((c) => c.name).join(', ')}`, { conversationId: conversation.id, data: toolCalls })
  const cpf = io ? io.lead().cpf : getLead(lead.id)?.cpf
  const fresh = cpf ? digits(cpf) : null
  const clean = (r: AIMessage) => guardOutput(formatForWhatsApp(sanitizeReply(textOf(r.content))), fresh)
  let text = clean(res)
  // resposta vazia (ou só vazamento) sem desfecho/transferência pedidos: pede o texto uma vez, sem ferramentas
  const silentOk = !!pending.outcome || !!pending.handoff
  if (!text && !silentOk) {
    msgs.push(new HumanMessage(INTERNAL('Escreva agora a mensagem final ao cliente, só o texto, curta e natural.')))
    text = clean(await invoke(plain))
  }
  // revisor: a mensagem cumpre a ordem da equipe? Se não, reescreve uma vez com o motivo (a ordem ignorada era o erro mais comum)
  if (input.instruction && text && !silentOk && hasLlm()) {
    const v = await followsOrder(input.instruction, text, undefined).catch(() => ({ ok: true, faltou: '' }))
    if (!v.ok) {
      msgs.push(new AIMessage(text), new HumanMessage(`REVISÃO: sua mensagem NÃO cumpriu a ordem da equipe${v.faltou ? ` (${v.faltou})` : ''}. Reescreva por completo, cumprindo TODA a ordem, com as suas palavras. Somente o texto.`))
      const again = clean(await invoke(plain))
      if (again) {
        log('agent_check', 'O revisor reprovou a mensagem (não cumpria a ordem da equipe); foi reescrita.', { conversationId: conversation.id })
        text = again
      }
    }
  }
  // barreira determinística: 1ª pessoa ("Estou falando com…?", nunca "Você está falando com…?") e fatos sem base (valor/protocolo/processo inventados)
  if (text && !silentOk) {
    const voice = { agent: instance.agent.name.trim() || 'Ana', lead: firstNameOf(lead.name), company: instance.agent.company }
    const clientTexts = input.history.filter((m) => m.direction === 'in' && m.author === 'lead').map((m) => m.text)
    const grounded = groundedText(instance, lead, { clientTexts, toolTexts: toolCalls.map((c) => c.result), instruction: input.instruction })
    const bad = issuesOf(text, { voice, grounded })
    if (bad.length) {
      msgs.push(new AIMessage(text), new HumanMessage(`REVISÃO: ${bad.join('; ')}. Reescreva por completo, em 1ª pessoa e sem citar dados que não tenha. Somente o texto.`))
      const again = clean(await invoke(plain))
      if (again) {
        log('agent_check', `A conferência reprovou a mensagem (${bad[0]}); foi reescrita.`, { conversationId: conversation.id })
        text = again
      }
    }
    // último recurso: corrige a pessoa e corta as frases com fato sem base; sem nada aproveitável, passa a conversa para uma pessoa
    text = stripUngrounded(fixPerson(text, voice), grounded)
    if (!text && !pending.handoff) {
      pending.handoff = 'A IA só conseguiu responder citando valor/protocolo/processo sem base nos dados; um atendente precisa continuar.'
      log('agent_check', pending.handoff, { conversationId: conversation.id, level: 'warn' })
    }
  }
  // o link de pagamento gerado PRECISA chegar ao cliente, mesmo que o modelo esqueça de escrevê-lo
  if (pending.link && !text.includes(pending.link)) text = `${text}${text ? '\n\n' : ''}${pending.link}`
  return { text, pending, toolCalls, usage }
}
