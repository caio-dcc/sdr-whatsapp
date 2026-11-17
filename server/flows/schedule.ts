import type { Collaborator } from '@shared/types'
import { busyRanges, operationSettings, sellers } from '../repo'

/* Agenda dos vendedores. O fuso comercial é Brasília (UTC-3, sem horário de verão desde 2019). */
export const TZ = 'America/Sao_Paulo'
const OFFSET = '-03:00'

const pad = (n: number) => String(n).padStart(2, '0')
/** Date do relógio de Brasília para "YYYY-MM-DD" + "HH:mm" */
export const brTs = (day: string, hm: string) => new Date(`${day}T${hm}:00${OFFSET}`).getTime()

/** data (YYYY-MM-DD), hora (HH:mm) e dia da semana (0=dom) de um timestamp, em Brasília */
export function brParts(ts: number) {
  const d = new Date(ts - 3 * 3600_000)
  return { day: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, hm: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`, dow: d.getUTCDay() }
}
export const fmtBr = (ts: number) => {
  const p = brParts(ts)
  const dias = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado']
  const [y, m, d] = p.day.split('-')
  return `${dias[p.dow]}, ${d}/${m}/${y} às ${p.hm}`
}

export interface Slot {
  startTs: number
  endTs: number
  sellerIds: string[]
}

const overlaps = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1

/** horários livres (com ao menos um vendedor disponível) nos próximos `days` dias */
export function availableSlots(days = 5, max = 12, from = Date.now(), only: string[] = []): { slots: Slot[]; sellerCount: number } {
  const op = operationSettings()
  const team = sellers().filter((s) => !only.length || only.includes(s.id))
  if (!team.length) return { slots: [], sellerCount: 0 }
  const step = Math.max(15, op.meetingMinutes) * 60_000
  const horizon = from + (days + 1) * 86_400_000
  const busy = busyRanges(from, horizon)
  const out: Slot[] = []
  const first = brParts(from + 3600_000) // pelo menos 1h de antecedência
  let cursor = brTs(first.day, '00:00')
  for (let i = 0; i <= days && out.length < max; i++, cursor += 86_400_000) {
    const day = brParts(cursor + 12 * 3600_000).day
    const dow = brParts(cursor + 12 * 3600_000).dow
    if (!op.meetingHours.days.includes(dow)) continue
    const end = brTs(day, op.meetingHours.end)
    for (let t = brTs(day, op.meetingHours.start); t + step <= end && out.length < max; t += step) {
      if (t < from + 3600_000) continue
      const free = team.filter((s) => !busy.some((b) => b.assignee_id === s.id && overlaps(t, t + step, b.start_ts, b.end_ts)))
      if (free.length) out.push({ startTs: t, endTs: t + step, sellerIds: free.map((s) => s.id) })
    }
  }
  return { slots: out, sellerCount: team.length }
}

/** valida o horário pedido e escolhe o vendedor livre com menos reuniões no dia */
export function pickSeller(startTs: number, prefer?: string, only: string[] = []): { ok: true; seller: Collaborator; endTs: number } | { ok: false; reason: string } {
  const op = operationSettings()
  let team = sellers().filter((s) => !only.length || only.includes(s.id))
  if (!team.length) return { ok: false, reason: 'Nenhum vendedor cadastrado para receber reuniões.' }
  // o agente pode pedir um advogado específico da lista (pelo nome)
  if (prefer?.trim()) {
    const f = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    const hit = team.filter((s) => f(s.name).includes(f(prefer.trim())))
    if (!hit.length) return { ok: false, reason: `Não há “${prefer}” na lista. Chame listar_advogados e escolha um nome de lá.` }
    team = hit
  }
  if (startTs < Date.now() + 30 * 60_000) return { ok: false, reason: 'Esse horário já passou ou está muito próximo.' }
  const p = brParts(startTs)
  if (!op.meetingHours.days.includes(p.dow) || p.hm < op.meetingHours.start || p.hm >= op.meetingHours.end) return { ok: false, reason: `Fora do horário de atendimento (${op.meetingHours.start}–${op.meetingHours.end}, dias úteis).` }
  const endTs = startTs + op.meetingMinutes * 60_000
  const dayStart = brTs(p.day, '00:00')
  const busy = busyRanges(dayStart, dayStart + 86_400_000)
  const free = team.filter((s) => !busy.some((b) => b.assignee_id === s.id && overlaps(startTs, endTs, b.start_ts, b.end_ts)))
  if (!free.length) return { ok: false, reason: 'Todos os vendedores estão ocupados nesse horário.' }
  const load = (s: Collaborator) => busy.filter((b) => b.assignee_id === s.id).length
  free.sort((a, b) => load(a) - load(b))
  return { ok: true, seller: free[0], endTs }
}
