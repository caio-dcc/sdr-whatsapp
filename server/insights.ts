import type { InsightExample, InsightsData, ObjectionTopic } from '@shared/types'
import { OBJECTION_LABEL } from '@shared/types'
import { all, get } from './db'
import { clip, fold } from './util'

/*
 * Desempenho dos números, da abordagem e da contra-argumentação da IA (painel do Calendário).
 * Coorte: conversas CRIADAS no período e o que aconteceu com cada uma (assim as taxas somam 100%).
 * Objeção = fala do cliente que bate com um dos temas abaixo; a "resposta" é a próxima mensagem da IA.
 */

const TOPICS: [ObjectionTopic, RegExp][] = [
  ['price', / (caro|cara|custa|custo|valor|valores|preco|precos|quanto (e|custa|cobra|fica)|cobram|cobra|gratis|de graca|pagar|dinheiro) /],
  ['trust', / (golpe|fraude|falso|falsa|confianca|confiavel|desconfi|quem (e voce|e vc|fala|e)|como (conseguiu|pegou|achou|obteve) (meu|o meu)|onde (conseguiu|pegou) (meu|o meu)|de onde (e|voces|vc)|seguro|verdade) /],
  ['no_time', / (sem tempo|ocupad[oa]|agora nao|nao posso (agora|falar)|trabalhando|em reuniao|mais tarde|outra hora|depois eu|me ligue depois|volte depois|semana que vem) /],
  ['think', / (pensar|vou ver|vou analisar|talvez|nao sei|duvida|preciso ver|conversar com (meu|minha)|ver com (meu|minha)|te aviso|aviso depois|qualquer coisa eu) /],
  ['already', / (ja (tenho|resolvi|resolveu|fiz|fechei|contratei|tem|estou)|tenho advogado|meu advogado|ja tenho) /],
  ['no_interest', / (nao tenho interesse|sem interesse|nao quero|nao preciso|nao me interessa|nao obrigad[oa]|deixa pra la|pare |parar |para de|nao (me )?(envie|mande|chame|incomode)|me tire|remova|descadastr) /],
]

const norm = (t: string) => ` ${fold(t).replace(/[^a-z0-9]+/g, ' ').trim()} `
const topicOf = (text: string): ObjectionTopic | null => {
  const t = norm(text)
  for (const [k, re] of TOPICS) if (re.test(t)) return k
  return null
}

/** nada de CPF ou telefone inteiro nos exemplos */
const mask = (s: string) => s.replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '•••.•••.•••-••').replace(/\+?\b\d{2}\s?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b/g, '(•• ) •••••-••••')

interface Row {
  conversation_id: string
  direction: 'in' | 'out'
  author: string
  text: string
  ts: number
}

interface ConvRow {
  id: string
  lead_name: string | null
  instance_id: string | null
  instance_label: string | null
  outcome: string | null
  stage: string
  created_at: number
  first_reply_at: number | null
}

const pct = (a: number, b: number) => (b ? a / b : 0)

