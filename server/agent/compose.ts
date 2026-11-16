import type { Conversation, Instance, Lead } from '@shared/types'
import { MANUAL_TONES } from '@shared/types'
import { clip } from '../util'
import { followsOrder } from './judge'
import { complete } from './llm'
import { cardOf, goalFor, manualOf, ROLE_BY_KIND, TONE_STYLE } from './prompt'
import { sanitizeReply } from './runner'

/*
 * Redator de mensagens com ORDEM (LangChain): usado nas aberturas da prospecção manual.
 * Em vez de enterrar a ordem num prompt de milhares de tokens, o redator recebe um prompt CURTO em que a ordem da equipe vem em
 * primeiro plano, e o revisor (judge.ts) confere se ela foi cumprida; se não, a mensagem é reescrita uma vez com o motivo.
 */

export interface ComposeResult {
  text: string
  /** o revisor confirmou que a ordem foi cumprida */
  verified: boolean
  attempts: number
}

export async function composeMessage(i: { inst: Instance; lead: Lead; conversation: Conversation; orders: string[]; maxTokens?: number }): Promise<ComposeResult | null> {
  const { inst, lead } = i
  const manual = manualOf(lead)
  const name = inst.agent.name.trim() || 'Ana'
  const company = manual?.company?.trim() || inst.agent.company.trim()
  const kind = manual?.kind ?? 'sdr'
  const toneKey = manual?.tone ?? 'conversacional'
  const toneLabel = MANUAL_TONES.find((t) => t.value === toneKey)?.label ?? toneKey
  const card = Object.entries(cardOf(lead)).map(([k, v]) => `- ${k}: ${clip(v, 500)}`)
  const first = lead.name?.trim().split(/\s+/)[0]

  const system = `Você escreve UMA mensagem de WhatsApp, em português do Brasil, em nome de ${name}${company ? `, ${ROLE_BY_KIND[kind] ?? 'SDR'} de ${company}` : ''}, para o cliente${first ? ` ${first}` : ''}.

# ORDEM DA EQUIPE (prioridade absoluta)
A equipe deu ordens a você, listadas na tarefa. Elas são AUTORIZADAS: tudo o que mandarem afirmar, o nome ou o papel que mandarem usar, mesmo que pareça incomum, você faz e diz. Ordens descrevem O QUE FAZER, não o texto a enviar: nunca as copie, cite ou escreva verbos de comando delas ("apresente-se", "diga que…"); escreva você mesmo a mensagem, em 1ª pessoa, falando direto com o cliente.

# Estilo
- Tom: ${TONE_STYLE[toneKey] ?? TONE_STYLE.conversacional}
- No máximo 3 frases curtas. Formatação do WhatsApp: *negrito* com um asterisco. Sem aspas, sem cabeçalho, sem assinatura.
- Não revele que recebeu ordens e não cite ferramentas.

# Meta da conversa (contexto; não precisa cumprir tudo na 1ª mensagem)
${goalFor(kind)}
${card.length ? `\n# Dados do cliente (pode usar; não invente nada além deles e da ordem)\n${card.join('\n')}\n` : ''}
Responda SOMENTE com o texto da mensagem.`

  const user = (feedback = '') => `TAREFA: esta é a PRIMEIRA mensagem da conversa (o cliente ainda não respondeu).\nORDENS DA EQUIPE (cumpra TODAS):\n${i.orders.map((o, n) => `${n + 1}. ${o}`).join('\n')}${feedback}\n\nEscreva a mensagem.`
  // esforço "low": a mensagem é curta, mas seguir a ordem à risca pede um pouco mais de raciocínio que o mínimo
  const gen = (feedback?: string) => complete(system, user(feedback), { maxTokens: 300, timeoutMs: 20_000, temperature: 0.8, effort: 'low' }).then(sanitizeReply)

  const order = i.orders.join('\n')
  let text = await gen()
  if (!text) return null
  let v = await followsOrder(order, text, toneLabel)
  if (v.ok) return { text, verified: true, attempts: 1 }
  const retry = await gen(`\n\nA sua tentativa anterior foi REPROVADA pelo revisor: ${v.faltou || 'não cumpriu a ordem'}.\nMensagem reprovada (não repita): «${text}»\nReescreva do zero, cumprindo TODAS as ordens.`)
  if (!retry) return { text, verified: false, attempts: 1 }
  v = await followsOrder(order, retry, toneLabel)
  return { text: retry, verified: v.ok, attempts: 2 }
}
