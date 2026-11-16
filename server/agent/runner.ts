import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages'
import type { Conversation, Instance, Lead, Message } from '@shared/types'
import { getLead, logEvent } from '../repo'
import { digits, errMsg, validCpf } from '../util'
import { createModel, textOf } from './llm'
import { compilePrompt } from './prompt'
import { buildTools, type Pending } from './tools'

export interface RunResult {
  text: string
  pending: Pending
  toolCalls: { name: string; args: unknown; result: string }[]
}

const HISTORY_LIMIT = 30
const MAX_ROUNDS = 5

function toMessages(history: Message[], instruction?: string): BaseMessage[] {
  const out: BaseMessage[] = []
  for (const m of history.slice(-HISTORY_LIMIT)) {
    if (m.author === 'system' || !m.text.trim()) continue
    out.push(m.direction === 'in' ? new HumanMessage(m.text) : new AIMessage(m.text))
  }
  // alguns provedores exigem que a última mensagem seja do usuário
  if (!out.length || out[out.length - 1] instanceof AIMessage) out.push(new HumanMessage(`[Instrução interna — o cliente não escreveu agora] ${instruction ?? 'Continue a conversa de forma natural.'}`))
  return out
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

export async function runAgent(input: { instance: Instance; conversation: Conversation; lead: Lead; history: Message[]; instruction?: string; summary?: string }): Promise<RunResult> {
  const { instance, conversation, lead } = input
  const pending: Pending = {}
  const tools = buildTools({ instance, conversationId: conversation.id, leadId: lead.id, pending })
  const byName = new Map(tools.map((t) => [t.name, t]))
  const base = createModel({ temperature: 0.4, maxTokens: 500 })
  const model = typeof base.bindTools === 'function' ? base.bindTools(tools) : base
  const system = compilePrompt(instance, { lead, conversation, instruction: input.instruction, summary: input.summary })
  const msgs: BaseMessage[] = [new SystemMessage(system), ...toMessages(input.history, input.instruction)]
  const signal = () => AbortSignal.timeout(45_000)
  const toolCalls: RunResult['toolCalls'] = []

  let res = (await model.invoke(msgs, { signal: signal() })) as AIMessage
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
    res = (await model.invoke(msgs, { signal: signal() })) as AIMessage
  }

  if (toolCalls.length) logEvent('agent_tools', `Ferramentas: ${toolCalls.map((c) => c.name).join(', ')}`, { conversationId: conversation.id, data: toolCalls })
  const cpf = getLead(lead.id)?.cpf
  const fresh = cpf ? digits(cpf) : null
  return { text: guardOutput(formatForWhatsApp(textOf(res.content)), fresh), pending, toolCalls }
}
