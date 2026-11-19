import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'
import { AIMessage } from '@langchain/core/messages'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-play-'))
for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k]

/* IA falsa (mesmo esquema de compose.test.ts): `complete` devolve textos programados; o modelo com ferramentas devolve o roteiro */
const calls: { system: string; user: string }[] = []
let texts: string[] = []
let verdicts: ({ cumpriu: boolean; faltou: string } | null)[] = []
let script: AIMessage[] = []
let invoked = 0
const fake = {
  bindTools: () => fake,
  invoke: async () => {
    invoked++
    return script.shift() ?? new AIMessage('')
  },
}
mock.module('./agent/llm.ts', {
  namedExports: {
    createModel: () => fake,
    modelWithFallbacks: (_o: unknown, wrap: (m: unknown) => unknown = (m) => m) => wrap(fake),
    slot: async <T>(fn: () => Promise<T>) => fn(),
    textOf: (c: unknown) => (typeof c === 'string' ? c : ''),
    hasLlm: () => true,
    apiKeyFor: () => '',
    fallbackProviders: () => [],
    complete: async (system: string, user: string) => {
      calls.push({ system, user })
      return texts.shift() ?? ''
    },
    completeStructured: async () => (verdicts.length ? verdicts.shift()! : null),
    friendlyError: (e: unknown) => String(e),
  },
})

const { MANUAL_KINDS } = await import('../shared/types')
const repo = await import('./repo')
const { all, get } = await import('./db')
const { composeMessage } = await import('./agent/compose')
const { manualOpening } = await import('./flows/converse')
const { playgroundOpening, playgroundReply, playgroundPrompt, emptyState } = await import('./agent/sandbox')
const { buildDossier } = await import('./agent/dossier')

const createdAgent = repo.createAgent({ label: 'Agente de Cobrança' })
const inst = repo.createInstance('Num playground', createdAgent.id)
repo.patchAgent(inst.agentId!, { label: 'Agente de Cobrança', name: 'Vladmir', company: 'DAP Advocacia', extra: 'Sempre se apresenta como Vladmir.' })
const agent = () => repo.getAgent(inst.agentId)!
const instance = () => repo.getInstance(inst.id)!

/** o card do print: o "Total" do negócio e o protocolo da qualificação de marketing NÃO são dívida */
const card = { Nome: 'LP da Marlene - Caio', Total: '1.00', '[+] INFORMAÇÕES EXTRAS': '• Protocolo do Atendimento: XEHS8QPW', CPF: '17808671746' }
const manual = { kind: 'cobranca', tone: 'conversacional', company: 'DAP Advocacia', instruction: 'Faça uma cobrança amigável: lembre do débito/pendência em aberto.', opening: 'Se apresente como Vladmir' }
const lead = repo.createLead({ phone: '5521974026883', name: 'Chomps', source: 'manual', data: { manual, card } }).lead
const conv = repo.createConversation({ leadId: lead.id, instanceId: inst.id, jid: '5521974026883@s.whatsapp.net' })

const BAD = 'Oi, aqui é Vladmir, assistente de cobrança da DAP Advocacia. A pendência de R$1,00 (protocolo XEHS8QPW) está em aberto; você está falando com Chomps?'
const GOOD = 'Oi, aqui é Vladmir, da DAP Advocacia. Tenho um assunto pendente para tratar com você. Estou falando com Chomps?'

