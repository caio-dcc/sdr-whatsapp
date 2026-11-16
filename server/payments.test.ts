import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-pay-'))

const repo = await import('./repo')
const { amountsIn, createPaymentLink } = await import('./payments')
const { buildTools } = await import('./agent/tools')
const { pickSeller } = await import('./flows/schedule')

describe('valores citados (anti-alucinação)', () => {
  it('lê formatos brasileiros', () => {
    assert.deepEqual(amountsIn('R$ 40.000,00 e 1500,50 e 2.300'), [40000, 1500.5, 2300])
  })
})

describe('cobrança: link de pagamento', () => {
  const inst = repo.createInstance('Num pay')
  const lead = repo.createLead({ phone: '5511977770000', name: 'Cabriel', data: { manual: { kind: 'cobranca', tone: 'formal', company: 'DAP', instruction: 'x' }, card: { Total: 'R$ 40.000,00' } }, source: 'manual' }).lead
  const conv = repo.createConversation({ leadId: lead.id, instanceId: inst.id, jid: '5511977770000@s.whatsapp.net' })
  const run = async (name: string, args: object, pending = {}) => {
    const ctx = { instance: repo.getInstance(inst.id)!, conversationId: conv.id, leadId: lead.id, pending }
    return String(await buildTools(ctx as never).find((t) => t.name === name)!.invoke(args))
  }

  it('sem provedor configurado, não gera', async () => {
    assert.match(await run('gerar_link_pagamento', { valor: 40000 }), /não configurado/)
  })

  it('gera com valor do card; recusa valor que ninguém citou; limite', async () => {
    repo.setSetting('payment', { provider: 'template', urlTemplate: 'https://pay.exemplo.com/p?v={{valor}}&ref={{referencia}}&d={{descricao}}', maxAmount: 50000 })
    const pending: { link?: string; outcome?: { kind: string } } = {}
    const ok = await run('gerar_link_pagamento', { valor: 40000, descricao: 'Parcela única' }, pending)
    assert.match(ok, /https:\/\/pay\.exemplo\.com\/p\?v=40000\.00&ref=.*&d=Parcela%20%C3%BAnica/)
    assert.equal(pending.outcome?.kind, 'payment')
    assert.ok(pending.link)
    assert.match(await run('gerar_link_pagamento', { valor: 999 }), /não consta no card/)
    await assert.rejects(createPaymentLink({ amount: 60000, description: 'x', reference: 'r', name: null, phone: '1' }), /limite/)
  })

  it('finalidade SDR não gera link', async () => {
    const l2 = repo.createLead({ phone: '5511977771111', name: 'X', data: { manual: { kind: 'sdr', tone: 'formal', company: '', instruction: 'x' } }, source: 'manual' }).lead
    const c2 = repo.createConversation({ leadId: l2.id, instanceId: inst.id, jid: '5511977771111@s.whatsapp.net' })
    const t = buildTools({ instance: repo.getInstance(inst.id)!, conversationId: c2.id, leadId: l2.id, pending: {} } as never).find((x) => x.name === 'gerar_link_pagamento')!
    assert.match(String(await t.invoke({ valor: 10 })), /não se aplica/i)
  })
})

describe('advogado da lista', () => {
  it('escolhe por nome; nome inexistente é recusado', () => {
    repo.upsertCollaborator({ name: 'Dr. Bruno Durão', isSeller: true, bitrixUserId: '1' })
    repo.upsertCollaborator({ name: 'Dra. Ana Lima', isSeller: true, bitrixUserId: '2' })
    // próxima segunda 10:00 (Brasília) no futuro
    const d = new Date(Date.now() + 8 * 86400_000)
    while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1)
    d.setUTCHours(13, 0, 0, 0)
    const r = pickSeller(d.getTime(), 'bruno')
    assert.ok(r.ok && r.seller.name.includes('Bruno'))
    const bad = pickSeller(d.getTime(), 'fulano')
    assert.ok(!bad.ok && /listar_advogados/.test(bad.reason))
  })
})
