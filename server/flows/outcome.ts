import type { Outcome, OutcomeKind } from '@shared/types'
import { OUTCOME_KIND_LABEL } from '@shared/types'
import { addTimelineNote, bitrixConfigured, createCalendarEvent, createSuccessItem, crmLinkOf, notifyUser } from '../bitrix'
import { complete, hasLlm } from '../agent/llm'
import { addMessage, bitrixSettings, convRaw, destinationForLead, getConversation, getLead, listMessages, logEvent, meetingForConversation, patchConversation, patchLead, patchMeeting, sellers, setLeadStatus } from '../repo'
import { clip, errMsg } from '../util'
import { commentMeetingOnCard } from './cardMeeting'
import { fmtBr, TZ } from './schedule'
import { assessConversation } from './triage'

/* Encerramento de conversas: grava o desfecho e, nos sucessos, entrega o lead ao Bitrix (funil configurado). */

function transcript(convId: string, n = 14) {
  return listMessages(convId, n)
    .filter((m) => m.author !== 'system')
    .map((m) => `${m.direction === 'in' ? 'Cliente' : 'SDR'}: ${m.text}`)
    .join('\n')
}

/** resumo curto para o vendedor (IA se disponível; senão as últimas mensagens) */
export async function summarize(convId: string): Promise<string> {
  const t = transcript(convId, 20)
  if (!t) return ''
  if (!hasLlm()) return clip(t, 900)
  try {
    return await complete(
      'Resuma em português, em até 5 linhas objetivas, esta conversa de prospecção para um vendedor: quem é o cliente, o que ele precisa, interesse, dados relevantes e próximo passo. Não invente nada.',
      t,
      { maxTokens: 350 },
    )
  } catch {
    return clip(t, 900)
  }
}

const LEAD_STATUS: Record<OutcomeKind, 'won' | 'lost' | 'opted_out' | 'invalid'> = {
  meeting: 'won',
  contract: 'won',
  no_response: 'lost',
  declined: 'lost',
  wrong_contact: 'invalid',
  opt_out: 'opted_out',
  banned: 'lost',
  payment: 'won',
  other: 'lost',
}

/** fecha a conversa. Em sucesso, entrega ao Bitrix. Nunca lança. */
export async function finishConversation(convId: string, outcome: Outcome, kind: OutcomeKind, note: string) {
  const conv = getConversation(convId)
  if (!conv || conv.mode === 'closed') return
  patchConversation(convId, { mode: 'closed', outcome, outcomeKind: kind, outcomeNote: note, closedAt: Date.now(), nextActionAt: null, needsHuman: false, closingSince: null })
  setLeadStatus(conv.leadId, LEAD_STATUS[kind])
  addMessage({ conversationId: convId, direction: 'out', author: 'system', kind: 'other', text: `Conversa ${outcome === 'success' ? 'concluída com sucesso' : 'encerrada sem sucesso'}: ${OUTCOME_KIND_LABEL[kind]}${note ? ` — ${note}` : ''}` })
  logEvent('outcome', `${outcome === 'success' ? 'Sucesso' : 'Falha'} (${OUTCOME_KIND_LABEL[kind]}) com ${conv.leadName ?? conv.leadPhone}`, { conversationId: convId })
  void assessConversation(convId) // triagem final: agendou ou não quis
  if (outcome === 'success') await deliverToBitrix(convId, kind, note).catch((e) => logEvent('bitrix', `Falha ao enviar ao Bitrix: ${errMsg(e)}`, { conversationId: convId, level: 'error' }))
}

