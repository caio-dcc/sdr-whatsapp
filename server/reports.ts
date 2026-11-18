import type { OutcomeKind, Outcome, ReportData, ReportProspectRow, Triage } from '@shared/types'
import { OUTCOME_KIND_LABEL } from '@shared/types'
import { all, get } from './db'

/* Relatório do período. Entrada de conversas = criadas no período; desfechos = encerradas no período. */
export function buildReport(from: number, to: number, instanceId?: string): ReportData {
  const inst = instanceId ? ' AND c.instance_id = ?' : ''
  const ip = instanceId ? [instanceId] : []
  const n = (sql: string, ...p: unknown[]) => get<{ n: number }>(sql, ...p)?.n ?? 0

  const contacted = n(`SELECT COUNT(*) AS n FROM conversations c WHERE c.imported = 0 AND c.created_at >= ? AND c.created_at < ?${inst}`, from, to, ...ip)
  const confirmed = n(`SELECT COUNT(*) AS n FROM conversations c WHERE c.imported = 0 AND c.created_at >= ? AND c.created_at < ?${inst} AND (c.stage != 'confirming' OR c.outcome = 'success')`, from, to, ...ip)
  const replied = n(`SELECT COUNT(*) AS n FROM conversations c WHERE c.imported = 0 AND c.created_at >= ? AND c.created_at < ?${inst} AND c.first_reply_at IS NOT NULL`, from, to, ...ip)
  const closed = (extra: string) => n(`SELECT COUNT(*) AS n FROM conversations c WHERE c.imported = 0 AND c.closed_at >= ? AND c.closed_at < ?${inst} ${extra}`, from, to, ...ip)
  const success = closed("AND c.outcome = 'success'")
  const failed = closed("AND c.outcome = 'failed'")
  const meetings = closed("AND c.outcome = 'success' AND c.outcome_kind = 'meeting'")
  const contracts = closed("AND c.outcome = 'success' AND c.outcome_kind = 'contract'")
  const leads = n("SELECT COUNT(*) AS n FROM leads WHERE source != 'whatsapp_import' AND created_at >= ? AND created_at < ?", from, to)
  const handoffs = n("SELECT COUNT(*) AS n FROM events WHERE type = 'needs_human' AND ts >= ? AND ts < ?", from, to)
  const msgJoin = `FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.imported = 0 AND m.ts >= ? AND m.ts < ? AND m.author != 'system'${inst}`
  const messagesOut = n(`SELECT COUNT(*) AS n ${msgJoin} AND m.direction = 'out'`, from, to, ...ip)
  const messagesIn = n(`SELECT COUNT(*) AS n ${msgJoin} AND m.direction = 'in'`, from, to, ...ip)
  const avg = get<{ a: number | null }>(`SELECT AVG(c.first_reply_at - c.created_at) AS a FROM conversations c WHERE c.imported = 0 AND c.created_at >= ? AND c.created_at < ?${inst} AND c.first_reply_at IS NOT NULL`, from, to, ...ip)?.a

  const failures = all<{ k: OutcomeKind; n: number }>(`SELECT c.outcome_kind AS k, COUNT(*) AS n FROM conversations c WHERE c.imported = 0 AND c.closed_at >= ? AND c.closed_at < ?${inst} AND c.outcome = 'failed' GROUP BY c.outcome_kind ORDER BY n DESC`, from, to, ...ip).map((r) => ({ kind: (r.k ?? 'other') as OutcomeKind, label: OUTCOME_KIND_LABEL[(r.k ?? 'other') as OutcomeKind], count: r.n }))

  const day = (col: string) => `strftime('%Y-%m-%d', c.${col} / 1000 - 10800, 'unixepoch')`
  const map = new Map<string, { day: string; contacted: number; success: number; failed: number }>()
  const slot = (d: string) => map.get(d) ?? map.set(d, { day: d, contacted: 0, success: 0, failed: 0 }).get(d)!
  for (const r of all<{ d: string; n: number }>(`SELECT ${day('created_at')} AS d, COUNT(*) AS n FROM conversations c WHERE c.imported = 0 AND c.created_at >= ? AND c.created_at < ?${inst} GROUP BY d`, from, to, ...ip)) slot(r.d).contacted = r.n
  for (const r of all<{ d: string; o: string; n: number }>(`SELECT ${day('closed_at')} AS d, c.outcome AS o, COUNT(*) AS n FROM conversations c WHERE c.imported = 0 AND c.closed_at >= ? AND c.closed_at < ?${inst} AND c.outcome IS NOT NULL GROUP BY d, c.outcome`, from, to, ...ip)) slot(r.d)[r.o === 'success' ? 'success' : 'failed'] = r.n
  const daily = [...map.values()].sort((a, b) => a.day.localeCompare(b.day))

  const byInstance = all<any>(
    `SELECT i.id, i.label, i.phone, i.status,
      (SELECT COUNT(*) FROM conversations c WHERE c.imported = 0 AND c.instance_id = i.id AND c.created_at >= ? AND c.created_at < ?) AS contacted,
      (SELECT COUNT(*) FROM conversations c WHERE c.imported = 0 AND c.instance_id = i.id AND c.created_at >= ? AND c.created_at < ? AND c.first_reply_at IS NOT NULL) AS replied,
      (SELECT COUNT(*) FROM conversations c WHERE c.imported = 0 AND c.instance_id = i.id AND c.closed_at >= ? AND c.closed_at < ? AND c.outcome = 'success') AS success,
      (SELECT COUNT(*) FROM conversations c WHERE c.imported = 0 AND c.instance_id = i.id AND c.closed_at >= ? AND c.closed_at < ? AND c.outcome = 'failed') AS failed,
      (SELECT COUNT(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.imported = 0 AND c.instance_id = i.id AND m.ts >= ? AND m.ts < ? AND m.direction = 'out' AND m.author != 'system') AS messages_out
     FROM instances i ${instanceId ? 'WHERE i.id = ?' : ''} ORDER BY i.priority`,
    from, to, from, to, from, to, from, to, from, to, ...ip,
  ).map((r) => ({ instanceId: r.id, label: r.label, phone: r.phone, contacted: r.contacted, replied: r.replied, success: r.success, failed: r.failed, messagesOut: r.messages_out, banned: r.status === 'logged_out' }))

  const prospects: ReportProspectRow[] = all<any>(
    `SELECT c.id, a.label AS agent_label, i.label AS instance_label, i.phone AS from_phone, l.name AS lead_name, l.phone AS lead_phone,
      c.outcome, c.outcome_kind, c.created_at, c.triage, c.hostility, c.understanding, c.reception, c.temperature, c.avg_reply_sec
     FROM conversations c
     JOIN leads l ON l.id = c.lead_id
     LEFT JOIN instances i ON i.id = c.instance_id
     LEFT JOIN agents a ON a.id = i.agent_id
     WHERE c.imported = 0 AND c.created_at >= ? AND c.created_at < ?${inst}
     ORDER BY c.created_at DESC`,
    from, to, ...ip,
  ).map((r) => ({
    conversationId: r.id,
    agentLabel: r.agent_label,
    instanceLabel: r.instance_label,
    fromPhone: r.from_phone,
    leadName: r.lead_name,
    leadPhone: r.lead_phone,
    outcome: r.outcome as Outcome | null,
    outcomeKind: r.outcome_kind as OutcomeKind | null,
    createdAt: r.created_at,
    traits: r.triage
      ? { hostility: r.hostility ?? 0, understanding: r.understanding ?? 5, reception: r.reception ?? 5, temperature: r.temperature ?? 5, avgReplySeconds: r.avg_reply_sec ?? null, triage: r.triage as Triage }
      : null,
  }))

  const finished = success + failed
  return {
    from,
    to,
    totals: {
      leads,
      contacted,
      confirmed,
      replied,
      success,
      failed,
      meetings,
      contracts,
      handoffs,
      messagesOut,
      messagesIn,
      successRate: finished ? success / finished : 0,
      replyRate: contacted ? replied / contacted : 0,
      avgFirstReplyMinutes: avg == null ? null : Math.round((avg / 60_000) * 10) / 10,
    },
    failures,
    daily,
    byInstance,
    prospects,
  }
}