export function buildInsights(from: number, to: number, instanceId?: string): InsightsData {
  const inst = instanceId ? ' AND c.instance_id = ?' : ''
  const ip = instanceId ? [instanceId] : []

  const convs = all<ConvRow>(
    `SELECT c.id, l.name AS lead_name, c.instance_id, i.label AS instance_label, c.outcome, c.stage, c.created_at, c.first_reply_at
     FROM conversations c JOIN leads l ON l.id = c.lead_id LEFT JOIN instances i ON i.id = c.instance_id
     WHERE c.imported = 0 AND c.created_at >= ? AND c.created_at < ?${inst}`,
    from,
    to,
    ...ip,
  )

  /* ---------- por número ---------- */
  const funnel = { contacted: 0, replied: 0, engaged: 0, success: 0, failed: 0, open: 0 }
  const per = new Map<string, { instanceId: string; label: string; phone: string | null; contacted: number; replied: number; engaged: number; success: number; failed: number; open: number; successRate: number; failRate: number; banned: boolean }>()
  for (const i of all<{ id: string; label: string; phone: string | null; status: string }>(`SELECT id, label, phone, status FROM instances ${instanceId ? 'WHERE id = ?' : ''} ORDER BY priority`, ...ip)) {
    per.set(i.id, { instanceId: i.id, label: i.label, phone: i.phone, contacted: 0, replied: 0, engaged: 0, success: 0, failed: 0, open: 0, successRate: 0, failRate: 0, banned: i.status === 'logged_out' })
  }
  for (const c of convs) {
    const engaged = c.stage !== 'confirming' || c.outcome === 'success'
    const replied = c.first_reply_at != null
    const k = c.outcome === 'success' ? 'success' : c.outcome === 'failed' ? 'failed' : 'open'
    funnel.contacted++
    funnel[k]++
    if (replied) funnel.replied++
    if (engaged) funnel.engaged++
    const p = c.instance_id ? per.get(c.instance_id) : undefined
    if (!p) continue
    p.contacted++
    p[k]++
    if (replied) p.replied++
    if (engaged) p.engaged++
  }
  const byInstance = [...per.values()].filter((p) => p.contacted > 0 || !instanceId).map((p) => ({ ...p, successRate: pct(p.success, p.contacted), failRate: pct(p.failed, p.contacted) }))

  /* ---------- mensagens (sem as de sistema) ---------- */
  const msgs = convs.length
    ? all<Row>(
        `SELECT m.conversation_id, m.direction, m.author, m.text, m.ts FROM messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE c.imported = 0 AND c.created_at >= ? AND c.created_at < ?${inst} AND m.author != 'system' AND m.kind IN ('text','audio') AND m.text != ''
         ORDER BY m.conversation_id, m.ts`,
        from,
        to,
        ...ip,
      )
    : []
  const threads = new Map<string, Row[]>()
  for (const m of msgs) (threads.get(m.conversation_id) ?? threads.set(m.conversation_id, []).get(m.conversation_id)!).push(m)

  const excerptOf = (rows: Row[], from: number, to: number, hit = -1): InsightExample['excerpt'] =>
    rows.slice(Math.max(0, from), to).map((m, k) => ({ who: m.direction === 'in' ? ('lead' as const) : ('agent' as const), text: mask(clip(m.text, 420)), ...(Math.max(0, from) + k === hit ? { hit: true } : {}) }))
  const resultOf = (c: ConvRow): 'success' | 'failed' | 'open' => (c.outcome === 'success' ? 'success' : c.outcome === 'failed' ? 'failed' : 'open')

  /* ---------- abordagem ---------- */
  const firstReplies: number[] = []
  const agentMsgsToWin: number[] = []
  for (const c of convs) {
    if (c.first_reply_at != null) firstReplies.push(c.first_reply_at - c.created_at)
    if (c.outcome === 'success') agentMsgsToWin.push((threads.get(c.id) ?? []).filter((m) => m.direction === 'out').length)
  }
  firstReplies.sort((a, b) => a - b)
  const median = firstReplies.length ? firstReplies[Math.floor(firstReplies.length / 2)] : null

  const opening = get<{ text: string }>(
    `SELECT m.text FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.imported = 0 AND c.created_at >= ? AND c.created_at < ?${inst} AND m.direction = 'out' AND m.author = 'agent' AND m.text != '' ORDER BY m.ts LIMIT 1`,
    from,
    to,
    ...ip,
  )?.text

  // exemplos: conversas que converteram e que fracassaram (as mais recentes com troca de mensagens)
  const approachEx: InsightExample[] = []
  const pick = (res: 'success' | 'failed', n: number) => {
    const list = convs
      .filter((c) => resultOf(c) === res && (threads.get(c.id)?.some((m) => m.direction === 'in') ?? false))
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, n)
    for (const c of list) {
      const rows = threads.get(c.id) ?? []
      approachEx.push({ conversationId: c.id, leadName: c.lead_name, instanceLabel: c.instance_label, result: res, ts: c.created_at, excerpt: excerptOf(rows, 0, 8) })
    }
  }
  pick('success', 4)
  pick('failed', 4)

  /* ---------- contra-argumentação ---------- */
  const byTopic = new Map<ObjectionTopic, { total: number; continued: number; won: number; lost: number }>()
  const obj = { total: 0, countered: 0, continued: 0, won: 0, lost: 0 }
  const objEx: InsightExample[] = []
  for (const c of convs) {
    const rows = threads.get(c.id) ?? []
    const topicsDone = new Set<ObjectionTopic>()
    for (let i = 0; i < rows.length; i++) {
      const m = rows[i]
      if (m.direction !== 'in' || m.author !== 'lead') continue
      const topic = topicOf(m.text)
      if (!topic || topicsDone.has(topic)) continue
      topicsDone.add(topic) // no máximo uma objeção por tema em cada conversa
      const answerIdx = rows.findIndex((r, k) => k > i && r.direction === 'out' && r.author === 'agent')
      const countered = answerIdx >= 0
      const continued = countered && rows.some((r, k) => k > answerIdx && r.direction === 'in')
      const res = resultOf(c)
      const t = byTopic.get(topic) ?? byTopic.set(topic, { total: 0, continued: 0, won: 0, lost: 0 }).get(topic)!
      obj.total++
      t.total++
      if (countered) obj.countered++
      if (continued) {
        obj.continued++
        t.continued++
      }
      if (res === 'success') {
        obj.won++
        t.won++
      } else if (res === 'failed') {
        obj.lost++
        t.lost++
      }
      objEx.push({ conversationId: c.id, leadName: c.lead_name, instanceLabel: c.instance_label, result: res, topic, countered, continued, ts: m.ts, excerpt: excerptOf(rows, i - 2, Math.max(i + 1, answerIdx + 3), i) })
    }
  }
  // exemplos variados: primeiro os que converteram, depois os perdidos, depois o resto, no máximo 3 por tema
  const rank = (e: InsightExample) => (e.result === 'success' ? 0 : e.continued ? 1 : e.result === 'failed' ? 2 : 3)
  const perTopic = new Map<string, number>()
  const examples = objEx
    .sort((a, b) => rank(a) - rank(b) || b.ts - a.ts)
    .filter((e) => {
      const n = perTopic.get(`${e.topic}`) ?? 0
      perTopic.set(`${e.topic}`, n + 1)
      return n < 3 && (e.countered || e.result === 'failed')
    })
    .slice(0, 24)

  return {
    from,
    to,
    funnel,
    byInstance,
    approach: {
      replyRate: pct(funnel.replied, funnel.contacted),
      engagedRate: pct(funnel.engaged, funnel.contacted),
      avgAgentMsgsToSuccess: agentMsgsToWin.length ? Math.round((agentMsgsToWin.reduce((a, b) => a + b, 0) / agentMsgsToWin.length) * 10) / 10 : null,
      medianFirstReplyMinutes: median == null ? null : Math.round((median / 60_000) * 10) / 10,
      openingText: opening ? mask(clip(opening, 500)) : null,
      examples: approachEx,
    },
    objections: {
      ...obj,
      byTopic: [...byTopic.entries()].map(([topic, v]) => ({ topic, label: OBJECTION_LABEL[topic], ...v })).sort((a, b) => b.total - a.total),
      examples,
    },
  }
}
