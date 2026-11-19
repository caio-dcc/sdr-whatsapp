import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-guard-'))
for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k]

const repo = await import('./repo')
const { fixPerson, issuesOf, personIssues, stripUngrounded, ungroundedFacts } = await import('./agent/guard')
const { compilePrompt, groundedText, splitCard } = await import('./agent/prompt')

const voice = { agent: 'Vladmir', lead: 'Chomps', company: 'DAP Advocacia' }

describe('1ª pessoa: o agente pergunta "Estou falando com…?"', () => {
  it('pega a inversão do print: "Você está falando com Chomps?"', () => {
    assert.equal(personIssues('Oi, aqui é Vladmir, assistente de cobrança da DAP Advocacia. Você está falando com Chomps?', voice).length, 1)
    assert.equal(personIssues('Boa tarde! O senhor está falando com Chomps?', voice).length, 1)
    assert.equal(personIssues('Oi, você está falando com o titular deste número?', voice).length, 1)
  })

  it('"Você está falando com o Vladmir" (dizendo ao cliente quem atende) é correto', () => {
    assert.deepEqual(personIssues('Você está falando com o Vladmir, da DAP Advocacia.', voice), [])
    assert.deepEqual(personIssues('Estou falando com Chomps?', voice), [])
  })

  it('fala de si na 3ª pessoa é apontada; a apresentação não', () => {
    assert.equal(personIssues('O Vladmir está entrando em contato sobre um assunto.', voice).length, 1)
    assert.deepEqual(personIssues('Oi! Aqui é o Vladmir, da DAP Advocacia.', voice), [])
    assert.deepEqual(personIssues('Sou Vladmir e estou aqui para ajudar.', voice), [])
  })

  it('último recurso troca por "Estou falando com", só nas frases erradas', () => {
    assert.equal(fixPerson('Aqui é Vladmir. Você está falando com Chomps?', voice), 'Aqui é Vladmir. Estou falando com Chomps?')
    assert.equal(fixPerson('Oi! Será que você está falando com Chomps?', voice), 'Oi! Será que estou falando com Chomps?')
    assert.equal(fixPerson('Você está falando com o Vladmir.', voice), 'Você está falando com o Vladmir.')
  })
})

describe('fatos sem base: valor, protocolo e processo não podem ser inventados', () => {
  const dap = 'Faça uma cobrança amigável: lembre do débito/pendência em aberto.'

  it('R$ 1,00 e protocolo que só existem no CRM (Total / Protocolo do Atendimento) são apontados', () => {
    const msg = 'A pendência de R$1,00 (protocolo XEHS8QPW) está em aberto.'
    assert.deepEqual(ungroundedFacts(msg, dap), ['R$1,00', 'protocolo XEHS8QPW'])
  })

  it('o que a equipe escreveu ou o cliente disse é base', () => {
    assert.deepEqual(ungroundedFacts('A pendência é de R$ 1.500,00.', `${dap}\nCobre R$ 1.500,00.`), [])
    assert.deepEqual(ungroundedFacts('Pode pagar os R$ 80,00 hoje?', `${dap}\nO cliente: eu devo uns 80 reais`), [])
    assert.deepEqual(ungroundedFacts('Seu protocolo ABC12345 está ok.', 'Protocolo: abc12345'), [])
    assert.deepEqual(ungroundedFacts('Reunião às 14:00 no dia 19/11.', dap), [])
  })

  it('número solto ("1ª pessoa", "dia 19", "14:00") não autoriza valor em R$', () => {
    assert.deepEqual(ungroundedFacts('Há R$ 1,00 em aberto.', 'Apresente-se em 1ª pessoa. Reunião dia 19 às 14:00.'), ['R$ 1,00'])
    assert.deepEqual(ungroundedFacts('Há R$ 40.000,00 em aberto.', 'Cobre o valor de 40000 do cliente.'), [])
    assert.deepEqual(ungroundedFacts('Há R$ 250,00 em aberto.', 'Total: 250.00'), [])
  })

  it('processo CNJ só se estiver nos dados', () => {
    assert.deepEqual(ungroundedFacts('Processo 0001234-56.2024.8.19.0001 em andamento.', 'sem processo'), ['processo 0001234-56.2024.8.19.0001'])
    assert.deepEqual(ungroundedFacts('Processo 0001234-56.2024.8.19.0001 em andamento.', 'Processo: 00012345620248190001'), [])
  })

  it('stripUngrounded corta só as frases inventadas; issuesOf junta os motivos', () => {
    const msg = 'Oi, aqui é Vladmir. A pendência de R$ 1,00 está aberta. Podemos conversar?'
    assert.equal(stripUngrounded(msg, dap), 'Oi, aqui é Vladmir. Podemos conversar?')
    const motivos = issuesOf('Você está falando com Chomps? Há R$ 1,00 em aberto.', { voice, grounded: dap })
    assert.equal(motivos.length, 2)
    assert.match(motivos[1], /R\$ 1,00/)
  })
})

