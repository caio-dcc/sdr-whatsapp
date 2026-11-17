import { DEFAULT_JUDGMENT, type ScoreRules } from './judgment'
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
export function scoreOf(c: ScoreInput, now = Date.now(), r: ScoreRules = DEFAULT_JUDGMENT.score): number {
  if (c.hasMeeting) return r.meeting
  let s = c.stage === 'confirming' ? r.confirmingBase + (c.inCount > 0 ? r.confirmingReplied : 0) : c.stage === 'closing' ? r.closingBase + Math.min(r.closingBonusMax, c.inCount * 0.1) : r.engagedBase + Math.min(r.engagedMax, c.inCount * r.engagedPerReply)
  if (c.unanswered >= 2) s -= r.unanswered2
  else if (c.unanswered === 1) s -= r.unanswered1
  if (c.needsHuman) s -= r.needsHuman
  if (now - c.lastMessageAt > r.staleHours * 3600_000) s -= r.stalePenalty
  return Math.max(0, Math.min(10, Math.round(s)))
}

/**
 * "Demora para responder" de 0 (responde na hora) a 10 (some por dias), a partir do tempo médio de resposta.
 * Degraus: até 1 min = 0 · 5 min = 2 · 30 min = 4 · 2 h = 6 · 12 h = 8 · mais que isso = 10 (interpolado entre eles).
 */
export function slownessOf(seconds: number | null, steps: [number, number][] = DEFAULT_JUDGMENT.slowness): number | null {
  if (seconds == null) return null
  if (seconds <= steps[0][0]) return steps[0][1]
  for (let i = 1; i < steps.length; i++) {
    const [t, v] = steps[i]
    const [pt, pv] = steps[i - 1]
    if (seconds <= t) return Math.round((pv + ((seconds - pt) / (t - pt)) * (v - pv)) * 10) / 10
  }
  return steps[steps.length - 1][1]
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

/**
 * Critérios de avaliação do atendimento de cada lead (o que a tela mostra é isto; a lógica está em scoreOf, slownessOf e
 * server/flows/triage.ts). "origem": regra objetiva (sem IA) ou IA (com regras como reserva quando não há IA).
 */
export const EVAL_CRITERIA: { key: string; label: string; scale: string; origin: 'regras' | 'IA'; how: string }[] = [
  { key: 'score', label: 'Nota da conversa', scale: '0–10 (maior = melhor)', origin: 'regras', how: 'Etapa (confirmando 1–2 · conversando 4–7 · fechando 8–9) + engajamento do cliente (mensagens dele). Perde 1 ponto por mensagem nossa sem resposta (3 se forem 2 seguidas), 1 se pediu humano e 1 se está parada há mais de 24 h. Reunião marcada = 10.' },
  { key: 'hostility', label: 'Tom de voz do cliente', scale: '0–10 (10 = cordial; guarda-se a hostilidade, 10 − nota)', origin: 'IA', how: 'IA lê as falas do cliente: 0 cordial, 5 seco/irritado, 7–10 agressivo. Qualquer xingamento, deboche ou ameaça de denunciar/bloquear vale no mínimo 7 (também por regra, mesmo que a IA subestime).' },
  { key: 'reception', label: 'Boa recepção', scale: '0–10', origin: 'IA', how: '0 recebeu mal, ignorou ou cortou · 5 neutro · 10 cumprimentou e abriu espaço para conversar. Xingar derruba para no máximo 1.' },
  { key: 'temperature', label: 'Temperatura', scale: '0–10', origin: 'IA', how: '0 frio total (xingou, mandou parar, recusou) · 3 pouco interesse · 5 morno · 8 demonstra interesse · 10 quente (pergunta valores, quer agendar/fechar).' },
  { key: 'understanding', label: 'Compreensão', scale: '0–10', origin: 'IA', how: 'Quanto o cliente entendeu da explicação do agente: 0 não entendeu o assunto nem quem somos · 10 entendeu e fala com propriedade. Sem IA: cai com “não entendi/como assim”, sobe com assunto do processo.' },
  { key: 'slowness', label: 'Demora para responder', scale: '0 (na hora) a 10 (some por dias)', origin: 'regras', how: 'Tempo médio entre uma mensagem nossa e a resposta do cliente: até 1 min = 0 · 5 min = 2 · 30 min = 4 · 2 h = 6 · 12 h = 8 · mais de 2 dias = 10.' },
  { key: 'triage', label: 'Triagem', scale: 'Agendou · Interessado · Indefinido · Não quis', origin: 'IA', how: 'A IA classifica, mas os fatos mandam: reunião registrada = Agendou; desfecho de recusa/pediu para parar/contato errado = Não quis; “agendou” sem reunião registrada vira Interessado.' },
  { key: 'outcome', label: 'Desfecho', scale: 'Sucesso ou Falha + motivo', origin: 'regras', how: 'Sucesso: reunião marcada, quer fechar contrato ou link de pagamento enviado. Falha: sem resposta (2 mensagens nossas sem retorno), recusou, contato errado, pediu para parar ou número indisponível.' },
]
