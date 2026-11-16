import type { ConvStage } from './types'

export interface ScoreInput {
  stage: ConvStage
  unanswered: number
  needsHuman: boolean
  /** mensagens que o cliente já enviou */
  inCount: number
  lastMessageAt: number
  hasMeeting: boolean
}

/**
 * Nota de 0 a 10 de "quão bem está indo" a conversa, calculada por sinais objetivos (sem IA, sem custo):
 * etapa (confirmando < conversando < fechando), engajamento do cliente, mensagens sem resposta, pedido de humano e
 * tempo parado. Reunião marcada = 10.
 */
export function scoreOf(c: ScoreInput, now = Date.now()): number {
  if (c.hasMeeting) return 10
  let s = c.stage === 'confirming' ? 1 + (c.inCount > 0 ? 1 : 0) : c.stage === 'closing' ? 8 + Math.min(1, c.inCount * 0.1) : 4 + Math.min(3, c.inCount * 0.6)
  if (c.unanswered >= 2) s -= 3
  else if (c.unanswered === 1) s -= 1
  if (c.needsHuman) s -= 1
  if (now - c.lastMessageAt > 24 * 3600_000) s -= 1
  return Math.max(0, Math.min(10, Math.round(s)))
}
