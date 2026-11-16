import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-agent-hooks-'))

const repo = await import('./repo')

const ana = repo.createAgent({ label: 'Ana', name: 'Ana', company: 'BMD' })
const bia = repo.createAgent({ label: 'Bia', name: 'Bia', company: 'BMD' })
const a1 = repo.createInstance('Ana 1', ana.id)
const a2 = repo.createInstance('Ana 2', ana.id)
const b1 = repo.createInstance('Bia 1', bia.id)

const [main] = repo.listHooks()
const vip = { id: 'h-vip', name: 'VIP', token: 'tk-vip', enabled: true, prospectStageId: 'deal:C2:NEW', destination: null, instanceIds: [b1.id] }
repo.saveHooks([{ ...main, prospectStageId: 'deal:C1:NEW' }, vip])

describe('prospecção automática configurada no agente', () => {
  it('mostra, por webhook, só os números do próprio agente', () => {
    const v = repo.hooksOfAgent(ana.id).find((h) => h.hookId === 'h-vip')!
    assert.deepEqual(v.instanceIds, [])
    assert.equal(v.totalInstances, 1)
    assert.equal(v.prospectStageId, 'deal:C2:NEW')
  })

  it('o agente escolhe os números dele em cada webhook sem mexer nos de outros agentes', () => {
    repo.setAgentHooks(ana.id, [
      { hookId: main.id, instanceIds: [a1.id] },
      { hookId: 'h-vip', instanceIds: [a1.id, a2.id] },
    ])
    const hooks = repo.listHooks()
    assert.deepEqual(hooks.find((h) => h.id === main.id)!.instanceIds, [a1.id])
    assert.deepEqual([...(hooks.find((h) => h.id === 'h-vip')!.instanceIds ?? [])].sort(), [a1.id, a2.id, b1.id].sort()) // o número da Bia continua
  })

  it('tirar o número do agente remove só os dele; número de outro agente é ignorado', () => {
    repo.setAgentHooks(ana.id, [
      { hookId: main.id, instanceIds: [] },
      { hookId: 'h-vip', instanceIds: [a2.id, b1.id] }, // b1 não é da Ana: ignorado (já estava lá pela Bia)
    ])
    const hooks = repo.listHooks()
    assert.deepEqual(hooks.find((h) => h.id === main.id)!.instanceIds, [])
    assert.deepEqual([...(hooks.find((h) => h.id === 'h-vip')!.instanceIds ?? [])].sort(), [a2.id, b1.id].sort())
  })

  it('webhook que não foi enviado na lista fica como estava', () => {
    repo.setAgentHooks(ana.id, [{ hookId: main.id, instanceIds: [a1.id] }])
    assert.deepEqual([...(repo.listHooks().find((h) => h.id === 'h-vip')!.instanceIds ?? [])].sort(), [a2.id, b1.id].sort())
  })
})
