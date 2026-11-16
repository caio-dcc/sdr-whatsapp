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

/**
 * "Demora para responder" de 0 (responde na hora) a 10 (some por dias), a partir do tempo médio de resposta.
 * Degraus: até 1 min = 0 · 5 min = 2 · 30 min = 4 · 2 h = 6 · 12 h = 8 · mais que isso = 10 (interpolado entre eles).
 */
export function slownessOf(seconds: number | null): number | null {
  if (seconds == null) return null
  const steps: [number, number][] = [[60, 0], [300, 2], [1800, 4], [7200, 6], [43200, 8], [172800, 10]]
  if (seconds <= steps[0][0]) return 0
  for (let i = 1; i < steps.length; i++) {
    const [t, v] = steps[i]
    const [pt, pv] = steps[i - 1]
    if (seconds <= t) return Math.round((pv + ((seconds - pt) / (t - pt)) * (v - pv)) * 10) / 10
  }
  return 10
}

/** "4 min", "2 h 10 min", "1 d" */
export function humanSeconds(sec: number): string {
  if (sec < 60) return `${Math.max(1, Math.round(sec))} s`
  const m = Math.round(sec / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`
}
