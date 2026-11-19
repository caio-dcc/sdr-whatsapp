import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { after, before, describe, it, mock } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-e2e-'))
for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k]

/* WhatsApp falso */
const sent: { instanceId: string; jid: string; text: string }[] = []
const open = new Set<string>()
mock.module('./whatsapp/manager.ts', {
  namedExports: {
    isOpen: (id: string) => open.has(id),
    typing: async () => undefined,
    markRead: async () => undefined,
    resolveJid: async (_id: string, phone: string) => ({ jid: `${phone}@s.whatsapp.net`, lid: null }),
    sendText: async (instanceId: string, jid: string, text: string) => {
      if (!open.has(instanceId)) throw new Error('Este número não está conectado ao WhatsApp.')
      sent.push({ instanceId, jid, text })
      return `wa-${sent.length}`
    },
    viewAll: () => [],
    view: (x: unknown) => x,
    registerHandlers: () => undefined,
  },
})

const express = (await import('express')).default
const repo = await import('./repo')
const { webhookRouter } = await import('./api')
const { onIncoming } = await import('./flows/inbound')

/* Bitrix falso: só intercepta o domínio do Bitrix; o resto (nosso servidor local) passa direto */
const realFetch = globalThis.fetch
const bitrixCalls: string[] = []
const bitrixDb: Record<string, Record<string, any>> = {
  'crm.lead.get:5': { ID: '5', TITLE: 'Lead LP Marlene', NAME: 'Maria', LAST_NAME: 'Souza', STATUS_ID: 'NEW', PHONE: [{ VALUE: '(31) 3333-4444', VALUE_TYPE: 'WORK' }, { VALUE: '+55 31 99999-1234', VALUE_TYPE: 'MOBILE' }] },
  'crm.lead.get:6': { ID: '6', TITLE: 'Lead fora da etapa', NAME: 'Pedro', STATUS_ID: 'JUNK', PHONE: [{ VALUE: '31988880000', VALUE_TYPE: 'MOBILE' }] },
  // negócio de landing page: SEM contato vinculado; o telefone está num campo do card ("número correto")
  'crm.deal.get:30': { ID: '30', TITLE: 'LP da Marlene - Kaio', STAGE_ID: 'C2:NEW', UF_CRM_NUM: '(21) 97402-6883', UF_CRM_TOTAL: '40000' },
  'crm.deal.fields:null': { UF_CRM_NUM: { title: 'UF_CRM_NUM', formLabel: '[S] NUMERO CORRETO DO CLIENTE', type: 'string' }, UF_CRM_TOTAL: { title: 'UF_CRM_TOTAL', formLabel: 'Total', type: 'string' } },
  'crm.lead.get:7': { ID: '7', TITLE: 'Lead sem telefone', NAME: 'Ana', STATUS_ID: 'NEW', PHONE: [] },
}
globalThis.fetch = (async (url: any, init?: any) => {
  const u = String(url)
  if (!u.includes('bitrix24.com.br')) return realFetch(url, init)
  const method = u.split('/').pop()!.replace('.json', '')
  const id = JSON.parse(String(init?.body ?? '{}')).id ?? new URL(u).searchParams.get('id')
  bitrixCalls.push(`${method}:${id}`)
  const rec = bitrixDb[`${method}:${id}`]
  if (!rec) return new Response(JSON.stringify({ error: 'NOT_FOUND', error_description: 'Not found' }), { status: 400 })
  return new Response(JSON.stringify({ result: rec }), { status: 200 })
}) as typeof fetch

