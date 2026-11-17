import { z } from 'zod'
import { completeStructured, hasLlm } from '../agent/llm'
import { bitrixConfigured, createCalendarEvent, crmLinkOf, notifyUser } from '../bitrix'
import { commentMeetingOnCard, parseCard } from './cardMeeting'
import { addMeeting, addMessage, busyRanges, convRaw, getAgent, getConversation, getInstance, getLead, listMessages, logEvent, meetingForConversation, operationSettings, patchMeeting, sellers } from '../repo'
import { clip, errMsg } from '../util'
import { summarize } from './outcome'
import { brParts, brTs, fmtBr, TZ } from './schedule'

/*
 * Botão "Agendar reunião no Bitrix": a IA lê a conversa e descobre o horário combinado; a reunião vai para o calendário de um
 * vendedor escolhido AO ACASO entre os vendedores do agente (ou todos, se o agente não tiver lista) e o vendedor recebe uma
 * mensagem no Bitrix com o resumo. Pode haver um horário manual (`startTs`) quando a conversa não deixa claro.
 */

export class BookError extends Error {}

const PICK = z.object({
  found: z.boolean().describe('true só se cliente e SDR combinaram um dia e horário concretos para a reunião'),
  inicio: z.string().describe('início no formato AAAA-MM-DDTHH:mm, horário de Brasília; vazio se não houver'),
  assunto: z.string().describe('assunto resumido da reunião (até 80 caracteres); vazio se não houver'),
})
const DAY = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/

/** lê a conversa e devolve o horário combinado (ou null se ainda não houve acordo) */
async function agreedTime(convId: string): Promise<{ startTs: number; subject: string } | null> {
  if (!hasLlm()) throw new BookError('Nenhuma chave de IA configurada para ler a conversa. Informe o horário manualmente.')
  const msgs = listMessages(convId, 40).filter((m) => m.author !== 'system' && m.text)
  if (!msgs.length) return null
  const t = msgs.map((m) => `[${fmtBr(m.ts)}] ${m.direction === 'in' ? 'Cliente' : 'SDR'}: ${clip(m.text, 400)}`).join('\n')
  const out = await completeStructured(
    PICK,
    `Você lê uma conversa de WhatsApp entre um SDR e um cliente e descobre se foi combinada uma REUNIÃO e quando. Agora é ${fmtBr(Date.now())} (Brasília). Resolva expressões como "amanhã", "sexta às 15h" a partir da data de cada mensagem. Use sempre a ÚLTIMA combinação aceita pelo cliente. Se não houve dia e hora concretos aceitos pelo cliente, found=false. Não invente.`,
    t,
    { maxTokens: 200 },
  )
  if (!out?.found) return null
  const m = DAY.exec(out.inicio)
  if (!m) return null
  return { startTs: brTs(m[1], m[2]), subject: out.assunto.trim() }
}

export interface BookResult {
  meetingId: string
  startTs: number
  sellerName: string
  /** o evento foi criado no calendário do Bitrix */
  calendar: boolean
  /** o vendedor recebeu a mensagem no Bitrix */
  notified: boolean
  warnings: string[]
}

