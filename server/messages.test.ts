import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-msg-'))

const repo = await import('./repo')
const { confirmText, reAskText, nudgeText } = await import('./flows/converse')
const { DEFAULT_MESSAGES, fillMessage } = await import('../shared/types')

describe('mensagens do agente configuráveis pela interface', () => {
  const a = repo.createAgent({ label: 'Msg', name: 'Vladmir', company: 'DAP Advocacia' })
  const inst = repo.createInstance('Num msg')
  repo.patchInstance?.(inst.id, { agentId: a.id } as never)

  it('padrão vem do agente e é preenchido', () => {
    assert.deepEqual(a.messages, DEFAULT_MESSAGES)
    const i = { agent: { name: 'Vladmir', company: 'DAP Advocacia', messages: a.messages } } as never
    assert.equal(confirmText(i, 'Cabriel Souza'), 'Olá! Aqui é Vladmir, da DAP Advocacia. Estou falando com Cabriel? Por favor, responda apenas *Sim* ou *Não*.')
  })

  it('texto editado vale; vazio ou igual ao padrão volta ao padrão', () => {
    const r = repo.patchAgent(a.id, { messages: { confirm: 'Oi {{nome}}, sou {{agente}}. Pode falar?', nudge: '' } })!
    assert.equal(r.messages.confirm, 'Oi {{nome}}, sou {{agente}}. Pode falar?')
    assert.equal(r.messages.nudge, DEFAULT_MESSAGES.nudge)
    const i = { agent: { name: 'Vladmir', company: '', messages: r.messages } } as never
    assert.equal(confirmText(i, null), 'Oi o(a) titular deste número, sou Vladmir. Pode falar?')
    assert.match(reAskText(i, 'Ana'), /Ana\?/)
    assert.match(nudgeText(i, 'Ana'), /está aí/)
  })

  it('sem empresa some o ", da {{empresa}}"', () => {
    assert.equal(fillMessage(DEFAULT_MESSAGES.confirm, { agente: 'Ana', empresa: '', nome: 'Pedro' }), 'Olá! Aqui é Ana. Estou falando com Pedro? Por favor, responda apenas *Sim* ou *Não*.')
  })
})