const waitFor = async (cond: () => boolean, ms = 4000) => {
  const t = Date.now()
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error('timeout aguardando condição')
    await new Promise((r) => setTimeout(r, 25))
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let server: Server
let base = ''
let hookToken = ''
let instanceId = ''

const post = (p: string, body: unknown, type: 'json' | 'form' = 'json') =>
  realFetch(base + p, {
    method: 'POST',
    headers: { 'content-type': type === 'json' ? 'application/json' : 'application/x-www-form-urlencoded' },
    body: type === 'json' ? JSON.stringify(body) : String(body),
  })
/** corpo exatamente como o Bitrix manda no webhook de saída */
const bitrixForm = (event: string, id: string) =>
  new URLSearchParams({
    event,
    event_handler_id: '12',
    'data[FIELDS][ID]': id,
    ts: String(Math.floor(Date.now() / 1000)),
    'auth[domain]': 'x.bitrix24.com.br',
    'auth[member_id]': 'abc',
    'auth[application_token]': 'tok',
  }).toString()

before(async () => {
  const app = express()
  app.use('/webhook', webhookRouter)
  server = createServer(app)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  // passo a passo da configuração: Bitrix → número conectado → webhook com funil/etapa e número
  repo.setSetting('bitrix', { ...repo.DEFAULT_BITRIX, webhookUrl: 'https://x.bitrix24.com.br/rest/1/abc123/' })
  // o padrão (45–120 s entre leads) é proteção anti-bloqueio; no teste não esperamos
  repo.setSetting('operation', { ...repo.DEFAULT_OPERATION, firstContactGapMin: 0, firstContactGapMax: 0 })
  const agent = repo.createAgent({ label: 'Agente e2e' })
  const inst = repo.createInstance('Número 1', agent.id)
  repo.setInstanceStatus(inst.id, 'open', { phone: '5531977770001' })
  open.add(inst.id)
  instanceId = inst.id
  const [h] = repo.listHooks()
  hookToken = h.token
  repo.saveHooks([{ ...h, prospectStageId: 'lead:NEW', instanceIds: [inst.id] }])
})
after(async () => {
  globalThis.fetch = realFetch
  server.closeAllConnections()
  await new Promise((r) => server.close(r))
})

describe('E2E: webhook → fila → WhatsApp → resposta', () => {
  it('rejeita token inválido (401) e webhook desativado (403)', async () => {
    assert.equal((await post('/webhook/leads/token-errado', { phone: '31999990000' })).status, 401)
    const [h] = repo.listHooks()
    repo.saveHooks([{ ...h, enabled: false }])
    assert.equal((await post(`/webhook/leads/${hookToken}`, { phone: '31999990000' })).status, 403)
    repo.saveHooks([{ ...h, enabled: true }])
    assert.equal(sent.length, 0)
  })

  it('agente pedido que não existe devolve 400 com a lista de agentes', async () => {
    const r = await post(`/webhook/leads/${hookToken}?agent=NaoExiste`, { phone: '31999990000' })
    assert.equal(r.status, 400)
    assert.ok(Array.isArray((await r.json()).agents))
  })

  it('lead direto (JSON): cria, enfileira e envia a 1ª mensagem; repetir não duplica', async () => {
    const r = await post(`/webhook/leads/${hookToken}`, { phone: '(31) 98888-7777', name: 'Carlos Lima' })
    assert.equal(r.status, 200)
    const body = await r.json()
    assert.equal(body.created, 1)
    await waitFor(() => sent.some((s) => s.jid.startsWith('5531988887777')))
    const first = sent.find((s) => s.jid.startsWith('5531988887777'))!
    assert.equal(first.instanceId, instanceId)
    assert.match(first.text, /Carlos\?.*\*Sim\* ou \*Não\*/)
    const again = await (await post(`/webhook/leads/${hookToken}`, { phone: '31988887777', name: 'Carlos Lima' })).json()
    assert.equal(again.created, 0)
    assert.equal(again.duplicated, 1)
  })

  it('formatos variados do corpo (lista, texto) são aceitos', async () => {
    const r = await (await post(`/webhook/leads/${hookToken}`, { leads: [{ telefone: '31977776666', nome: 'Rita' }, { whatsapp: '31966665555' }] })).json()
    assert.equal(r.created, 2)
  })

  it('Bitrix (form-urlencoded real): responde 200 na hora e prospecta o lead da etapa certa', async () => {
    const n = sent.length
    const r = await post(`/webhook/leads/${hookToken}`, bitrixForm('ONCRMLEADADD', '5'), 'form')
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { ok: true })
    await waitFor(() => sent.length > n && sent.some((s) => s.jid.startsWith('5531999991234')))
    const msg = sent.find((s) => s.jid.startsWith('5531999991234'))!
    assert.match(msg.text, /Maria\?/)
    assert.ok(bitrixCalls.includes('crm.lead.get:5'))
    const lead = repo.listConversations({ state: 'running' }).find((c) => c.leadPhone === '5531999991234')
    assert.ok(lead, 'conversa criada')
    assert.equal(lead!.stage, 'confirming')
  })

  it('Bitrix: o mesmo evento repetido (UPDATE) não manda mensagem de novo', async () => {
    const n = sent.length
    const r = await post(`/webhook/leads/${hookToken}`, bitrixForm('ONCRMLEADUPDATE', '5'), 'form')
    assert.equal(r.status, 200)
    await sleep(400)
    assert.equal(sent.length, n)
  })

  it('Bitrix: lead fora da etapa, sem telefone, inexistente ou evento sem ID não disparam nada', async () => {
    const n = sent.length
    for (const id of ['6', '7', '999']) await post(`/webhook/leads/${hookToken}`, bitrixForm('ONCRMLEADADD', id), 'form')
    await post(`/webhook/leads/${hookToken}`, new URLSearchParams({ event: 'ONCRMLEADADD' }).toString(), 'form')
    await sleep(500)
    assert.equal(sent.length, n)
  })

  it('cliente responde "Sim": confirma identidade e (sem IA) pede humano; "Não" encerra', async () => {
    const up = instanceId
    await onIncoming({ instanceId: up, waId: 'e2e-1', jids: ['5531999991234@s.whatsapp.net'], lid: null, pushName: 'Maria', kind: 'text', text: 'sim', ts: Date.now(), key: {} })
    const c = repo.listConversations({ state: 'running' }).find((x) => x.leadPhone === '5531999991234')!
    assert.equal(c.stage, 'engaged')
    assert.equal(c.unanswered, 0)

    const n = sent.length
    await onIncoming({ instanceId: up, waId: 'e2e-2', jids: ['5531988887777@s.whatsapp.net'], lid: null, pushName: null, kind: 'text', text: 'Não', ts: Date.now(), key: {} })
    const closed = [...repo.listConversations({ state: 'finished' }), ...repo.listConversations({ state: 'running' })].find((x) => x.leadPhone === '5531988887777')!
    assert.equal(closed.mode, 'closed')
    assert.equal(closed.outcomeKind, 'wrong_contact')
    assert.equal(sent.length, n)
  })

  it('sem número conectado, o lead fica na fila (nada é enviado nem perdido)', async () => {
    open.clear()
    const n = sent.length
    const r = await (await post(`/webhook/leads/${hookToken}`, { phone: '31955554444', name: 'Fila' })).json()
    assert.equal(r.created, 1)
    await sleep(500)
    assert.equal(sent.length, n)
    // número volta: a fila é retomada
    open.add(instanceId)
    const { pickupPending } = await import('./flows/outbound')
    pickupPending()
    await waitFor(() => sent.some((s) => s.jid.startsWith('5531955554444')))
  })
})

