import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'

// banco isolado: DATA_DIR precisa existir antes de qualquer import do servidor
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-test-'))

const { ruleReply } = await import('./flows/classify')
const util = await import('./util')
const { parseLeads } = await import('./api')
const { datajudAlias } = await import('./agent/legal')
const { guardOutput } = await import('./agent/runner')
const repo = await import('./repo')
const sched = await import('./flows/schedule')
const { buildTools } = await import('./agent/tools')
const { buildReport } = await import('./reports')
const { NUDGE_TEXT, confirmText } = await import('./flows/converse')

describe('classificação das respostas', () => {
  it('confirmação de identidade (Sim/Não)', () => {
    assert.equal(ruleReply('Sim', 'confirming'), 'yes')
    assert.equal(ruleReply('sim, sou eu', 'confirming'), 'yes')
    assert.equal(ruleReply('Não', 'confirming'), 'wrong')
    assert.equal(ruleReply('não sou eu', 'confirming'), 'wrong')
    assert.equal(ruleReply('número errado', 'confirming'), 'wrong')
    assert.equal(ruleReply('Quem está falando?', 'confirming'), null)
  })
  it('respostas negativas encerram (sem novas mensagens)', () => {
    assert.equal(ruleReply('não', 'engaged'), 'stop')
    assert.equal(ruleReply('Não tenho interesse', 'engaged'), 'stop')
    assert.equal(ruleReply('pare de me mandar mensagem', 'engaged'), 'stop')
    assert.equal(ruleReply('não quero', 'confirming'), 'stop')
  })
  it('não confunde dúvida com recusa', () => {
    assert.equal(ruleReply('não entendi, pode explicar melhor?', 'engaged'), null)
    assert.equal(ruleReply('qual o valor?', 'engaged'), null)
    assert.equal(ruleReply('Não estou entendendo', 'engaged'), null)
    assert.equal(ruleReply('Que Karen?!', 'engaged'), null)
    assert.equal(ruleReply('Não estou entendendo', 'confirming'), null)
    assert.equal(ruleReply('não sei do que se trata', 'engaged'), null)
    assert.equal(ruleReply('não consigo falar agora', 'engaged'), null)
  })
})

describe('utilitários', () => {
  it('CPF', () => {
    assert.equal(util.validCpf('529.982.247-25'), '52998224725')
    assert.equal(util.validCpf('111.111.111-11'), null)
    assert.equal(util.validCpf('529.982.247-26'), null)
    assert.deepEqual(util.findCpfs('meu cpf é 529.982.247-25 e o outro 52998224725'), ['52998224725'])
  })
  it('telefone', () => {
    assert.equal(util.normalizePhone('(31) 99999-1234'), '5531999991234')
    assert.equal(util.normalizePhone('+55 31 99999-1234'), '5531999991234')
    assert.equal(util.normalizePhone('123'), null)
  })
})

describe('entrada de leads', () => {
  it('texto, lista e formatos diferentes do Bitrix', () => {
    const t = parseLeads({ text: '(31) 99999-1234;João Silva;529.982.247-25\n11988887777\nsem telefone' })
    assert.equal(t.leads.length, 2)
    assert.equal(t.rejected, 1)
    assert.equal(t.leads[0].cpf, '52998224725')
    assert.equal(t.leads[0].name, 'João Silva')
    const j = parseLeads([{ telefone: '31 98888-7777', nome: 'Ana' }, { PHONE: [{ VALUE: '+5511988887777' }], NAME: 'Bia' }])
    assert.equal(j.leads.length, 2)
    assert.equal(j.leads[1].phone, '5511988887777')
  })
})

describe('Datajud / sigilo', () => {
  it('alias do tribunal pelo número CNJ', () => {
    assert.equal(datajudAlias('0001236-95.2012.5.01.0039'), 'trt1')
    assert.equal(datajudAlias('1000000-00.2020.8.26.0100'), 'tjsp')
    assert.equal(datajudAlias('1000000-00.2020.8.13.0024'), 'tjmg')
    assert.equal(datajudAlias('1000000-00.2020.4.03.6100'), 'trf3')
    assert.equal(datajudAlias('123'), null)
  })
  it('barreira de saída: CPF alheio nunca sai; o do cliente sai mascarado', () => {
    assert.equal(guardOutput('CPF 529.982.247-25 ok', '52998224725'), 'CPF ***.***.***-25 ok')
    assert.equal(guardOutput('outro 111.444.777-35 aqui', '52998224725'), 'outro [CPF omitido] aqui')
  })
})

describe('textos fixos da regra das 2 mensagens', () => {
  it('2ª mensagem e confirmação inicial', () => {
    assert.match(NUDGE_TEXT, /está aí/)
    assert.match(NUDGE_TEXT, /processo/)
    const inst = { agent: { name: 'Ana', company: 'Marlene', enabled: true, extra: '' } } as never
    const t = confirmText(inst, 'Maria Souza')
    assert.match(t, /Maria\?/)
    assert.match(t, /\*Sim\* ou \*Não\*/)
    assert.doesNotMatch(t, /processo/i) // nada sigiloso antes da confirmação
  })
})

