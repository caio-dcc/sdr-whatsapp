import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-ins-'))

const repo = await import('./repo')
const { buildInsights } = await import('./insights')

const a = repo.createInstance('Número A')
const b = repo.createInstance('Número B')

function conv(instId: string, phone: string, name: string, msgs: ['in' | 'out', string][], o: { outcome?: 'success' | 'failed'; stage?: 'engaged'; replied?: boolean } = {}) {
  const lead = repo.createLead({ phone, name, source: 'bitrix' }).lead
  const c = repo.createConversation({ leadId: lead.id, instanceId: instId, jid: `${phone}@s.whatsapp.net` })
  let ts = Date.now() - 60_000
  for (const [dir, text] of msgs) repo.addMessage({ conversationId: c.id, direction: dir, author: dir === 'in' ? 'lead' : 'agent', text, ts: (ts += 1000) })
  if (o.replied !== false && msgs.some(([d]) => d === 'in')) repo.patchConversation(c.id, { firstReplyAt: Date.now() - 30_000 })
  if (o.stage) repo.patchConversation(c.id, { stage: o.stage })
  if (o.outcome) repo.patchConversation(c.id, { mode: 'closed', outcome: o.outcome, outcomeKind: o.outcome === 'success' ? 'meeting' : 'declined', closedAt: Date.now() })
  return c
}

describe('desempenho: números, abordagem e contra-argumentação', () => {
  conv(a.id, '5511911110001', 'Ana', [['out', 'Olá, é a Ana?'], ['in', 'Sim'], ['out', 'Posso explicar?'], ['in', 'Achei caro, quanto custa?'], ['out', 'Na reunião o vendedor detalha, sem compromisso.'], ['in', 'Ok, pode marcar']], { outcome: 'success', stage: 'engaged' })
  conv(a.id, '5511911110002', 'Bruno', [['out', 'Olá, é o Bruno?'], ['in', 'Sim'], ['out', 'Podemos conversar?'], ['in', 'Não tenho interesse']], { outcome: 'failed', stage: 'engaged' })
  conv(b.id, '5511911110003', 'Carla', [['out', 'Olá, é a Carla?']], { replied: false })
  conv(b.id, '5511911110004', 'Davi', [['out', 'Olá, é o Davi?'], ['in', 'Sim'], ['out', 'Explico?'], ['in', 'Vou pensar, meu CPF 529.982.247-25'], ['out', 'Sem pressa, qual o melhor horário?']], { stage: 'engaged' })

  const r = buildInsights(Date.now() - 3600_000, Date.now() + 3600_000)

  it('conclusão e fracasso por número', () => {
    assert.equal(r.funnel.contacted, 4)
    assert.equal(r.funnel.success, 1)
    assert.equal(r.funnel.failed, 1)
    assert.equal(r.funnel.open, 2)
    assert.equal(r.funnel.replied, 3)
    const A = r.byInstance.find((i) => i.instanceId === a.id)!
    const B = r.byInstance.find((i) => i.instanceId === b.id)!
    assert.deepEqual([A.contacted, A.success, A.failed, A.successRate], [2, 1, 1, 0.5])
    assert.deepEqual([B.contacted, B.success, B.failed, B.open], [2, 0, 0, 2])
  })

  it('abordagem: taxas e exemplos de quem converteu e de quem não', () => {
    assert.equal(r.approach.replyRate, 0.75)
    assert.equal(r.approach.avgAgentMsgsToSuccess, 3)
    assert.ok(r.approach.openingText?.startsWith('Olá'))
    assert.equal(r.approach.examples.filter((e) => e.result === 'success').length, 1)
    assert.equal(r.approach.examples.filter((e) => e.result === 'failed').length, 1)
  })

  it('objeções por tema, resposta da IA e desfecho', () => {
    const t = Object.fromEntries(r.objections.byTopic.map((x) => [x.topic, x]))
    assert.equal(r.objections.total, 3)
    assert.equal(t.price.won, 1)
    assert.equal(t.price.continued, 1)
    assert.equal(t.no_interest.lost, 1)
    assert.equal(t.think.total, 1)
    assert.equal(r.objections.countered, 2) // "sem interesse": a IA não escreveu mais nada
    const ex = r.objections.examples.find((e) => e.topic === 'price')!
    assert.equal(ex.excerpt.find((m) => m.hit)?.who, 'lead')
    assert.ok(ex.excerpt.some((m) => m.who === 'agent' && m.text.includes('vendedor')))
  })

  it('não vaza CPF nos exemplos', () => {
    const all = JSON.stringify(r)
    assert.ok(!all.includes('529.982.247-25'))
  })

  it('filtra por número', () => {
    const only = buildInsights(Date.now() - 3600_000, Date.now() + 3600_000, b.id)
    assert.equal(only.funnel.contacted, 2)
    assert.equal(only.byInstance.length, 1)
  })
})