describe('E2E: prospecção automática quando o card cai na etapa', () => {
  it('negócio sem contato: acha o telefone no campo "número correto", usa o contato do histórico do WhatsApp e aplica a finalidade do webhook', async () => {
    // o mesmo telefone já existia como contato importado do histórico (conversa "humana" importada)
    repo.importChats(instanceId, [{ jids: ['5521974026883@s.whatsapp.net'], lid: null, name: 'Kaio', messages: [{ waId: 'imp1', fromMe: false, kind: 'text', text: 'oi, tudo bem?', ts: 1000 }] }])
    const imported = repo.leadByPhone('5521974026883')!
    assert.equal(imported.source, 'whatsapp_import')
    const hooks = repo.listHooks()
    repo.saveHooks([...hooks, { id: 'h-auto', name: 'Cobrança LP', token: 'tk-auto', enabled: true, prospectStageId: 'deal:C2:NEW', destination: null, instanceIds: [instanceId], cardFields: [{ code: 'UF_CRM_TOTAL', label: 'Total', source: 'card' }], playbook: { kind: 'cobranca', tone: 'formal', instruction: '' } }])
    const n = sent.length
    const r = await post('/webhook/leads/tk-auto', bitrixForm('ONCRMDEALUPDATE', '30'), 'form')
    assert.equal(r.status, 200)
    await waitFor(() => sent.length > n && sent.some((x) => x.jid.startsWith('5521974026883')))
    const lead = repo.leadByPhone('5521974026883')!
    const data = lead.data as { manual?: { kind: string; tone: string }; card?: Record<string, string> }
    assert.equal(data.manual?.kind, 'cobranca')
    assert.equal(data.manual?.tone, 'formal')
    assert.equal(data.card?.Total, '40000')
    assert.equal(lead.bitrixId, 'deal:30')
    assert.ok(repo.activeConversationForLead(lead.id), 'a conversa da prospecção foi criada (a importada não bloqueia)')
  })

  it('o mesmo card atualizado de novo não é prospectado outra vez', async () => {
    const n = sent.length
    await post('/webhook/leads/tk-auto', bitrixForm('ONCRMDEALUPDATE', '30'), 'form')
    await sleep(500)
    assert.equal(sent.length, n)
    assert.match(repo.hookStats()['h-auto'].result, /já foi prospectado/)
  })

  it('checagem de prontidão aponta o que falta (HTTPS público, chave de IA…)', async () => {
    const { readiness } = await import('./readiness')
    const checks = await readiness()
    assert.equal(checks.find((c) => c.id === 'public')?.level, 'error') // sem PUBLIC_URL https
    assert.equal(checks.find((c) => c.id === 'numbers')?.level, 'ok')
    assert.equal(checks.find((c) => c.id === 'hooks')?.level, 'ok')
    assert.equal(checks.find((c) => c.id === 'llm')?.level, 'error')
  })
})
