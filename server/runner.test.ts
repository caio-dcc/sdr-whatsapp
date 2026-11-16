import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'
import { AIMessage } from '@langchain/core/messages'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-run-'))
for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k]

/* modelo falso do LangChain: devolve respostas programadas; `plain` é o modelo sem ferramentas */
let script: (() => AIMessage)[] = []
let plainScript: (() => AIMessage)[] = []
const fake = (list: () => (() => AIMessage)[]) => ({ bindTools: () => fake(list), invoke: async () => (list().shift() ?? (() => new AIMessage('')))() })
mock.module('./agent/llm.ts', {
  namedExports: {
    createModel: () => fake(() => plainScript),
    modelWithFallbacks: (_o: unknown, wrap: (m: unknown) => unknown = (m) => m) => wrap(fake(() => script)),
    slot: async <T>(fn: () => Promise<T>) => fn(),
    textOf: (c: unknown) => (typeof c === 'string' ? c : ''),
    hasLlm: () => true,
    complete: async () => '',
    completeStructured: async () => null,
    friendlyError: (e: unknown) => String(e),
  },
})

const repo = await import('./repo')
const { runAgent, toMessages, sanitizeReply } = await import('./agent/runner')
const { classifyReply } = await import('./flows/classify')

const inst = repo.createInstance('Num runner')
const lead = repo.createLead({ phone: '5511955550000', name: 'Rita', source: 'manual' }).lead
const conv = repo.createConversation({ leadId: lead.id, instanceId: inst.id, jid: '5511955550000@s.whatsapp.net' })
const history = (texts: [('in' | 'out'), string][]) => texts.map(([d, t], i) => ({ id: String(i), conversationId: conv.id, direction: d, author: d === 'in' ? 'lead' : 'agent', kind: 'text', media: null, text: t, status: 'sent', ts: i }) as never)
const call = (name: string, id = 'c1') => new AIMessage({ content: '', tool_calls: [{ name, args: {}, id, type: 'tool_call' }] })
const run = () => runAgent({ instance: repo.getInstance(inst.id)!, conversation: repo.getConversation(conv.id)!, lead, history: history([['out', 'Olá'], ['in', 'oi']]) })

describe('histórico → mensagens do LangChain', () => {
  it('junta falas seguidas do mesmo lado e termina com o "usuário"', () => {
    const m = toMessages(history([['out', 'A'], ['out', 'B'], ['in', 'C'], ['in', 'D']]))
    assert.equal(m.length, 2)
    assert.equal(m[0].content, 'A\nB')
    assert.equal(m[1].content, 'C\nD')
    const last = toMessages(history([['in', 'oi'], ['out', 'resposta']]), 'faça X')
    assert.equal(last.length, 3)
    assert.match(String(last[2].content), /ORDEM INTERNA.*faça X/)
  })
})

describe('saída ao cliente', () => {
  it('remove vazamento de ferramenta/ordem interna, prefixo de papel e aspas', () => {
    assert.equal(sanitizeReply('SDR: "Olá, Rita!"'), 'Olá, Rita!')
    assert.equal(sanitizeReply('Vou usar a ferramenta agendar_reuniao agora\nPodemos marcar amanhã?'), 'Podemos marcar amanhã?')
    assert.equal(sanitizeReply('Ordem interna: se apresente'), '')
  })
})

describe('loop do agente', () => {
  it('responde direto e soma tokens', async () => {
    script = [() => new AIMessage({ content: 'Oi, Rita! Como posso ajudar?', usage_metadata: { input_tokens: 100, output_tokens: 8, total_tokens: 108 } })]
    const r = await run()
    assert.equal(r.text, 'Oi, Rita! Como posso ajudar?')
    assert.deepEqual(r.usage, { input: 100, output: 8 })
  })

  it('ferramenta + resposta final', async () => {
    script = [() => call('data_hora_atual'), () => new AIMessage('Agora são horas certas.')]
    const r = await run()
    assert.equal(r.toolCalls.length, 1)
    assert.equal(r.text, 'Agora são horas certas.')
  })

  it('modelo preso pedindo ferramentas: após o limite, força a resposta em texto', async () => {
    script = Array.from({ length: 12 }, (_, i) => () => call('data_hora_atual', `c${i}`))
    plainScript = [() => new AIMessage('Posso ajudar com mais alguma coisa?')]
    const r = await run()
    assert.equal(r.toolCalls.length, 5)
    assert.equal(r.text, 'Posso ajudar com mais alguma coisa?')
  })

  it('resposta vazia: pede o texto uma vez, sem ferramentas', async () => {
    script = [() => new AIMessage('')]
    plainScript = [() => new AIMessage('Desculpe a demora! Em que posso ajudar?')]
    const r = await run()
    assert.equal(r.text, 'Desculpe a demora! Em que posso ajudar?')
  })

  it('resposta que só vaza instrução vira nova tentativa', async () => {
    script = [() => new AIMessage('Ordem interna: apresente-se')]
    plainScript = [() => new AIMessage('Olá! Sou a Ana, tudo bem?')]
    const r = await run()
    assert.equal(r.text, 'Olá! Sou a Ana, tudo bem?')
  })
})

describe('classificação da resposta do cliente', () => {
  it('recusa longa é confirmada pela IA (aqui sem resposta → segue a regra); curta vale a regra', async () => {
    assert.equal(await classifyReply('não tenho interesse', 'engaged'), 'stop')
    assert.equal(await classifyReply('sim', 'confirming'), 'yes')
    assert.equal(await classifyReply('qual o valor da consulta?', 'engaged'), 'neutral')
  })
})
