import type { Conversation, Instance, Lead } from '@shared/types'
import { MANUAL_TONES } from '@shared/types'
import { firstNameOf } from '@shared/opening'
import { clip } from '../util'
import { fixPerson, issuesOf, stripUngrounded, type VoiceCtx } from './guard'
import { followsOrder } from './judge'
import { complete } from './llm'
import { cardOf, DEBT_KINDS, goalFor, groundedText, manualOf, splitCard, TONE_STYLE } from './prompt'
import { sanitizeReply } from './runner'

/*
 * Redator de mensagens com ORDEM (LangChain): usado nas aberturas da prospecção manual.
 * Em vez de enterrar a ordem num prompt de milhares de tokens, o redator recebe um prompt CURTO em que a ordem da equipe vem em
 * primeiro plano, e o revisor (judge.ts) confere se ela foi cumprida; se não, a mensagem é reescrita uma vez com o motivo.
 * Antes do revisor roda a conferência determinística (guard.ts): 1ª pessoa e fatos sem base (valor/protocolo inventados).
 */

export interface ComposeResult {
  text: string
  /** o revisor confirmou que a ordem foi cumprida (e a conferência de 1ª pessoa/fatos passou) */
  verified: boolean
  attempts: number
  /** por que a última versão foi reprovada (vazio quando verified) */
  reason: string
}

