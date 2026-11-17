import { addTimelineNote, mentions } from '../bitrix'
import { bitrixSettings } from '../repo'
import { fmtBr } from './schedule'

/** "deal:123" / "lead:45" → entidade e id do card */
export const parseCard = (ref: string | null | undefined): { entity: 'deal' | 'lead'; id: string } | null => {
  const m = /^(deal|lead):(\d+)$/.exec(String(ref ?? ''))
  return m ? { entity: m[1] as 'deal' | 'lead', id: m[2] } : null
}

/**
 * Comentário no card avisando que a reunião foi marcada, mencionando as pessoas configuradas
 * (Configurações → Bitrix24 → "Mencionar no card…"; padrão: Deborah Gomes e Caio Marques).
 */
export async function commentMeetingOnCard(card: { entity: 'deal' | 'lead'; id: string }, o: { startTs: number; sellerName: string | null; calendar: boolean }) {
  const who = await mentions(bitrixSettings().mentionUserIds).catch(() => '')
  const text = [`📅 Reunião marcada pelo SDR (WhatsApp) para ${fmtBr(o.startTs)}${o.sellerName ? `, com ${o.sellerName}` : ''}.`, o.calendar ? 'O compromisso foi criado no calendário do Bitrix e vinculado a este card.' : 'Não foi possível criar o compromisso no calendário do Bitrix; confira a agenda manualmente.', who ? `Atenção: ${who}` : ''].filter(Boolean).join('\n')
  await addTimelineNote(card.entity, card.id, text)
}
