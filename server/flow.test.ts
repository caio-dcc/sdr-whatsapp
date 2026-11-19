import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-flow-'))
for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k]

/* WhatsApp falso: registra o que seria enviado; números "abertos" são controlados pelo teste */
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

const repo = await import('./repo')
const { enqueueLead, pickInstance } = await import('./flows/outbound')
const { onIncoming } = await import('./flows/inbound')
const { tick } = await import('./flows/scheduler')
const { run } = await import('./db')

const waitFor = async (cond: () => boolean, ms = 4000) => {
  const t = Date.now()
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error('timeout aguardando condição')
    await new Promise((r) => setTimeout(r, 25))
  }
}
const agent = repo.createAgent({ label: 'Agente do fluxo' })
const mkInstance = (label: string, isOpen: boolean) => {
  const i = repo.createInstance(label, agent.id)
  repo.setInstanceStatus(i.id, isOpen ? 'open' : 'logged_out', { phone: `55119999${Math.floor(Math.random() * 9000 + 1000)}` })
  if (isOpen) open.add(i.id)
  return i
}
const incoming = (instanceId: string, phone: string, text: string, id: string) =>
  onIncoming({ instanceId, waId: id, jids: [`${phone}@s.whatsapp.net`], lid: null, pushName: null, kind: 'text', text, ts: Date.now(), key: {} })
const lastConv = (phone: string) => repo.listConversations({ state: 'running' }).concat(repo.listConversations({ state: 'finished' })).find((c) => c.leadPhone === phone)!

describe('fluxo de prospecção (WhatsApp simulado)', () => {
  it('fallback: o lead pula o número caído e vai para o próximo conectado', async () => {
    const down = mkInstance('Caiu', false)
    const up = mkInstance('Reserva', true)
    assert.equal(pickInstance()?.id, up.id)
    assert.notEqual(pickInstance()?.id, down.id)
    const { lead } = repo.createLead({ phone: '5531911110001', name: 'Maria Souza' })
    enqueueLead(lead.id)
    await waitFor(() => sent.length === 1)
    assert.equal(sent[0].instanceId, up.id)
    assert.match(sent[0].text, /Maria\?.*\*Sim\* ou \*Não\*/)
    const c = lastConv('5531911110001')
    assert.equal(c.stage, 'confirming')
    assert.equal(c.unanswered, 1) // 1ª mensagem sem resposta
    assert.equal(c.fromPhone, repo.getInstance(up.id)!.phone)
  })

  it('sem resposta: 2ª mensagem e depois encerra como falha, sem novas mensagens', async () => {
    const c = lastConv('5531911110001')
    const before = sent.length
    run('UPDATE conversations SET next_action_at = ? WHERE id = ?', Date.now() - 1000, c.id)
    await tick()
    assert.equal(sent.length, before + 1)
    assert.match(sent[sent.length - 1].text, /está aí\?!.*processo/)
    assert.equal(repo.getConversation(c.id)!.unanswered, 2)
    run('UPDATE conversations SET next_action_at = ? WHERE id = ?', Date.now() - 1000, c.id)
    await tick()
    const done = repo.getConversation(c.id)!
    assert.equal(done.mode, 'closed')
    assert.equal(done.outcome, 'failed')
    assert.equal(done.outcomeKind, 'no_response')
    assert.equal(sent.length, before + 1) // nada mais foi enviado
    await tick()
    assert.equal(sent.length, before + 1)
  })

  it('"Não" na confirmação: encerra como contato errado e não escreve mais', async () => {
    const up = [...open][0]
    const { lead } = repo.createLead({ phone: '5531911110002', name: 'João' })
    enqueueLead(lead.id)
    await waitFor(() => repo.listConversations({ state: 'running' }).some((c) => c.leadPhone === '5531911110002'))
    const n = sent.length
    await incoming(up, '5531911110002', 'Não', 'in-1')
    const c = lastConv('5531911110002')
    assert.equal(c.mode, 'closed')
    assert.equal(c.outcomeKind, 'wrong_contact')
    assert.equal(c.outcome, 'failed')
    assert.equal(sent.length, n)
    // nova mensagem de quem foi encerrado por contato errado não reabre
    await incoming(up, '5531911110002', 'oi?', 'in-2')
    assert.equal(lastConv('5531911110002').mode, 'closed')
    assert.equal(sent.length, n)
  })

  it('recusa depois de confirmar ("não tenho interesse"): falha, silêncio total', async () => {
    const up = [...open][0]
    const { lead } = repo.createLead({ phone: '5531911110003', name: 'Carla' })
    enqueueLead(lead.id)
    await waitFor(() => repo.listConversations({ state: 'running' }).some((c) => c.leadPhone === '5531911110003'))
    const c0 = lastConv('5531911110003')
    repo.patchConversation(c0.id, { stage: 'engaged' })
    const n = sent.length
    await incoming(up, '5531911110003', 'Não tenho interesse, obrigado', 'in-3')
    const c = lastConv('5531911110003')
    assert.equal(c.mode, 'closed')
    assert.ok(['declined', 'opt_out'].includes(c.outcomeKind!))
    assert.equal(sent.length, n)
    assert.equal(repo.getLead(c.leadId)!.status === 'lost' || repo.getLead(c.leadId)!.status === 'opted_out', true)
  })

  it('"Sim" confirma a identidade e passa para o agente (sem IA configurada: pede humano em vez de falar sozinho)', async () => {
    const up = [...open][0]
    const { lead } = repo.createLead({ phone: '5531911110004', name: 'Paulo' })
    enqueueLead(lead.id)
    await waitFor(() => repo.listConversations({ state: 'running' }).some((c) => c.leadPhone === '5531911110004'))
    await incoming(up, '5531911110004', 'sim', 'in-4')
    const c = lastConv('5531911110004')
    assert.equal(c.stage, 'engaged')
    assert.equal(c.unanswered, 0)
    await waitFor(() => lastConv('5531911110004').needsHuman, 3000) // respond() dispara após a pausa; sem chave de IA marca humano
  })
  it('prospecção manual com "confirmar identidade": 1ª mensagem é o Sim/Não e a conversa fica em confirmação', async () => {
    const manual = { kind: 'cobranca', tone: 'cordial', company: '', instruction: 'x', confirm: true }
    const { lead } = repo.createLead({ phone: '5531911110009', name: 'Caio', source: 'manual', data: { manual } })
    const n = sent.length
    enqueueLead(lead.id)
    await waitFor(() => sent.length > n)
    assert.match(sent[sent.length - 1].text, /Caio\?.*\*Sim\* ou \*Não\*/)
    assert.equal(lastConv('5531911110009').stage, 'confirming')
  })
})
