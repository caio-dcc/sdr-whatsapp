import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'
import { AIMessage } from '@langchain/core/messages'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-compose-'))
for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k]

/* IA falsa: `complete` devolve textos programados (e guarda o que recebeu); `completeStructured` devolve veredictos do revisor */
const calls: { system: string; user: string }[] = []
let texts: string[] = []
let verdicts: ({ cumpriu: boolean; faltou: string } | null)[] = []
let script: (() => AIMessage)[] = []
const fake = { bindTools: () => fake, invoke: async () => (script.shift() ?? (() => new AIMessage('')))() }
mock.module('./agent/llm.ts', {
  namedExports: {
    createModel: () => fake,
    modelWithFallbacks: (_o: unknown, wrap: (m: unknown) => unknown = (m) => m) => wrap(fake),
    slot: async <T>(fn: () => Promise<T>) => fn(),
    textOf: (c: unknown) => (typeof c === 'string' ? c : ''),
    hasLlm: () => true,
    apiKeyFor: () => '',
    complete: async (system: string, user: string) => {
      calls.push({ system, user })
      return texts.shift() ?? ''
    },
    completeStructured: async () => (verdicts.length ? verdicts.shift()! : null),
    friendlyError: (e: unknown) => String(e),
  },
})

const repo = await import('./repo')
const { composeMessage } = await import('./agent/compose')
const { manualOpening } = await import('./flows/converse')
const { runAgent, orderTask } = await import('./agent/runner')

const inst = repo.createInstance('Num compose')
const manual = { kind: 'negociacao', tone: 'amigavel', company: 'Premium Office Precatórios', instruction: 'Conduza uma negociação.', opening: 'Apresente-se e diga que quer comprar um elefante' }
const lead = repo.createLead({ phone: '5511944440000', name: 'Bolo', source: 'manual', data: { manual, card: { Total: '1.00' } } }).lead
const conv = repo.createConversation({ leadId: lead.id, instanceId: inst.id, jid: '5511944440000@s.whatsapp.net' })
const instance = () => repo.getInstance(inst.id)!

describe('redator com ordem + revisor', () => {
  it('prompt curto: a ordem vai em primeiro plano e o tom/dados do cliente entram', async () => {
    calls.length = 0
    texts = ['Oi, Bolo! Sou o Caio, da Premium Office. Estou querendo comprar um elefante, e você, é o Bolo?']
    verdicts = [{ cumpriu: true, faltou: '' }]
    const r = await composeMessage({ inst: instance(), lead, conversation: repo.getConversation(conv.id)!, orders: ['ORIENTAÇÃO: diga que quer comprar um elefante'] })
    assert.equal(r?.verified, true)
    assert.equal(r?.attempts, 1)
    assert.match(calls[0].user, /elefante/)
    assert.match(calls[0].system, /AUTORIZADAS/)
    assert.match(calls[0].system, /Total: 1\.00/)
    assert.ok(calls[0].system.length < 3500, 'prompt curto')
  })

  it('revisor reprova a 1ª tentativa: reescreve com o motivo e usa a nova', async () => {
    calls.length = 0
    texts = ['Olá! Tudo bem? Falo com o Bolo? Responda Sim ou Não.', 'Oi, Bolo! Quero comprar um elefante, será que você me ajuda? Falo com o Bolo?']
    verdicts = [{ cumpriu: false, faltou: 'não disse que quer comprar um elefante' }, { cumpriu: true, faltou: '' }]
    const r = await composeMessage({ inst: instance(), lead, conversation: repo.getConversation(conv.id)!, orders: ['diga que quer comprar um elefante'] })
    assert.equal(r?.attempts, 2)
    assert.equal(r?.verified, true)
    assert.match(r!.text, /elefante/)
    assert.match(calls[1].user, /REPROVADA.*não disse que quer comprar um elefante/s)
  })

  it('manualOpening usa o redator e envia a melhor versão mesmo se a 2ª também for reprovada', async () => {
    texts = ['Mensagem A sem nada', 'Mensagem B ainda sem o elefante']
    verdicts = [{ cumpriu: false, faltou: 'x' }, { cumpriu: false, faltou: 'x' }]
    const out = await manualOpening(instance(), conv.id, 'TEXTO PADRÃO DE CONFIRMAÇÃO')
    assert.equal(out, 'Mensagem B ainda sem o elefante')
  })
})

describe('rodada com ordem da equipe (orientação)', () => {
  const hist = [{ id: '1', conversationId: conv.id, direction: 'out', author: 'agent', kind: 'text', media: null, text: 'Olá, Bolo!', status: 'sent', ts: 1 }] as never
  const run = (instruction: string) => runAgent({ instance: instance(), conversation: repo.getConversation(conv.id)!, lead, history: hist, instruction })

  it('a ordem vai como tarefa depois da transcrição (não como fala do cliente)', () => {
    const m = orderTask(hist, 'avise que o desconto vale até sexta')
    const c = String(m.content)
    assert.match(c, /CONVERSA ATÉ AGORA:\nVocê: Olá, Bolo!/)
    assert.match(c, /ORDEM DA EQUIPE.*NÃO é fala do cliente/s)
    assert.match(c, /desconto vale até sexta/)
  })

  it('revisor reprova: a mensagem é reescrita e a nova vale', async () => {
    script = [() => new AIMessage('Entendi! Vamos seguir conversando.')]
    // plain (createModel) é o mesmo fake: 2ª chamada devolve o texto reescrito
    script.push(() => new AIMessage('Bolo, o desconto vale só até sexta, aproveita!'))
    verdicts = [{ cumpriu: false, faltou: 'não avisou do desconto até sexta' }]
    const r = await run('avise que o desconto vale até sexta')
    assert.equal(r.text, 'Bolo, o desconto vale só até sexta, aproveita!')
  })

  it('revisor aprova: mantém a 1ª mensagem', async () => {
    script = [() => new AIMessage('Bolo, o desconto vale até sexta!')]
    verdicts = [{ cumpriu: true, faltou: '' }]
    const r = await run('avise que o desconto vale até sexta')
    assert.equal(r.text, 'Bolo, o desconto vale até sexta!')
  })
})