describe('abertura da cobrança (o caso do print)', () => {
  it('reprova "Você está falando com Chomps?" + pendência/protocolo inventados e reescreve com o motivo', async () => {
    calls.length = 0
    texts = [BAD, GOOD]
    verdicts = [{ cumpriu: true, faltou: '' }]
    const r = await composeMessage({ inst: instance(), lead, conversation: repo.getConversation(conv.id)!, orders: ['Se apresente como Vladmir'] })
    assert.equal(r?.text, GOOD)
    assert.equal(r?.attempts, 2)
    assert.equal(r?.verified, true)
    assert.match(calls[1].user, /REPROVADA/)
    assert.match(calls[1].user, /inverte os papéis/)
    assert.match(calls[1].user, /R\$1,00/)
  })

  it('o prompt do redator é em 1ª pessoa e põe o Total do CRM fora da dívida', async () => {
    assert.match(calls[0].system, /Você é Vladmir/)
    assert.match(calls[0].system, /NUNCA "Você está falando com Chomps\?"/)
    assert.match(calls[0].system, /Dados da cobrança[\s\S]*nenhum campo de débito/)
    assert.match(calls[0].system, /Contexto do cadastro no CRM \(NÃO é a dívida[\s\S]*Total: 1\.00/)
  })

  it('se a 2ª tentativa também erra, a pessoa é corrigida e o fato inventado é cortado', async () => {
    texts = [BAD, 'Aqui é Vladmir. Há R$ 1,00 em aberto. Você está falando com Chomps?']
    verdicts = []
    const r = await composeMessage({ inst: instance(), lead, conversation: repo.getConversation(conv.id)!, orders: ['x'] })
    assert.equal(r?.verified, false)
    assert.equal(r?.text, 'Aqui é Vladmir. Estou falando com Chomps?')
  })

  it('sem nada aproveitável, cai no texto padrão (não envia a invenção)', async () => {
    texts = ['A pendência de R$ 1,00 está aberta.', 'A pendência de R$ 1,00 está aberta.']
    verdicts = []
    const out = await manualOpening(instance(), conv.id, 'TEXTO PADRÃO')
    assert.equal(out, 'TEXTO PADRÃO')
  })

  it('o valor que a equipe autoriza com {{Total}} pode ser dito', async () => {
    const l2 = repo.createLead({ phone: '5521900000001', name: 'Ana', source: 'manual', data: { manual: { ...manual, instruction: 'Cobre o valor de {{Total}}.' }, card } }).lead
    texts = ['Oi Ana, aqui é Vladmir. Tenho R$ 1,00 em aberto. Estou falando com Ana?']
    verdicts = [{ cumpriu: true, faltou: '' }]
    const r = await composeMessage({ inst: instance(), lead: l2, conversation: repo.getConversation(conv.id)!, orders: ['Cobre o valor de 1.00.'] })
    assert.equal(r?.attempts, 1)
    assert.equal(r?.verified, true)
  })
})

const scenario = (over: Record<string, unknown> = {}) => ({ name: 'Chomps', kind: 'cobranca' as const, tone: 'conversacional' as const, company: 'DAP Advocacia', instruction: manual.instruction, opening: 'Se apresente como Vladmir', confirm: false, vars: { empresa: '', audiencia: '', responsavel: '' }, card, ...over })
const counts = () => ({ leads: get<{ n: number }>('SELECT COUNT(*) n FROM leads')!.n, convs: get<{ n: number }>('SELECT COUNT(*) n FROM conversations')!.n, msgs: get<{ n: number }>('SELECT COUNT(*) n FROM messages')!.n, events: get<{ n: number }>('SELECT COUNT(*) n FROM events')!.n, meetings: get<{ n: number }>('SELECT COUNT(*) n FROM meetings')!.n })

describe('playground: conversa de teste sem tocar no banco', () => {
  it('abertura: mesma decisão do envio real e nada gravado', async () => {
    const before = counts()
    texts = [GOOD]
    verdicts = [{ cumpriu: true, faltou: '' }]
    const r = await playgroundOpening(agent(), scenario())
    assert.equal(r.via, 'ia-prospeccao')
    assert.deepEqual(r.messages, [GOOD])
    assert.equal(r.state.stage, 'confirming')
    assert.deepEqual(counts(), before)
  })

  it('abertura com "Confirmar identidade" é o texto fixo do agente (Sim/Não)', async () => {
    const r = await playgroundOpening(agent(), scenario({ confirm: true, name: 'Cabriel Souza' }))
    assert.equal(r.via, 'confirmacao')
    assert.match(r.messages[0], /Estou falando com Cabriel\?/)
  })

  it('resposta: ferramenta roda em memória (CPF volta no estado) e o banco não muda', async () => {
    const before = counts()
    invoked = 0
    script = [
      new AIMessage({ content: '', tool_calls: [{ name: 'atualizar_dados_lead', args: { nome: 'Chomps Silva', cpf: '52998224725', observacoes: 'quer pagar' }, id: 't1' }] }),
      new AIMessage('Perfeito, Chomps! Anotei seus dados.\n\nPosso te ajudar com mais alguma coisa?'),
    ]
    const r = await playgroundReply(agent(), scenario(), [{ who: 'agent', text: GOOD }, { who: 'lead', text: 'sou eu, quero resolver' }], { ...emptyState(), stage: 'engaged' })
    assert.deepEqual(r.messages, ['Perfeito, Chomps! Anotei seus dados.', 'Posso te ajudar com mais alguma coisa?'])
    assert.equal(r.toolCalls[0].name, 'atualizar_dados_lead')
    assert.equal(r.state.cpf, '52998224725')
    assert.equal(r.state.name, 'Chomps Silva')
    assert.equal((r.state.data as { observacoes?: string }).observacoes, 'quer pagar')
    assert.deepEqual(counts(), before)
  })

  it('resposta com a inversão do print é reescrita pela conferência antes de aparecer', async () => {
    script = [new AIMessage('Boa tarde! Você está falando com Chomps?'), new AIMessage('Boa tarde! Aqui é Vladmir. Estou falando com Chomps?')]
    const r = await playgroundReply(agent(), scenario(), [{ who: 'lead', text: 'oi, quem é?' }], { ...emptyState() })
    assert.deepEqual(r.messages, ['Boa tarde! Aqui é Vladmir. Estou falando com Chomps?'])
    assert.ok(r.notes.some((n) => /conferência reprovou/.test(n)))
  })

  it('a dívida inventada na resposta é cortada; sem nada aproveitável passa para um atendente', async () => {
    script = [new AIMessage('A pendência de R$ 1,00 está em aberto.'), new AIMessage('Sua pendência de R$ 1,00 continua em aberto.')]
    const r = await playgroundReply(agent(), scenario(), [{ who: 'lead', text: 'qual o valor?' }], { ...emptyState() })
    assert.deepEqual(r.messages, [])
    assert.match(r.handoff ?? '', /sem base/)
  })

  it('recusa/“número errado” encerram sem chamar o agente; "Sim" na confirmação entra no assunto', async () => {
    invoked = 0
    script = []
    const no = await playgroundReply(agent(), scenario(), [{ who: 'agent', text: GOOD }, { who: 'lead', text: 'não tenho interesse, pare de me mandar mensagem' }], { ...emptyState(), stage: 'engaged' })
    assert.equal(no.outcome?.kind, 'opt_out')
    assert.deepEqual(no.messages, [])
    assert.equal(invoked, 0)

    script = [new AIMessage('Obrigado por confirmar, Chomps! Vamos falar do assunto pendente?')]
    // instrução padrão da finalidade (sem instrução personalizada): vale a confirmação Sim/Não e só depois o agente entra no assunto
    const padrao = scenario({ instruction: MANUAL_KINDS.find((k) => k.value === 'cobranca')!.instruction, opening: '' })
    const yes = await playgroundReply(agent(), padrao, [{ who: 'agent', text: GOOD }, { who: 'lead', text: 'Sim' }], { ...emptyState(), stage: 'confirming' })
    assert.equal(yes.state.stage, 'engaged')
    assert.ok(yes.notes.some((n) => /identidade confirmada/.test(n)))
    assert.equal(yes.messages.length, 1)

    // com instrução personalizada da equipe não há reconfirmação: a IA responde já seguindo a instrução
    script = [new AIMessage('Certo, Chomps! Vamos ao assunto.')]
    const direto = await playgroundReply(agent(), scenario(), [{ who: 'agent', text: GOOD }, { who: 'lead', text: 'Sim' }], { ...emptyState(), stage: 'confirming' })
    assert.ok(direto.notes.some((n) => /sem reconfirmar/.test(n)))
    assert.equal(direto.messages.length, 1)
  })

  it('o prompt do playground é o do envio real (1ª pessoa, regras, card separado)', async () => {
    const { prompt, chars } = await playgroundPrompt(agent(), scenario(), [{ who: 'lead', text: 'oi' }], emptyState())
    assert.equal(chars, prompt.length)
    assert.match(prompt, /Você É Vladmir/)
    assert.match(prompt, /Contexto do cadastro no CRM/)
    assert.match(prompt, /Instruções extras deste agente\nSempre se apresenta como Vladmir\./)
  })

  it('troca do nome/instruções só no teste não altera o agente salvo', async () => {
    const { prompt } = await playgroundPrompt(agent(), scenario({ agentName: 'Beatriz', agentExtra: 'Fale de forma breve.' }), [], emptyState())
    assert.match(prompt, /Você É Beatriz/)
    assert.match(prompt, /Fale de forma breve\./)
    assert.equal(agent().name, 'Vladmir')
  })
})

describe('dossiê do agente', () => {
  it('reúne identidade, números, desempenho e o comportamento lido das constantes do prompt', () => {
    repo.addDoc(inst.agentId!, 1, 'Roteiro', 'Cumprimente e se apresente. '.repeat(40), 'teste')
    const d = buildDossier(inst.agentId!)!
    assert.equal(d.agent.name, 'Vladmir')
    assert.deepEqual(d.numbers.map((n) => n.id), [inst.id])
    assert.equal(d.docs.length, 1)
    assert.ok(d.docs[0].preview.length > 0 && d.docs[0].preview.length <= 360)
    assert.equal(d.stats.conversations, 1)
    assert.ok(d.behavior.tools.some((t) => t.name === 'agendar_reuniao'))
    assert.ok(d.behavior.tools.length >= 12)
    assert.deepEqual(d.behavior.kinds.map((k) => k.value), ['sdr', 'cobranca', 'negociacao', 'venda'])
    const id = d.behavior.rules.find((r) => r.id === 'identidade')!
    assert.match(id.items.join(' '), /Estou falando com \{nome do cliente\}\?/)
    assert.match(d.behavior.rules.find((r) => r.id === 'sigilo')!.items.join(' '), /VALORES E PROTOCOLOS/)
    assert.equal(buildDossier('nao-existe'), undefined)
    assert.equal(all('SELECT 1 FROM agent_docs').length, 1)
  })
})