export async function bookMeetingInBitrix(convId: string, o: { startTs?: number; by?: string } = {}): Promise<BookResult> {
  const conv = getConversation(convId)
  const raw = convRaw(convId)
  const lead = conv && getLead(conv.leadId)
  if (!conv || !raw || !lead) throw new BookError('Conversa não encontrada.')
  if (!bitrixConfigured()) throw new BookError('Webhook do Bitrix não configurado (Configurações → Bitrix24).')

  let startTs = o.startTs
  let subject = ''
  if (!startTs) {
    const found = await agreedTime(convId)
    if (!found) throw new BookError('Não achei um dia e horário combinados na conversa. Escolha o horário manualmente.')
    ;({ startTs, subject } = found)
  }
  if (startTs < Date.now() + 5 * 60_000) throw new BookError(`O horário (${fmtBr(startTs)}) já passou ou está muito próximo. Escolha outro.`)

  // vendedores do agente deste número (vazio = todos), só os que têm usuário no Bitrix
  const agent = getAgent(raw.instance_id ? getInstance(raw.instance_id)?.agentId : null)
  const all = sellers().filter((s) => s.bitrixUserId)
  const mine = agent?.sellerIds.length ? all.filter((s) => agent.sellerIds.includes(s.id)) : all
  if (!mine.length) throw new BookError(agent?.sellerIds.length ? 'Nenhum dos vendedores escolhidos no agente tem usuário do Bitrix. Revise em Agentes → Dados do agente.' : 'Nenhum vendedor com usuário do Bitrix cadastrado (Configurações → Colaboradores).')

  const endTs = startTs + operationSettings().meetingMinutes * 60_000
  const day = brTs(brParts(startTs).day, '00:00')
  const busy = busyRanges(day, day + 86_400_000)
  const free = mine.filter((s) => !busy.some((b) => b.assignee_id === s.id && startTs! < b.end_ts && b.start_ts < endTs))
  const warnings: string[] = []
  if (!free.length) warnings.push('Todos os vendedores já tinham compromisso nesse horário; escolhi um ao acaso.')
  const pool = free.length ? free : mine
  const seller = pool[Math.floor(Math.random() * pool.length)]

  const old = meetingForConversation(convId)
  if (old) patchMeeting(old.id, { status: 'cancelled' })
  const title = `Reunião SDR — ${lead.name ?? lead.phone}${subject ? ` (${clip(subject, 60)})` : ''}`
  const meeting = addMeeting({ conversationId: convId, leadId: lead.id, title, startTs, endTs, assigneeId: seller.id, notes: subject })
  if (old?.bitrixEventId) warnings.push('A reunião anterior continua no calendário do Bitrix; remova-a por lá.')

  const summary = await summarize(convId)
  const cardRef = parseCard(lead.bitrixId)
  let calendar = false
  try {
    const id = await createCalendarEvent({ ownerId: seller.bitrixUserId!, name: title, description: `Cliente: ${lead.name ?? lead.phone} (+${lead.phone})\n\n${summary}`, startTs, endTs, timezone: TZ, crm: cardRef ? crmLinkOf(cardRef.entity, cardRef.id) : undefined })
    patchMeeting(meeting.id, { bitrixEventId: id })
    calendar = true
  } catch (e) {
    warnings.push(`Calendário do Bitrix: ${errMsg(e)}`)
    logEvent('bitrix', `Calendário do Bitrix: ${errMsg(e)}`, { conversationId: convId, level: 'warn' })
  }

  // card do cliente: comentário avisando a reunião, com as menções configuradas
  if (cardRef) await commentMeetingOnCard(cardRef, { startTs, sellerName: seller.name, calendar }).catch((e) => warnings.push(`Comentário no card: ${errMsg(e)}`))

  let notified = false
  const card = lead.bitrixId ? `\nCard no Bitrix: ${lead.bitrixId.replace(':', ' #')}` : ''
  try {
    await notifyUser(seller.bitrixUserId!, `📅 Nova reunião: ${fmtBr(startTs)}\n${lead.name ?? 'Cliente'} (+${lead.phone})${card}\n${summary}`)
    notified = true
  } catch (e) {
    warnings.push(`Aviso ao vendedor: ${errMsg(e)}`)
    logEvent('bitrix', `Aviso ao vendedor ${seller.name} falhou: ${errMsg(e)}`, { conversationId: convId, level: 'warn' })
  }

  addMessage({ conversationId: convId, direction: 'out', author: 'system', kind: 'other', text: `Reunião agendada${o.by ? ` por ${o.by}` : ''}: ${fmtBr(startTs)} com ${seller.name}${calendar ? ' (calendário do Bitrix)' : ''}${notified ? ' · vendedor avisado' : ''}.` })
  logEvent('meeting', `Reunião agendada no Bitrix: ${fmtBr(startTs)} com ${seller.name}`, { conversationId: convId })
  return { meetingId: meeting.id, startTs, sellerName: seller.name, calendar, notified, warnings }
}
