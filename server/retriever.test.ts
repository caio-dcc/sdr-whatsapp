import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'op-rag-'))

const repo = await import('./repo')
const { retrieveDocs, splitText, HEAD } = await import('./agent/retriever')

describe('treinamento por recuperação (RAG) dos documentos do agente', () => {
  const agent = repo.createAgent({ label: 'RAG' })
  const filler = (n: number) => `Parágrafo de enchimento número ${n} sobre atendimento geral e cordialidade com o cliente. `.repeat(12)
  // documento grande: o assunto "honorários" só aparece MUITO depois do início (que seria cortado antes)
  const big = Array.from({ length: 30 }, (_, i) => filler(i)).join('\n\n') + '\n\nSobre honorários: cobramos apenas no êxito, 30% do valor recuperado, sem custo inicial para o cliente.\n\n' + Array.from({ length: 10 }, (_, i) => filler(100 + i)).join('\n\n')
  repo.addDoc(agent.id, 2, 'Objeções', big, 'teste')

  it('divide em trechos limitados', () => {
    const parts = splitText(big)
    assert.ok(parts.length > 10)
    assert.ok(parts.every((p) => p.length <= 1500))
  })

  it('traz o trecho relevante que estaria fora do início do documento', async () => {
    assert.ok(big.indexOf('êxito') > HEAD)
    const r = await retrieveDocs(agent.id, 'Quanto vocês cobram de honorários?')
    assert.match(r, /30% do valor recuperado/)
    assert.match(r, /Objeções/)
  })

  it('sem pergunta ou sem agente, não traz nada', async () => {
    assert.equal(await retrieveDocs(agent.id, ''), '')
    assert.equal(await retrieveDocs(null, 'honorários'), '')
    assert.equal(await retrieveDocs(agent.id, 'xyzzy inexistente'), '')
  })
})
