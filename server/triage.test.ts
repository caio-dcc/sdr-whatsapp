import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-triage-'))

const repo = await import('./repo')
const { avgReplySeconds, heuristicTraits, assessConversation, touchReplyTime } = await import('./flows/triage')
const { slownessOf, humanSeconds } = await import('../shared/score')
const { fillCard, cardOf } = await import('./agent/prompt')
const { leadFromBitrixEvent } = await import('./bitrixIntake')

const inst = repo.createInstance('Número triagem')

function conv(phone: string, msgs: ['in' | 'out', string, number][]) {
  const lead = repo.createLead({ phone, name: 'Cliente', source: 'bitrix' }).lead
  const c = repo.createConversation({ leadId: lead.id, instanceId: inst.id, jid: `${phone}@s.whatsapp.net` })
  for (const [d, text, ts] of msgs) repo.addMessage({ conversationId: c.id, direction: d, author: d === 'in' ? 'lead' : 'agent', text, ts })
  return c
}

describe('triagem: personalidade do lead', () => {
  it('demora média para responder (ignora sistema e respostas sem pergunta nossa)', () => {
    const t = 1_000_000
    const sec = avgReplySeconds([
      { direction: 'out', author: 'agent', ts: t },
      { direction: 'in', author: 'lead', ts: t + 60_000 }, // 60 s
      { direction: 'out', author: 'agent', ts: t + 120_000 },
      { direction: 'out', author: 'agent', ts: t + 130_000 }, // 2ª nossa seguida: conta a 1ª
      { direction: 'in', author: 'lead', ts: t + 300_000 }, // 180 s
    ])
    assert.equal(sec, 120)
    assert.equal(avgReplySeconds([{ direction: 'out', author: 'agent', ts: t }]), null)
  })

  it('barra de demora: degraus e rótulo', () => {
    assert.equal(slownessOf(null), null)
    assert.equal(slownessOf(30), 0)
    assert.equal(slownessOf(300), 2)
    assert.equal(slownessOf(7200), 6)
    assert.equal(slownessOf(999_999), 10)
    assert.equal(humanSeconds(130), '2 min')
    assert.equal(humanSeconds(7800), '2 h 10 min')
  })

  it('regras: hostilidade sobe com xingamento/recusa e entendimento cai com confusão', () => {
    const calm = heuristicTraits(['Sim, sou eu', 'Tenho um processo do INSS, quanto custa a revisão?'])
    const rude = heuristicTraits(['NÃO QUERO MAIS ISSO, PARE DE ME ENCHER', 'Isso é golpe, vou denunciar'])
    const lost = heuristicTraits(['Como assim? Que empresa é essa?', 'não entendi do que se trata'])
    assert.ok(calm.hostility <= 1 && calm.understanding >= 6, JSON.stringify(calm))
    assert.ok(rude.hostility >= 7, JSON.stringify(rude))
    assert.ok(lost.understanding <= 3, JSON.stringify(lost))
  })

  it('triagem: grava barras e classifica (sem IA, por regras)', async () => {
    const t = Date.now() - 600_000
    const c = conv('5511900000001', [['out', 'Olá, é o Pedro?', t], ['in', 'Sim', t + 30_000], ['out', 'Posso ajudar com processos?', t + 40_000], ['in', 'Isso é golpe, vou denunciar. PARE.', t + 100_000]])
    touchReplyTime(c.id)
    assert.equal(repo.getConversation(c.id)!.traits?.avgReplySeconds, 45) // (30 + 60) / 2
    await assessConversation(c.id)
    const tr = repo.getConversation(c.id)!.traits!
    assert.ok(tr.hostility >= 7)
    assert.equal(tr.triage, 'declined')
  })

  it('triagem: reunião marcada vence qualquer opinião', async () => {
    const t = Date.now() - 600_000
    const c = conv('5511900000002', [['out', 'Olá, é a Ana?', t], ['in', 'Sim, quero marcar', t + 20_000]])
    repo.addMeeting({ conversationId: c.id, leadId: c.leadId, title: 'Reunião', startTs: Date.now() + 86_400_000, endTs: Date.now() + 86_400_000 + 1_800_000, assigneeId: null, notes: '' })
    await assessConversation(c.id)
    assert.equal(repo.getConversation(c.id)!.traits!.triage, 'scheduled')
  })
})

describe('informações do card para a IA', () => {
  it('{{campo}} vira o valor (sem diferenciar acento/caixa); ausente vira "não informado"', () => {
    const card = { 'Valor do negócio': 'R$ 1.500', Empresa: 'ACME' }
    assert.equal(fillCard('Fale do {{valor do negocio}} da {{ EMPRESA }} e de {{Cidade}}.', card), 'Fale do R$ 1.500 da ACME e de (não informado).')
    const lead = repo.createLead({ phone: '5511900000003', name: 'X', data: { card, outro: 1 } }).lead
    assert.deepEqual(cardOf(lead), card)
  })

  it('webhook lê do Bitrix só os campos escolhidos (lista → rótulo, contato do negócio)', async () => {
    repo.setSetting('bitrix', { ...repo.DEFAULT_BITRIX, webhookUrl: 'https://x.bitrix24.com.br/rest/1/abc123/' })
    const db: Record<string, any> = {
      'crm.deal.get': { ID: '9', TITLE: 'Negócio X', STAGE_ID: 'C2:NEW', CONTACT_ID: '77', OPPORTUNITY: '1500.00', UF_CRM_TIPO: '5', UF_CRM_VAZIO: '' },
      'crm.contact.get': { ID: '77', NAME: 'João', PHONE: [{ VALUE: '11988887777', VALUE_TYPE: 'WORK' }], EMAIL: [{ VALUE: 'joao@x.com' }] },
      'crm.deal.fields': { OPPORTUNITY: { title: 'Valor', type: 'double' }, UF_CRM_TIPO: { title: 'UF_1', formLabel: 'Tipo de ação', type: 'enumeration', items: [{ ID: '5', VALUE: 'Revisão INSS' }] }, UF_CRM_VAZIO: { title: 'Vazio', type: 'string' } },
      'crm.contact.fields': { EMAIL: { title: 'E-mail', type: 'crm_multifield' } },
    }
    globalThis.fetch = (async (url: string) => new Response(JSON.stringify({ result: db[String(url).split('/').pop()!.replace('.json', '')] }), { status: 200 })) as typeof fetch
    const hook = {
      id: 'h', name: 'T', token: 't', enabled: true, prospectStageId: 'deal:C2:NEW', destination: null,
      cardFields: [{ code: 'OPPORTUNITY', label: 'Valor', source: 'card' as const }, { code: 'UF_CRM_TIPO', label: 'Tipo de ação', source: 'card' as const }, { code: 'UF_CRM_VAZIO', label: 'Vazio', source: 'card' as const }, { code: 'contact:EMAIL', label: 'Contato · E-mail', source: 'contact' as const }],
    }
    const r = await leadFromBitrixEvent({ event: 'ONCRMDEALADD', data: { FIELDS: { ID: '9' } } }, hook)
    assert.deepEqual(r.lead?.fields, { Valor: '1500.00', 'Tipo de ação': 'Revisão INSS', 'Contato · E-mail': 'joao@x.com' })
  })
})
