import { manualOf } from '../agent/prompt'
import { dueConversations, getConversation, getInstance, getLead, logEvent, patchConversation, unansweredByAgent } from '../repo'
import { run } from '../db'
import { errMsg } from '../util'
import { inBusinessHours, nudgeText, respond, sendFixed } from './converse'
import { sweepOrphans } from './fallback'
import { pickupPending } from './outbound'
import { finishConversation } from './outcome'

/*
 * Tarefas periódicas:
 *  - leads novos aguardando número;
 *  - regra das 2 mensagens: sem resposta → 2ª mensagem ("está aí?"); sem resposta de novo → encerra como falha;
 *  - respostas que o agente deixou de dar (queda no meio do caminho);
 *  - conversas penduradas em número que caiu.
 */
let busy = false
const retries = new Map<string, { n: number; at: number }>()

export async function tick() {
  if (busy) return
  busy = true
  try {
    pickupPending()

    for (const id of dueConversations()) {
      const conv = getConversation(id)
      if (!conv || conv.mode !== 'agent') continue
      if (conv.unanswered >= 2) {
        await finishConversation(id, 'failed', 'no_response', 'Cliente não respondeu às 2 mensagens')
        continue
      }
      if (conv.unanswered === 1) {
        const lead = getLead(conv.leadId)
        if (!inBusinessHours()) {
          patchConversation(id, { nextActionAt: Date.now() + 30 * 60_000 })
          continue
        }
        try {
          const inst = conv.instanceId ? getInstance(conv.instanceId) : undefined
          if (!inst) throw new Error('número da conversa não encontrado')
          await sendFixed(id, nudgeText(inst, lead?.name ?? null)) // arma a desistência (unanswered = 2)
          logEvent('nudge', 'Segunda mensagem enviada (cliente sem resposta).', { conversationId: id })
        } catch (e) {
          patchConversation(id, { nextActionAt: Date.now() + 10 * 60_000 })
          logEvent('nudge', `Segunda mensagem não enviada: ${errMsg(e)}`, { conversationId: id, level: 'warn' })
        }
        continue
      }
      patchConversation(id, { nextActionAt: null })
    }

    // no máximo 3 tentativas por conversa, 10 min entre elas (evita laço e gasto de IA quando algo está quebrado)
    for (const id of unansweredByAgent()) {
      const r = retries.get(id) ?? { n: 0, at: 0 }
      if (r.n >= 3 || Date.now() - r.at < 10 * 60_000) continue
      retries.set(id, { n: r.n + 1, at: Date.now() })
      void respond(id)
    }
    await sweepOrphans()
  } catch (e) {
    logEvent('scheduler', `Erro no agendador: ${errMsg(e)}`, { level: 'error' })
  } finally {
    busy = false
  }
}

export function startScheduler() {
  run("UPDATE leads SET status = 'new' WHERE status = 'queued'")
  setInterval(() => void tick(), 30_000)
  setTimeout(() => void tick(), 10_000)
}