describe('prompt da cobrança (o caso do print)', () => {
  const guardAgent = repo.createAgent({ label: 'Agente guard' })
  const inst = repo.createInstance('Num guard', guardAgent.id)
  repo.patchAgent(inst.agentId!, { name: 'Vladmir', company: 'DAP Advocacia' })
  const card = { Nome: 'LP da Marlene - Caio', Total: '1.00', '[+] INFORMAÇÕES EXTRAS': '• Protocolo do Atendimento: XEHS8QPW', 'Valor da dívida': '250,00' }
  const mk = (kind: string, instruction: string) => repo.createLead({ phone: `55119${Math.floor(Math.random() * 1e8)}`, name: 'Chomps', data: { manual: { kind, tone: 'conversacional', company: 'DAP Advocacia', instruction }, card }, source: 'manual' }).lead
  const conv = { id: 'x' } as never
  const agent = () => repo.getInstance(inst.id)!

  it('na cobrança só o campo de débito é "a dívida"; Total e Protocolo viram contexto (não dívida)', () => {
    const { facts, context } = splitCard('cobranca', card)
    assert.deepEqual(facts.map(([k]) => k), ['Valor da dívida'])
    assert.ok(context.some(([k]) => k === 'Total'))
    const sdr = splitCard('sdr', card)
    assert.equal(sdr.facts.length, 4)
    assert.equal(sdr.context.length, 0)
  })

  it('o prompt manda falar em 1ª pessoa e não trata o Total do CRM como pendência', () => {
    const p = compilePrompt(agent(), { lead: mk('cobranca', 'Faça uma cobrança amigável.'), conversation: conv })
    assert.match(p, /Você É Vladmir/)
    assert.match(p, /Estou falando com Chomps\?/)
    assert.match(p, /NUNCA "Você está falando com Chomps\?"/)
    assert.match(p, /Dados da cobrança[\s\S]*Valor da dívida: 250,00/)
    assert.match(p, /Contexto do cadastro no CRM \(NÃO é a dívida[\s\S]*Total: 1\.00/)
    assert.match(p, /"Total" e "Protocolo do Atendimento" do CRM NÃO são dívida/)
  })

  it('sem campo de débito, o prompt avisa que não há valor nem protocolo para citar', () => {
    const l = repo.createLead({ phone: `55118${Math.floor(Math.random() * 1e8)}`, name: 'Chomps', data: { manual: { kind: 'cobranca', tone: 'conversacional', company: '', instruction: 'x' }, card: { Total: '1.00' } }, source: 'manual' }).lead
    assert.match(compilePrompt(agent(), { lead: l, conversation: conv }), /não tem campo de débito\/pendência: NÃO há valor nem protocolo/)
  })

  it('outras finalidades (ex.: SDR) continuam vendo o card inteiro', () => {
    const p = compilePrompt(agent(), { lead: mk('sdr', 'Prospecte.'), conversation: conv })
    assert.doesNotMatch(p, /Dados da cobrança/)
    assert.match(p, /- Total: 1\.00/)
  })

  it('groundedText: {{Campo}} escrito pela equipe autoriza o valor; sem isso o Total não vale como dívida', () => {
    const base = mk('cobranca', 'Faça uma cobrança amigável.')
    assert.deepEqual(ungroundedFacts('Há R$ 1,00 em aberto.', groundedText(agent(), base)), ['R$ 1,00'])
    assert.deepEqual(ungroundedFacts('Há R$ 250,00 em aberto.', groundedText(agent(), base)), [])
    const authorized = mk('cobranca', 'Cobre o valor de {{Total}}.')
    assert.deepEqual(ungroundedFacts('Há R$ 1,00 em aberto.', groundedText(agent(), authorized)), [])
  })
})
