import { Document } from '@langchain/core/documents'
import { BaseRetriever } from '@langchain/core/retrievers'
import { DOC_SLOTS } from '@shared/types'
import { docContents } from '../repo'
import { fold } from '../util'

/*
 * Treinamento do agente por recuperação (RAG) sobre os documentos dele, com LangChain (Document + BaseRetriever).
 * Sem embeddings (sem custo e sem depender de chave): pontuação lexical BM25 sobre trechos. A cada mensagem o agente recebe,
 * além do início de cada documento, os trechos MAIS RELEVANTES para o que o cliente acabou de dizer — assim documentos grandes
 * são usados por inteiro, e não cortados em ~7 mil caracteres.
 */

const CHUNK = 900
const OVERLAP = 120
export const HEAD = 1800 // início de cada documento (roteiro/abertura) sempre presente

const STOP = new Set('a o as os um uma uns umas de do da dos das em no na nos nas por para com sem sobre que e ou se ao aos mas como eu voce vc ele ela eles elas meu minha seu sua isso isto esse essa este esta ja ate foi ser tem ter nao sim ok oi ola bom dia tarde noite'.split(' '))
const tokens = (s: string) => fold(s).split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !STOP.has(t))

/** divide em trechos nos parágrafos (com pequena sobreposição), sem partir palavras */
export function splitText(text: string, size = CHUNK, overlap = OVERLAP): string[] {
  const clean = text.replace(/\r/g, '').trim()
  if (clean.length <= size) return clean ? [clean] : []
  const out: string[] = []
  let cur = ''
  for (const para of clean.split(/\n{2,}|(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/)) {
    if (cur && cur.length + para.length + 1 > size) {
      out.push(cur.trim())
      cur = cur.slice(-overlap).replace(/^\S*\s/, '') + ' '
    }
    cur += (cur ? '\n' : '') + para
    while (cur.length > size * 1.6) {
      out.push(cur.slice(0, size).trim())
      cur = cur.slice(size - overlap)
    }
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** retriever LangChain: BM25 sobre os trechos dos documentos do agente */
export class AgentDocsRetriever extends BaseRetriever {
  lc_namespace = ['operacao', 'retrievers', 'agent-docs']
  private tf: Map<string, number>[]
  private len: number[]
  private df = new Map<string, number>()
  private avg = 1

  constructor(
    private docs: Document[],
    private k = 4,
  ) {
    super()
    const toks = docs.map((d) => tokens(d.pageContent))
    this.len = toks.map((t) => t.length)
    this.tf = toks.map((t) => {
      const m = new Map<string, number>()
      for (const w of t) m.set(w, (m.get(w) ?? 0) + 1)
      return m
    })
    for (const m of this.tf) for (const w of m.keys()) this.df.set(w, (this.df.get(w) ?? 0) + 1)
    this.avg = this.len.reduce((a, b) => a + b, 0) / Math.max(1, this.len.length) || 1
  }

  async _getRelevantDocuments(query: string): Promise<Document[]> {
    const q = [...new Set(tokens(query))]
    if (!q.length) return []
    const N = this.docs.length
    const scored = this.docs.map((d, i) => {
      let s = 0
      for (const w of q) {
        const f = this.tf[i].get(w)
        if (!f) continue
        const idf = Math.log(1 + (N - (this.df.get(w) ?? 0) + 0.5) / ((this.df.get(w) ?? 0) + 0.5))
        s += (idf * f * 2.5) / (f + 1.5 * (0.25 + (0.75 * this.len[i]) / this.avg))
      }
      return { d, s }
    })
    return scored.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, this.k).map((x) => x.d)
  }
}

const cache = new Map<string, { sig: string; retriever: AgentDocsRetriever }>()

/** trechos dos documentos do agente (além do início de cada um) mais relevantes para a pergunta; texto pronto para o prompt */
export async function retrieveDocs(agentId: string | null, query: string, maxChars = 3600): Promise<string> {
  if (!agentId || !query.trim()) return ''
  const docs = docContents(agentId)
  const sig = docs.map((d) => `${d.slot}|${d.name}|${d.content.length}`).join(';')
  let hit = cache.get(agentId)
  if (!hit || hit.sig !== sig) {
    const pieces: Document[] = []
    for (const d of docs) {
      // o início (HEAD) já vai sempre no prompt: só indexa o que vem depois
      const rest = d.content.trim().slice(HEAD)
      splitText(rest).forEach((t, i) => pieces.push(new Document({ pageContent: t, metadata: { slot: d.slot, name: d.name, i } })))
    }
    hit = { sig, retriever: new AgentDocsRetriever(pieces) }
    cache.set(agentId, hit)
  }
  const found = await hit.retriever.invoke(query)
  let budget = maxChars
  const lines: string[] = []
  for (const f of found) {
    if (budget <= 0) break
    const title = DOC_SLOTS.find((s) => s.slot === f.metadata.slot)?.title ?? 'Documento'
    const t = f.pageContent.slice(0, budget)
    budget -= t.length
    lines.push(`--- ${title} · ${f.metadata.name} ---\n${t}`)
  }
  return lines.join('\n\n')
}
