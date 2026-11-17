import type { AgentQueue, LeadStatus } from '@shared/types'
import { all, get } from '../db'
import { hooksOfAgent, operationSettings } from '../repo'
import { inBusinessHours } from '../flows/converse'
import { pickInstance, queueState } from '../flows/outbound'

/*
 * Fila de disparos do agente: os leads dele (pedidos ao agente ou vindos dos webhooks que ele atende)
 * que aguardam contato ("new"/"queued") e o andamento dos já contatados.
 */

const scope = (agentId: string) => {
  const hooks = hooksOfAgent(agentId).filter((h) => h.instanceIds.length).map((h) => h.hookId)
  const ph = hooks.map(() => '?').join(',')
  return { where: `(l.agent_id = ?${hooks.length ? ` OR l.hook_id IN (${ph})` : ''})`, args: [agentId, ...hooks] }
}

/** leads "novos" deste agente (os que o botão "Disparar fila" coloca na fila agora) */
export const newLeadIds = (agentId: string): string[] => {
  const { where, args } = scope(agentId)
  return all<{ id: string }>(`SELECT l.id FROM leads l WHERE l.status = 'new' AND ${where} ORDER BY l.created_at`, ...args).map((r) => r.id)
}

export function buildAgentQueue(agentId: string): AgentQueue {
  const { where, args } = scope(agentId)
  const byStatus = new Map(all<{ status: LeadStatus; n: number }>(`SELECT l.status AS status, COUNT(*) AS n FROM leads l WHERE ${where} GROUP BY l.status`, ...args).map((r) => [r.status, r.n]))
  const n = (...s: LeadStatus[]) => s.reduce((a, k) => a + (byStatus.get(k) ?? 0), 0)
  const startOfDay = new Date().setHours(0, 0, 0, 0)
  const contactedToday = get<{ n: number }>(`SELECT COUNT(DISTINCT c.lead_id) AS n FROM conversations c JOIN leads l ON l.id = c.lead_id JOIN instances i ON i.id = c.instance_id WHERE c.created_at >= ? AND i.agent_id = ?`, startOfDay, agentId)?.n ?? 0
  const op = operationSettings()
  const waiting = n('new', 'queued')
  const avgGap = (op.firstContactGapMin + op.firstContactGapMax) / 2
  const items = all<{ id: string; name: string | null; phone: string; status: LeadStatus; source: string; updated_at: number }>(
    `SELECT l.id, l.name, l.phone, l.status, l.source, l.updated_at FROM leads l WHERE ${where} ORDER BY CASE WHEN l.status IN ('queued','new') THEN 0 ELSE 1 END, l.updated_at DESC LIMIT 60`,
    ...args,
  ).map((r) => ({ id: r.id, name: r.name, phone: r.phone, status: r.status, source: r.source, updatedAt: r.updated_at }))
  const events = all<{ ts: number; level: string; text: string }>("SELECT ts, level, text FROM events WHERE type IN ('first_contact','fallback') ORDER BY ts DESC LIMIT 12")
  const numbersReady = (() => {
    const tried: string[] = []
    for (let i = 0; i < 20; i++) {
      const x = pickInstance(tried, agentId)
      if (!x) break
      tried.push(x.id)
    }
    return tried.length
  })()
  return {
    counts: { new: n('new'), queued: n('queued'), contacted: n('contacted'), replied: n('replied', 'won', 'lost', 'opted_out'), invalid: n('invalid'), total: [...byStatus.values()].reduce((a, b) => a + b, 0), contactedToday },
    worker: queueState(),
    gapSeconds: { min: op.firstContactGapMin, max: op.firstContactGapMax },
    inBusinessHours: inBusinessHours(),
    numbersReady,
    etaMinutes: waiting && numbersReady ? Math.ceil((waiting * avgGap) / 60) : null,
    items,
    events,
  }
}