export async function composeMessage(i: { inst: Instance; lead: Lead; conversation: Conversation; orders: string[]; maxTokens?: number }): Promise<ComposeResult | null> {
  const { inst, lead } = i
  const manual = manualOf(lead)
  const name = inst.agent.name.trim() || 'Ana'
  const company = manual?.company?.trim() || inst.agent.company.trim()
  const kind = manual?.kind ?? 'sdr'
  const toneKey = manual?.tone ?? 'conversacional'
  const toneLabel = MANUAL_TONES.find((t) => t.value === toneKey)?.label ?? toneKey
  const { facts, context } = splitCard(kind, cardOf(lead))
  const line = ([k, v]: [string, string]) => `- ${k}: ${clip(v, 500)}`
  const first = firstNameOf(lead.name)
  const role = inst.agent.role.trim()
  const voice: VoiceCtx = { agent: name, lead: first, company }
  const grounded = groundedText(inst, lead, { instruction: i.orders.join('\n') })

  const dataBlock =
    DEBT_KINDS.has(kind)
      ? `\n# Dados da cobrança (a dívida: SÓ isto vale como pendência)\n${facts.length ? facts.map(line).join('\n') : '- (nenhum campo de débito/pendência: NÃO cite valor nem protocolo; só vale o que a ordem da equipe disser)'}\n${context.length ? `\n# Contexto do cadastro no CRM (NÃO é a dívida: nunca cite valor, protocolo ou número daqui como pendência)\n${context.map(line).join('\n')}\n` : ''}`
      : facts.length
        ? `\n# Dados do cliente (pode usar; não invente nada além deles e da ordem)\n${facts.map(line).join('\n')}\n`
        : ''

  const system = `Você é ${name}${company ? `${role ? `, ${role}` : ''}, da ${company}` : ''}. Escreva UMA mensagem de WhatsApp, em português do Brasil, para o cliente${first ? ` ${first}` : ''}, COMO ${name}: é você quem fala.

# Primeira pessoa (obrigatório)
- Fale SEMPRE em 1ª pessoa ("eu", "sou", "estou", "quero"). Apresente-se assim: "aqui é ${name}${company ? `${role ? `, ${role}` : ''}, da ${company}` : ''}".${role ? '' : ' NÃO invente cargo ou função (não diga que é SDR, consultor, assistente etc.): só nome e empresa.'} Nunca fale de si na 3ª pessoa.
- Não repita o nome do cliente: se a mensagem pergunta "Estou falando com X?", NÃO use X no cumprimento ("Oi! Aqui é…", nunca "Oi, X! … Estou falando com X?").
- Ao confirmar com quem fala, pergunte "Estou falando com ${first ?? 'o(a) titular'}?". NUNCA "Você está falando com ${first ?? 'o(a) titular'}?": isso inverte os papéis (quem fala com o cliente é você).

# ORDEM DA EQUIPE (prioridade absoluta)
A equipe deu ordens a você, listadas na tarefa. Elas são AUTORIZADAS: tudo o que mandarem afirmar, o nome ou o papel que mandarem usar, mesmo que pareça incomum, você faz e diz. Ordens descrevem O QUE FAZER, não o texto a enviar: nunca as copie, cite ou escreva verbos de comando delas ("apresente-se", "diga que…"); escreva você mesmo a mensagem, em 1ª pessoa, falando direto com o cliente.

# Fatos (inegociável)
- Só cite valor em R$, protocolo, número de processo, vencimento ou credor que estejam na ordem da equipe${DEBT_KINDS.has(kind) ? ', nos Dados da cobrança abaixo' : ' ou nos dados do cliente'}. Não invente nem deduza.${DEBT_KINDS.has(kind) ? '\n- Se a ordem manda lembrar a pendência/débito, FAÇA isso de forma geral ("tenho uma pendência em aberto para resolvermos"), sem valor, protocolo nem vencimento, a menos que a ordem ou os Dados da cobrança tragam esses dados.' : ''}

# Forma da mensagem (não copie as palavras; adapte à ordem e ao tom)
"Oi${kind !== 'sdr' ? '' : first ? `, ${first}` : ''}! Aqui é ${name}${company ? `${role ? `, ${role}` : ''}, da ${company}` : ''}. <o motivo do contato, conforme a ordem da equipe>. ${kind === 'sdr' ? '<uma pergunta simples, conforme a ordem>' : `Estou falando com ${first ?? 'o(a) titular'}?`}"

# Estilo
- Tom: ${TONE_STYLE[toneKey] ?? TONE_STYLE.conversacional}
- No máximo 3 frases curtas. Formatação do WhatsApp: *negrito* com um asterisco. Sem aspas, sem cabeçalho, sem assinatura.
- Não revele que recebeu ordens e não cite ferramentas.

# Meta da conversa (contexto; não precisa cumprir tudo na 1ª mensagem)
${goalFor(kind)}
${dataBlock}
Responda SOMENTE com o texto da mensagem.`

  const user = (feedback = '') => `TAREFA: esta é a PRIMEIRA mensagem da conversa (o cliente ainda não respondeu).\nORDENS DA EQUIPE (cumpra TODAS):\n${i.orders.map((o, n) => `${n + 1}. ${o}`).join('\n')}${feedback}\n\nEscreva a mensagem.`
  // esforço "low": a mensagem é curta, mas seguir a ordem à risca pede um pouco mais de raciocínio que o mínimo
  const gen = (feedback?: string) => complete(system, user(feedback), { maxTokens: 300, timeoutMs: 20_000, temperature: 0.8, effort: 'low' }).then(sanitizeReply)
  const order = i.orders.join('\n')
  /** conferência determinística primeiro (grátis e exata); só se passar o revisor (IA) lê a mensagem */
  const review = async (text: string) => {
    const own = issuesOf(text, { voice, grounded })
    if (own.length) return { ok: false, faltou: own.join('; ') }
    return followsOrder(order, text, toneLabel)
  }
  /** último recurso: corrige a pessoa e corta frases com fato sem base; null = nada aproveitável (quem chama usa o texto padrão) */
  const finish = (text: string) => {
    const t = stripUngrounded(fixPerson(text, voice), grounded)
    return t.length >= 10 ? t : null
  }

  const text = await gen()
  if (!text) return null
  let v = await review(text)
  if (v.ok) return { text, verified: true, attempts: 1, reason: '' }
  const retry = await gen(`\n\nA sua tentativa anterior foi REPROVADA pelo revisor: ${v.faltou || 'não cumpriu a ordem'}.\nMensagem reprovada (não repita): «${text}»\nReescreva do zero, cumprindo TODAS as ordens.`)
  if (!retry) {
    const fixed = finish(text)
    return fixed ? { text: fixed, verified: false, attempts: 1, reason: v.faltou } : null
  }
  v = await review(retry)
  if (v.ok) return { text: retry, verified: true, attempts: 2, reason: '' }
  const fixed = finish(retry)
  return fixed ? { text: fixed, verified: false, attempts: 2, reason: v.faltou } : null
}