async function deliverToBitrix(convId: string, kind: OutcomeKind, note: string) {
  const conv = getConversation(convId)
  const raw = convRaw(convId)
  const lead = conv && getLead(conv.leadId)
  if (!conv || !lead || !raw) return
  if (!bitrixConfigured()) {
    addMessage({ conversationId: convId, direction: 'out', author: 'system', kind: 'other', text: 'Bitrix não configurado: o lead bem-sucedido não foi enviado ao funil. Configure o webhook em Configurações.' })
    return
  }
  const cfg = bitrixSettings()
  const meeting = meetingForConversation(convId)
  const summary = await summarize(convId)
  const priority = kind === 'contract'
  const assignee = meeting?.assigneeId ? sellers().find((s) => s.id === meeting.assigneeId) : undefined
  const payment = kind === 'payment'
  const title = `${payment ? 'Cobrança' : priority ? '[PRIORIDADE] Fechamento' : 'Reunião'} — ${lead.name ?? lead.phone} (WhatsApp SDR)`
  const comments = [
    payment ? 'O cliente recebeu o link de pagamento.' : priority ? 'O cliente confirmou que quer FECHAR CONTRATO. Atender com prioridade.' : `Reunião agendada: ${meeting ? fmtBr(meeting.startTs) : 'a definir'}.`,
    `Telefone: +${lead.phone}`,
    lead.cpf ? 'CPF informado pelo cliente (consulte o cadastro).' : '',
    note ? `Observação: ${note}` : '',
    '',
    'Resumo da conversa:',
    summary,
  ]
    .filter((l) => l !== null)
    .join('\n')

  let created: { id: string; entity: 'deal' | 'lead' } | null = null
  try {
    // o agente pode já ter criado o card durante a conversa (ferramenta criar_card_bitrix): então só complementa
    const prior = /^(deal|lead):(\d+)$/.exec(String((lead.data as { cardCreated?: unknown }).cardCreated ?? ''))
    if (prior) {
      created = { entity: prior[1] as 'deal' | 'lead', id: prior[2] }
    } else {
      created = await createSuccessItem({ title, name: lead.name, phone: lead.phone, comments, assignedUserId: assignee?.bitrixUserId, dest: destinationForLead(lead.id) })
      patchLead(lead.id, { bitrixId: `${created.entity}:${created.id}`, data: { cardCreated: `${created.entity}:${created.id}` } })
      addMessage({ conversationId: convId, direction: 'out', author: 'system', kind: 'other', text: `Enviado ao Bitrix como ${created.entity === 'deal' ? 'negócio' : 'lead'} #${created.id}.` })
    }
    await addTimelineNote(created.entity, created.id, `Resumo do SDR (WhatsApp):\n${summary}`).catch(() => undefined)
  } catch (e) {
    addMessage({ conversationId: convId, direction: 'out', author: 'system', kind: 'other', text: `Não foi possível criar o item no Bitrix: ${errMsg(e)}` })
    logEvent('bitrix', `Criação no Bitrix falhou: ${errMsg(e)}`, { conversationId: convId, level: 'error' })
  }

  // compromisso no calendário do vendedor, vinculado ao card (sem vendedor com usuário do Bitrix, fica na agenda de quem é mencionado)
  let calendar = false
  const owner = assignee?.bitrixUserId ?? cfg.mentionUserIds[0]
  if (meeting && owner && cfg.syncCalendar) {
    try {
      const id = await createCalendarEvent({ ownerId: owner, name: meeting.title, description: `Cliente: ${lead.name ?? lead.phone} (+${lead.phone})

${summary}`, startTs: meeting.startTs, endTs: meeting.endTs, timezone: TZ, crm: created ? crmLinkOf(created.entity, created.id) : undefined })
      patchMeeting(meeting.id, { bitrixEventId: id })
      calendar = true
    } catch (e) {
      logEvent('bitrix', `Calendário do Bitrix: ${errMsg(e)}`, { conversationId: convId, level: 'warn' })
    }
  }
  // comentário no card avisando a reunião, mencionando as pessoas configuradas
  if (meeting && created) {
    await commentMeetingOnCard(created, { startTs: meeting.startTs, sellerName: assignee?.name ?? meeting.assigneeName ?? null, calendar }).catch((e) => logEvent('bitrix', `Comentário da reunião no card: ${errMsg(e)}`, { conversationId: convId, level: 'warn' }))
  }

  // aviso direto aos vendedores (prioridade: todos os vendedores + usuários configurados)
  const targets = new Set<string>()
  if (priority) {
    for (const s of sellers()) if (s.bitrixUserId) targets.add(s.bitrixUserId)
    for (const u of cfg.notifyUserIds) targets.add(u)
  } else if (assignee?.bitrixUserId) targets.add(assignee.bitrixUserId)
  const msg = priority
    ? `🔥 PRIORIDADE — cliente quer fechar contrato\n${lead.name ?? 'Cliente'} (+${lead.phone})\n${created ? `${created.entity === 'deal' ? 'Negócio' : 'Lead'} #${created.id} no Bitrix\n` : ''}${summary}`
    : `📅 Nova reunião: ${meeting ? fmtBr(meeting.startTs) : ''}\n${lead.name ?? 'Cliente'} (+${lead.phone})\n${summary}`
  for (const u of targets) await notifyUser(u, msg).catch((e) => logEvent('bitrix', `Aviso ao usuário ${u} falhou: ${errMsg(e)}`, { conversationId: convId, level: 'warn' }))
}
