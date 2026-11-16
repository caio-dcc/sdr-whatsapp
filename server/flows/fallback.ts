import type { Instance } from '@shared/types'
import { addMessage, convRaw, getConversation, getInstance, getLead, listConversations, listInstances, logEvent, orphanConversations, patchConversation } from '../repo'
import { errMsg, rand, sleep } from '../util'
import * as wa from '../whatsapp/manager'
import { confirmText, respond, sendFixed } from './converse'
import { summarize } from './outcome'

/*
 * Fallback de números: quando um número cai (logout, banimento ou offline além da tolerância), cada conversa aberta
 * dele é resumida e passada ao próximo número conectado (por menor carga). Com o agente, ele avisa o cliente, do
 * número novo, e retoma de onde parou. Conversa em atendimento humano só é migrada e sinalizada.
 */

/** próximo número: prefere outro número do MESMO agente (mesma persona e documentos), depois o de menor carga */
function nextInstance(excludeId: string): Instance | null {
  const from = getInstance(excludeId)
  return (
    listInstances()
      .filter((n) => n.id !== excludeId && n.enabled && n.status === 'open' && wa.isOpen(n.id))
      .sort((a, b) => Number(b.agentId === from?.agentId) - Number(a.agentId === from?.agentId) || a.activeConversations - b.activeConversations || a.priority - b.priority)[0] ?? null
  )
}

export async function onInstanceDown(instanceId: string, reason: 'logout' | 'banned' | 'timeout') {
  const from = getInstance(instanceId)
  if (!from) return
  await migrateAll(from, reason)
}

async function migrateAll(from: Instance, reason: string) {
  const convs = listConversations({ state: 'running', limit: 500, instanceId: from.id }).filter((c) => !c.imported) // importadas do histórico nunca são migradas nem recebem mensagem
  if (!convs.length) return
  const target = nextInstance(from.id)
  if (!target) {
    logEvent('fallback', `Sem número reserva conectado: ${convs.length} conversa(s) do número "${from.label}" ficaram sem canal. Conecte outro número.`, { level: 'error' })
    for (const c of convs) patchConversation(c.id, { needsHuman: true })
    return
  }
  logEvent('fallback', `Movendo ${convs.length} conversa(s) de "${from.label}" para "${target.label}" (${reason}).`, { level: 'warn' })
  for (const c of convs) {
    try {
      await migrateConversation(c.id, from, target)
    } catch (e) {
      logEvent('fallback', `Não foi possível mover a conversa de ${c.leadName ?? c.leadPhone}: ${errMsg(e)}`, { conversationId: c.id, level: 'error' })
      patchConversation(c.id, { needsHuman: true })
    }
    await sleep(rand(8000, 20000)) // não dispara tudo de uma vez pelo número novo
  }
}

export async function migrateConversation(convId: string, from: Instance, to: Instance) {
  const conv = getConversation(convId)
  const lead = conv && getLead(conv.leadId)
  if (!conv || !lead) return
  const resolved = await wa.resolveJid(to.id, lead.phone)
  if (!resolved) throw new Error('o telefone do cliente não foi encontrado no WhatsApp pelo número reserva')

  let summary = convRaw(convId)?.summary ?? ''
  try {
    summary = (await summarize(convId)) || summary
  } catch {
    /* sem resumo */
  }
  patchConversation(convId, { instanceId: to.id, jid: resolved.jid, lid: resolved.lid, summary, unanswered: 0, nextActionAt: null })
  addMessage({ conversationId: convId, direction: 'out', author: 'system', kind: 'other', text: `Conversa movida do número "${from.label}" para "${to.label}" (fallback).` })

  if (conv.mode === 'human') {
    patchConversation(convId, { needsHuman: true })
    logEvent('fallback', 'Conversa em atendimento humano migrada: retome pelo número novo.', { conversationId: convId, level: 'warn' })
    return
  }
  if (conv.stage === 'confirming') {
    await sendFixed(convId, confirmText(getInstance(to.id) ?? to, lead.name))
    return
  }
  await respond(convId, {
    instruction: 'Você está continuando ESTA conversa a partir de um NOVO número de WhatsApp, porque o número anterior ficou indisponível. Escreva UMA mensagem curta e natural: diga que é você (seu nome), que está falando por outro número agora, e retome exatamente de onde pararam. Não recomece a conversa.',
  })
}

/** conversas penduradas em número que caiu quando um reserva volta a ficar disponível */
export async function sweepOrphans() {
  const orphans = orphanConversations()
  if (!orphans.length) return
  for (const id of new Set(orphans.map((o) => o.instance_id))) {
    const from = getInstance(id)
    if (from && nextInstance(from.id)) await migrateAll(from, 'reserva disponível')
  }
}
