import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-hist-'))

const repo = await import('./repo')
const { buildReport } = await import('./reports')

const inst = repo.createInstance('Número teste')
const msg = (waId: string, fromMe: boolean, text: string, ts: number) => ({ waId, fromMe, kind: 'text' as const, text, ts })

describe('importação do histórico do WhatsApp', () => {
  // lead que já veio do Bitrix (telefone SEM o 9º dígito no WhatsApp antigo; cadastro COM o 9)
  const bx = repo.createLead({ phone: '5521987654321', name: 'Maria Souza', source: 'bitrix', data: { opportunity: '1.500,00' } }).lead
  repo.patchLead(bx.id, { bitrixId: '98765' })

  it('cria conversa importada em modo humano e liga ao lead do Bitrix pelo telefone', () => {
    const r = repo.importChats(inst.id, [
      { jids: ['552187654321@s.whatsapp.net'], lid: null, name: 'Maria', messages: [msg('a1', false, 'Oi, tenho interesse no processo', 1_000), msg('a2', true, 'Claro, vamos conversar', 2_000)] },
      { jids: ['5511999990000@s.whatsapp.net'], lid: null, name: 'João Novo', messages: [msg('b1', false, 'Bom dia, preciso de ajuda com INSS', 3_000)] },
      { jids: ['999@lid'], lid: '999@lid', name: null, messages: [msg('c1', false, 'sem telefone', 4_000)] },
    ])
    assert.deepEqual(r, { conversations: 2, messages: 3, skipped: 1 })

    const running = repo.listConversations({ state: 'running' })
    assert.equal(running.length, 2)
    const maria = running.find((c) => c.leadId === bx.id)!
    assert.equal(maria.imported, true)
    assert.equal(maria.mode, 'human')
    assert.equal(maria.needsHuman, false)
    assert.equal(maria.bitrixId, '98765')
    assert.equal(maria.lastMessagePreview, 'Claro, vamos conversar')
    assert.equal(maria.lastMessageAt, 2_000)
    assert.equal(repo.listMessages(maria.id).length, 2)
  })

  it('não duplica ao receber o mesmo lote de novo e agrega mensagens novas', () => {
    const r = repo.importChats(inst.id, [{ jids: ['552187654321@s.whatsapp.net'], lid: null, name: 'Maria', messages: [msg('a1', false, 'Oi, tenho interesse no processo', 1_000), msg('a3', false, 'Pode ser amanhã?', 5_000)] }])
    assert.deepEqual(r, { conversations: 0, messages: 1, skipped: 0 })
    assert.equal(repo.listConversations({ state: 'running' }).length, 2)
  })

  it('lead criado pela importação não entra na fila de prospecção', () => {
    assert.deepEqual(repo.pendingLeads(), [])
    assert.equal(repo.queuedLeadCount(), 0)
  })

  it('importadas não contam como conversas ativas do número, nem como órfãs, nem nos relatórios', () => {
    assert.equal(repo.getInstance(inst.id)!.activeConversations, 0)
    const r = buildReport(0, Date.now() + 1000)
    assert.equal(r.totals.contacted, 0)
    assert.equal(r.totals.messagesIn, 0)
    assert.equal(r.totals.leads, 1) // só o lead do Bitrix
  })

  it('busca por palavra-chave, valor, ID do card Bitrix, nome e telefone', () => {
    const ids = (q: string) => repo.searchConversations(q).map((c) => c.leadName)
    assert.deepEqual(ids('INSS'), ['João Novo']) // mensagem
    assert.deepEqual(ids('98765'), ['Maria Souza']) // ID do card
    assert.deepEqual(ids('#98765'), ['Maria Souza'])
    assert.deepEqual(ids('1.500,00'), ['Maria Souza']) // valor nos dados do lead
    assert.deepEqual(ids('joão'), ['João Novo']) // nome
    assert.deepEqual(ids('99990000'), ['João Novo']) // telefone
    assert.deepEqual(ids('amanhã interesse'), ['Maria Souza']) // várias palavras (em mensagens diferentes)
    assert.deepEqual(ids('inexistente'), [])
    assert.deepEqual(ids('100%'), []) // curinga do LIKE é escapado
  })

  it('a prospecção ativa vem antes das importadas, e o total conta tudo', () => {
    const lead = repo.createLead({ phone: '5531988887777', name: 'Ativa', source: 'manual' }).lead
    repo.createConversation({ leadId: lead.id, instanceId: inst.id, jid: '5531988887777@s.whatsapp.net' })
    const running = repo.listConversations({ state: 'running' })
    assert.equal(running[0].leadName, 'Ativa')
    assert.equal(running[0].imported, false)
    assert.equal(repo.countRunning(), 3)
  })

  it('"ignorar números não vindos do Bitrix" esconde só as importadas sem card', () => {
    const names = (rows: { leadName: string | null }[]) => rows.map((c) => c.leadName).sort()
    // Ativa = prospecção; Maria = importada, mas com card no Bitrix; João Novo = importada, sem card
    assert.deepEqual(names(repo.listConversations({ state: 'running', onlyBitrix: true })), ['Ativa', 'Maria Souza'])
    assert.deepEqual(names(repo.listConversations({ state: 'running' })), ['Ativa', 'João Novo', 'Maria Souza'])
    assert.equal(repo.countRunning(true), 2)
    assert.deepEqual(names(repo.searchConversations('INSS', 200, true)), []) // a busca respeita o filtro
    assert.deepEqual(names(repo.searchConversations('INSS', 200, false)), ['João Novo'])
    assert.deepEqual(names(repo.searchConversations('98765', 200, true)), ['Maria Souza'])
  })
})
