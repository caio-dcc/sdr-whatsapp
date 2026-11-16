import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-intake-'))

const repo = await import('./repo')
const { leadFromBitrixEvent, isBitrixEvent } = await import('./bitrixIntake')
const { scoreOf } = await import('../shared/score')

/* Bitrix falso: responde crm.*.get pelo método chamado */
const db: Record<string, any> = {
  'crm.lead.get': { ID: '5', TITLE: 'Lead teste', NAME: 'Maria', LAST_NAME: 'Souza', STATUS_ID: 'NEW', PHONE: [{ VALUE: '(31) 3333-4444', VALUE_TYPE: 'WORK' }, { VALUE: '+55 31 99999-1234', VALUE_TYPE: 'MOBILE' }] },
  'crm.deal.get': { ID: '9', TITLE: 'Negócio', STAGE_ID: 'C2:NEW', CONTACT_ID: '77' },
  'crm.contact.get': { ID: '77', NAME: 'João', LAST_NAME: 'Lima', PHONE: [{ VALUE: '11988887777', VALUE_TYPE: 'WORK' }] },
}
globalThis.fetch = (async (url: string) => {
  const method = String(url).split('/').pop()!.replace('.json', '')
  return new Response(JSON.stringify({ result: db[method] }), { status: 200 })
}) as typeof fetch
repo.setSetting('bitrix', { ...repo.DEFAULT_BITRIX, webhookUrl: 'https://x.bitrix24.com.br/rest/1/abc123/' })
const hook = { id: 'h1', name: 'Teste', token: 't', enabled: true, prospectStageId: '', destination: null }
const hookLead = { ...hook, prospectStageId: 'lead:NEW' }
const hookDeal = { ...hook, prospectStageId: 'deal:C2:NEW' }

const ev = (event: string, id: string) => ({ event, data: { FIELDS: { ID: id } } })

describe('webhook de saída do Bitrix', () => {
  it('reconhece os eventos', () => {
    assert.ok(isBitrixEvent(ev('ONCRMLEADADD', '1')))
    assert.ok(isBitrixEvent(ev('onCrmDealUpdate', '1')))
    assert.ok(!isBitrixEvent({ phone: '1' }))
  })
  it('lead: lê o celular (prefere MOBILE) e o nome', async () => {
    const r = await leadFromBitrixEvent(ev('ONCRMLEADADD', '5'), hookLead)
    assert.equal(r.lead?.phone, '5531999991234')
    assert.equal(r.lead?.name, 'Maria Souza')
    assert.equal(r.lead?.bitrixRef, 'lead:5')
  })
  it('negócio: pega o telefone do contato vinculado', async () => {
    const r = await leadFromBitrixEvent(ev('ONCRMDEALADD', '9'), hookDeal)
    assert.equal(r.lead?.phone, '5511988887777')
    assert.equal(r.lead?.name, 'João Lima')
  })
  it('sem funil/etapa configurados o webhook não dispara nada', async () => {
    for (const e of [ev('ONCRMLEADADD', '5'), ev('ONCRMDEALADD', '9'), ev('ONCRMCONTACTADD', '77')]) {
      const r = await leadFromBitrixEvent(e, hook)
      assert.equal(r.lead, undefined)
      assert.match(r.ignored!, /não tem funil\/etapa/)
    }
  })
  it('filtro de etapa ignora o que está fora', async () => {
    const r = await leadFromBitrixEvent(ev('ONCRMDEALADD', '9'), { ...hook, prospectStageId: 'C2:PROSPECTAR' })
    assert.equal(r.lead, undefined)
    assert.match(r.ignored!, /fora do filtro/)
  })
})

describe('nota 0–10 da conversa', () => {
  const base = { stage: 'engaged' as const, unanswered: 0, needsHuman: false, inCount: 3, lastMessageAt: Date.now(), hasMeeting: false }
  it('cresce com etapa e engajamento, cai com silêncio', () => {
    const confirming = scoreOf({ ...base, stage: 'confirming', inCount: 0 })
    const engaged = scoreOf(base)
    const closing = scoreOf({ ...base, stage: 'closing' })
    assert.ok(confirming < engaged && engaged < closing)
    assert.ok(scoreOf({ ...base, unanswered: 2 }) < engaged)
    assert.ok(scoreOf({ ...base, needsHuman: true }) < engaged)
    assert.equal(scoreOf({ ...base, hasMeeting: true }), 10)
    for (const s of [confirming, engaged, closing]) assert.ok(s >= 0 && s <= 10)
  })
})

describe('webhooks por funil', () => {
  it('filtro "deal:" só vale para negócios; contato e lead ficam de fora', async () => {
    const h = { ...hook, prospectStageId: 'deal:C2:NEW' }
    assert.ok((await leadFromBitrixEvent(ev('ONCRMDEALADD', '9'), h)).lead)
    assert.match((await leadFromBitrixEvent(ev('ONCRMLEADADD', '5'), h)).ignored!, /só prospecta deal/)
    assert.match((await leadFromBitrixEvent(ev('ONCRMCONTACTADD', '77'), h)).ignored!, /ignorado/)
  })
  it('o card qualificado vai para o funil do webhook de origem (senão o padrão)', () => {
    repo.setSetting('bitrix', { ...repo.DEFAULT_BITRIX, webhookUrl: 'https://x.bitrix24.com.br/rest/1/abc123/', entity: 'deal', categoryId: '1', stageId: 'C1:NEW', sourceId: 'WHATSAPP' })
    const [main] = repo.listHooks()
    const custom = { id: 'h-vip', name: 'VIP', token: 'tk-vip', enabled: true, prospectStageId: '', destination: { entity: 'deal' as const, categoryId: '5', stageId: 'C5:NEW', sourceId: 'VIP' } }
    repo.saveHooks([main, custom])
    const a = repo.createLead({ phone: '5531900000001', name: 'A' }).lead
    const b = repo.createLead({ phone: '5531900000002', name: 'B' }).lead
    const c = repo.createLead({ phone: '5531900000003', name: 'C' }).lead
    repo.setLeadHook(a.id, main.id)
    repo.setLeadHook(b.id, custom.id)
    assert.deepEqual(repo.destinationForLead(a.id), { entity: 'deal', categoryId: '1', stageId: 'C1:NEW', sourceId: 'WHATSAPP' }) // padrão
    assert.deepEqual(repo.destinationForLead(b.id), custom.destination) // específico
    assert.equal(repo.destinationForLead(c.id).categoryId, '1') // sem webhook: padrão
    assert.equal(repo.hookByToken('tk-vip')?.name, 'VIP')
  })
})