describe('agenda e ferramentas do agente', () => {
  let instance: ReturnType<typeof repo.createInstance>
  let convId = ''
  let leadId = ''
  before(() => {
    repo.upsertCollaborator({ name: 'Vendedor Um', isSeller: true, bitrixUserId: '11' })
    repo.upsertCollaborator({ name: 'Vendedor Dois', isSeller: true, bitrixUserId: '12' })
    instance = repo.createInstance('Teste')
    const { lead } = repo.createLead({ phone: '5531999991234', name: 'Maria Souza' })
    leadId = lead.id
    convId = repo.createConversation({ leadId, instanceId: instance.id, jid: '5531999991234@s.whatsapp.net' }).id
    repo.patchConversation(convId, { stage: 'engaged' })
  })
  const tool = (name: string) => buildTools({ instance, conversationId: convId, leadId, pending: pending })[0] && buildTools({ instance, conversationId: convId, leadId, pending }).find((t) => t.name === name)!
  const pending: import('./agent/tools').Pending = {}

  it('só oferece horários futuros dentro da janela e nunca em fim de semana', () => {
    const { slots } = sched.availableSlots(7, 40)
    assert.ok(slots.length > 0)
    for (const s of slots) {
      const p = sched.brParts(s.startTs)
      assert.ok(p.dow >= 1 && p.dow <= 5)
      assert.ok(p.hm >= '09:00' && p.hm < '18:00')
      assert.ok(s.startTs > Date.now())
      assert.equal(s.sellerIds.length, 2)
    }
  })
  it('rejeita horário passado e fora do expediente', () => {
    assert.equal(sched.pickSeller(Date.now() - 3600_000).ok, false)
    const night = sched.availableSlots(3, 1).slots[0].startTs
    const sat = new Date(night)
    sat.setUTCHours(2, 0, 0, 0) // 23h de Brasília
    assert.equal(sched.pickSeller(sat.getTime() + 86400_000 * 3).ok, false)
  })
  it('agenda, balanceia entre vendedores e detecta conflito', async () => {
    const [first] = sched.availableSlots(5, 1).slots
    const day = sched.brParts(first.startTs)
    const inicio = `${day.day}T${day.hm}`
    const r1 = await tool('agendar_reuniao').invoke({ inicio, assunto: 'Teste' })
    assert.match(String(r1), /Reunião agendada/)
    assert.equal(pending.outcome?.kind, 'meeting')
    // 2º cliente no mesmo horário cai no outro vendedor
    const { lead: l2 } = repo.createLead({ phone: '5511988887777', name: 'Bia' })
    const c2 = repo.createConversation({ leadId: l2.id, instanceId: instance.id, jid: '5511988887777@s.whatsapp.net' })
    const p2: import('./agent/tools').Pending = {}
    const t2 = buildTools({ instance, conversationId: c2.id, leadId: l2.id, pending: p2 }).find((t) => t.name === 'agendar_reuniao')!
    assert.match(String(await t2.invoke({ inicio })), /Reunião agendada/)
    const ms = repo.listMeetings(first.startTs - 1, first.startTs + 1)
    assert.equal(new Set(ms.map((m) => m.assigneeId)).size, 2)
    // 3º cliente: todos ocupados
    const { lead: l3 } = repo.createLead({ phone: '5521977776666' })
    const c3 = repo.createConversation({ leadId: l3.id, instanceId: instance.id, jid: '5521977776666@s.whatsapp.net' })
    const t3 = buildTools({ instance, conversationId: c3.id, leadId: l3.id, pending: {} }).find((t) => t.name === 'agendar_reuniao')!
    assert.match(String(await t3.invoke({ inicio })), /ocupados/)
  })
  it('fechamento de contrato exige confirmação explícita do cliente', async () => {
    const t = tool('confirmar_fechamento_contrato')
    assert.match(String(await t.invoke({})), /não foi iniciada/)
    await tool('iniciar_confirmacao_fechamento').invoke({})
    assert.match(String(await t.invoke({})), /ainda não confirmou/) // nenhuma resposta depois da pergunta
    repo.addMessage({ conversationId: convId, direction: 'in', author: 'lead', text: 'hmm, vou pensar, não sei', ts: Date.now() + 1000 })
    assert.match(String(await t.invoke({})), /ainda não confirmou/)
    repo.addMessage({ conversationId: convId, direction: 'in', author: 'lead', text: 'Sim, quero fechar', ts: Date.now() + 2000 })
    pending.outcome = undefined
    assert.match(String(await t.invoke({})), /Fechamento confirmado/)
    assert.equal((pending as import('./agent/tools').Pending).outcome?.kind, 'contract')
  })
  it('consulta de CPF só vale para o CPF informado pelo próprio cliente', async () => {
    const t = tool('buscar_processos_cpf')
    assert.match(String(await t.invoke({ cpf: '529.982.247-25' })), /Recusado/)
    assert.match(String(await t.invoke({ cpf: '111.111.111-11' })), /inválido/)
  })
  it('relatório calcula sem erro', () => {
    const r = buildReport(Date.now() - 86400_000, Date.now() + 86400_000)
    assert.ok(r.totals.contacted >= 3)
    assert.equal(r.byInstance.length, 1)
  })
})
