import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-agents-'))

const open = new Set<string>()
mock.module('./whatsapp/manager.ts', {
  namedExports: {
    isOpen: (id: string) => open.has(id),
    typing: async () => undefined,
    markRead: async () => undefined,
    resolveJid: async (_id: string, phone: string) => ({ jid: `${phone}@s.whatsapp.net`, lid: null }),
    sendText: async () => 'wa-1',
    viewAll: () => [],
    view: (x: unknown) => x,
    registerHandlers: () => undefined,
  },
})

const repo = await import('./repo')
const { pickInstance } = await import('./flows/outbound')
const { compilePrompt } = await import('./agent/prompt')

const ana = repo.createAgent({ label: 'Ana — Previdenciário', name: 'Ana', company: 'BMD' })
const bia = repo.createAgent({ label: 'Bia — Trabalhista', name: 'Bia', company: 'BMD' })
const n1 = repo.createInstance('Número 1', ana.id)
const n2 = repo.createInstance('Número 2', ana.id)
const n3 = repo.createInstance('Número 3', bia.id)
for (const n of [n1, n2, n3]) {
  repo.setInstanceStatus(n.id, 'open')
  open.add(n.id)
}

describe('agentes e números', () => {
  it('instância criada sem agente fica pausada até alguém vincular um agente', () => {
    const inst = repo.createInstance('Número sem dono')
    assert.equal(inst.agentId, null)
    assert.equal(inst.agent.enabled, false)
    repo.patchInstance(inst.id, { agentId: ana.id })
    assert.equal(repo.getInstance(inst.id)!.agentId, ana.id)
    assert.equal(repo.getInstance(inst.id)!.agent.enabled, true)
    repo.deleteInstance(inst.id) // não deixa vazar para os testes seguintes, que contam os números do ana
  })

  it('um agente atende vários números e isso é refletido nas duas pontas', () => {
    assert.deepEqual(repo.getAgent(ana.id)!.instanceIds.sort(), [n1.id, n2.id].sort())
    assert.deepEqual(repo.getAgent(bia.id)!.instanceIds, [n3.id])
    assert.equal(repo.getInstance(n2.id)!.agentId, ana.id)
    assert.equal(repo.getInstance(n2.id)!.agent.name, 'Ana')
  })

  it('o agente do lead (vindo do webhook) escolhe só entre os números dele', () => {
    for (let i = 0; i < 6; i++) assert.ok([n1.id, n2.id].includes(pickInstance([], ana.id)!.id))
    assert.equal(pickInstance([], bia.id)!.id, n3.id)
    assert.equal(pickInstance([n3.id], bia.id), null) // não cai para o número de outro agente
    assert.ok(pickInstance([], null)) // sem agente definido: qualquer número
  })

  it('número com o agente desligado não é usado', () => {
    repo.patchInstance(n3.id, { agent: { enabled: false } })
    assert.equal(pickInstance([], bia.id), null)
    repo.patchInstance(n3.id, { agent: { enabled: true } })
  })

  it('instância pode ficar sem agente (pausada) e ser vinculada depois; órfãos de agente excluído voltam a ficar sem agente', async () => {
    // pedido sem agente (undefined) mantém o agente atual; agente inexistente também
    repo.patchInstance(n2.id, { agentId: undefined, label: 'Número 2' })
    assert.equal(repo.getInstance(n2.id)!.agentId, ana.id)
    repo.patchInstance(n2.id, { agentId: 'nao-existe' })
    assert.equal(repo.getInstance(n2.id)!.agentId, ana.id)
    // agentId: null desvincula de propósito (número fica pausado, sem IA/disparo)
    repo.patchInstance(n2.id, { agentId: null })
    assert.equal(repo.getInstance(n2.id)!.agentId, null)
    assert.equal(repo.getInstance(n2.id)!.agent.enabled, false)
    // trocar para outro agente vale
    repo.patchInstance(n2.id, { agentId: bia.id })
    assert.equal(repo.getInstance(n2.id)!.agentId, bia.id)
    repo.patchInstance(n2.id, { agentId: ana.id })
    // banco com agent_id apontando para agente que foi excluído: fica sem agente (não reatribui a outro)
    const { run } = await import('./db')
    run('UPDATE instances SET agent_id = ? WHERE id = ?', 'nao-existe-mais', n2.id)
    assert.equal(repo.ensureInstanceAgents(), 1)
    assert.equal(repo.getInstance(n2.id)!.agentId, null)
    assert.equal(repo.ensureInstanceAgents(), 0)
    repo.patchInstance(n2.id, { agentId: ana.id })
  })

  it('lead guarda o agente do webhook e ignora agente que não existe mais', () => {
    const lead = repo.createLead({ phone: '5511988887777', name: 'Teste', source: 'webhook' }).lead
    assert.equal(repo.leadAgentId(lead.id), null)
    repo.setLeadAgent(lead.id, bia.id)
    assert.equal(repo.leadAgentId(lead.id), bia.id)
  })

  it('acha o agente pelo ID, nome de gestão ou nome do SDR (sem acento/caixa)', () => {
    assert.equal(repo.resolveAgent(ana.id)!.id, ana.id)
    assert.equal(repo.resolveAgent('ana — previdenciario')!.id, ana.id)
    assert.equal(repo.resolveAgent('BIA')!.id, bia.id)
    assert.equal(repo.resolveAgent('ninguem'), undefined)
  })

  it('documentos e instruções são do agente: todos os números dele usam o mesmo material', () => {
    repo.addDoc(ana.id, 1, 'Roteiro', 'ROTEIRO-DA-ANA', 'teste')
    repo.patchAgent(ana.id, { extra: 'REGRA-EXTRA-ANA' })
    const lead = repo.createLead({ phone: '5511977776666', name: 'Cli', source: 'manual' }).lead
    const conv = repo.createConversation({ leadId: lead.id, instanceId: n1.id, jid: '5511977776666@s.whatsapp.net' })
    for (const id of [n1.id, n2.id]) {
      const p = compilePrompt(repo.getInstance(id)!, { lead, conversation: conv })
      assert.match(p, /ROTEIRO-DA-ANA/)
      assert.match(p, /REGRA-EXTRA-ANA/)
    }
    assert.doesNotMatch(compilePrompt(repo.getInstance(n3.id)!, { lead, conversation: conv }), /ROTEIRO-DA-ANA/)
    assert.deepEqual(repo.getInstance(n1.id)!.docCounts, [1, 0, 0])
  })

  it('webhook escolhe NÚMEROS (o agente é o do número): só eles atendem e a carga se divide', () => {
    repo.saveHooks(repo.listHooks().map((h) => ({ ...h, instanceIds: [n1.id, n3.id] })))
    const hook = repo.listHooks()[0]
    const lead = repo.createLead({ phone: '55119000000010', source: 'webhook' }).lead
    repo.setLeadHook(lead.id, hook.id)
    assert.deepEqual(repo.hookInstanceIds(lead.id).sort(), [n1.id, n3.id].sort())
    const allowed = repo.hookInstanceIds(lead.id)
    for (let i = 0; i < 6; i++) assert.ok([n1.id, n3.id].includes(pickInstance([], null, allowed)!.id)) // n2 (mesmo agente do n1) não entra
    assert.equal(pickInstance([n1.id, n3.id], null, allowed), null)
    // quem tem menos envios no dia leva o próximo lead
    repo.bumpSent(n1.id)
    repo.bumpSent(n1.id)
    assert.equal(pickInstance([], null, allowed)!.id, n3.id)
    // pedido explícito de agente restringe dentro dos números do webhook
    assert.equal(pickInstance([], ana.id, allowed)!.id, n1.id)
    // número removido (excluído) sai do webhook
    assert.deepEqual(repo.hooksOfAgent(ana.id)[0].instanceIds, [n1.id])
  })

  it('webhooks antigos (agentes em rodízio ou agente único) viram os números desses agentes', () => {
    const [h] = repo.listHooks()
    const legacy = { ...h, instanceIds: undefined, agents: [{ agentId: ana.id, weight: 2, enabled: true }, { agentId: bia.id, weight: 1, enabled: false }] }
    repo.saveHooks([legacy as never])
    // saveHooks normaliza; força o formato antigo direto no setting
    repo.setSetting('hooks', [{ ...legacy, token: h.token }])
    assert.deepEqual(repo.listHooks()[0].instanceIds!.sort(), [n1.id, n2.id].sort())
    assert.equal((repo.listHooks()[0] as { agents?: unknown }).agents, undefined)
  })

  it('excluir agente solta os leads que apontavam para ele', () => {
    const lead = repo.createLead({ phone: '5511966665555', source: 'webhook' }).lead
    repo.setLeadAgent(lead.id, bia.id)
    repo.patchInstance(n3.id, { agentId: ana.id }) // um agente só é excluído sem números
    repo.deleteAgent(bia.id)
    assert.equal(repo.getAgent(bia.id), undefined)
    assert.equal(repo.leadAgentId(lead.id), null)
  })
})
