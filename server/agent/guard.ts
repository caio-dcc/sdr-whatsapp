import { amountsIn } from '../payments'
import { digits, fold } from '../util'

/*
 * Barreiras determinísticas (sem IA) sobre a mensagem que o agente vai enviar:
 *  1. 1ª PESSOA: quem escreve é o agente. "Você está falando com {cliente}?" inverte os papéis (o certo é "Estou falando com…?").
 *  2. FATOS SEM BASE: valor (R$) e protocolo/processo só podem ser ditos se vierem da equipe, de um campo de cobrança, do cliente
 *     ou de uma ferramenta. Antes, o "Total" do negócio e o "Protocolo do Atendimento" do card viravam "pendência de R$ 1,00".
 */

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** frases: o ponto só encerra quando vem antes de espaço/fim (não quebra "R$ 1.500,00") */
const SENTENCE = /[^\n]+?(?:[.!?]+(?=\s|$)|$)/gm

/** o cliente é tratado por "você", "vc" ou "o senhor/a senhora" */
const CLIENT_SUBJECT = String.raw`(?:voc[êe]|vc|o\s+senhor|a\s+senhora|o\(a\)\s+senhor\(a\))`
const WRONG_ASKING = new RegExp(String.raw`\b${CLIENT_SUBJECT}\s+est[áa]\s+falando\s+com\b`, 'i')

export interface VoiceCtx {
  /** nome com que o agente se apresenta */
  agent: string
  /** primeiro nome do cliente */
  lead?: string | null
  company?: string
}

/**
 * Frases em que o agente inverte os papéis: "Você está falando com {cliente}?".
 * "Você está falando com o Vladmir, da DAP" (dizendo ao cliente quem atende) é correto e NÃO é apontado.
 */
export function personIssues(text: string, ctx: VoiceCtx): string[] {
  const agent = fold(ctx.agent.trim().split(/\s+/)[0] ?? '')
  const lead = fold((ctx.lead ?? '').trim().split(/\s+/)[0] ?? '')
  const company = fold(ctx.company ?? '')
  const out: string[] = []
  for (const m of text.matchAll(SENTENCE)) {
    const s = m[0].trim()
    if (!WRONG_ASKING.test(s)) continue
    const f = fold(s)
    const saysAgent = (agent && f.includes(agent)) || (company && f.includes(company))
    const saysLead = !!lead && f.includes(lead)
    // pergunta sobre o cliente (cita o nome dele) ou pergunta sem citar quem atende
    if (saysLead || (/\?\s*$/.test(s) && !saysAgent)) out.push(`“${s}” inverte os papéis: quem pergunta é VOCÊ. Escreva “Estou falando com…?”, em 1ª pessoa`)
  }
  // fala de si na 3ª pessoa ("O Vladmir está entrando em contato"), exceto na apresentação ("aqui é o Vladmir, ...")
  if (agent.length >= 3) {
    const third = new RegExp(String.raw`(?<!\b(?:e|sou|chamo|aqui\s+e|aqui\s+quem\s+fala\s+e)\s+(?:o\s+|a\s+)?)\b${esc(agent)}\s+(?:esta|vai|ira|entrou|quer|precisa|gostaria|pede|informa)\b`)
    if (third.test(fold(text))) out.push(`fala de si na 3ª pessoa (“${ctx.agent} está…”): use a 1ª pessoa (“estou”, “sou”, “quero”)`)
  }
  return out
}

/** último recurso (depois da reescrita): "você está falando com Chomps?" → "estou falando com Chomps?" */
export function fixPerson(text: string, ctx: VoiceCtx): string {
  const bad = new Set(personIssues(text, ctx).map((i) => i.slice(1, i.indexOf('”'))))
  if (!bad.size) return text
  return text.replace(SENTENCE, (raw) => {
    const s = raw.trim()
    if (!bad.has(s)) return raw
    return raw.replace(new RegExp(String.raw`\b${CLIENT_SUBJECT}\s+est[áa]\s+falando\s+com\b`, 'i'), (_m, off: number) => (off === raw.search(/\S/) ? 'Estou falando com' : 'estou falando com'))
  })
}

/* ------------------------------ fatos sem base ------------------------------ */

/** campo do card que descreve uma COBRANÇA (só estes valem como "a dívida"; "Total", "Valor" e "Protocolo" são do CRM) */
export const DEBT_FIELD = /d[ée]bito|d[íi]vida|pend[êe]ncia|devid[oa]|em aberto|vencid|parcela|boleto|cobran[çc]a|inadimpl|saldo devedor/i

/** protocolo, número de processo (CNJ) e valores em R$ citados no texto */
export function claimsIn(text: string): { kind: 'valor' | 'protocolo' | 'processo'; raw: string }[] {
  const out: { kind: 'valor' | 'protocolo' | 'processo'; raw: string }[] = []
  for (const m of text.matchAll(/R\$\s*\d[\d.]*(?:,\d{1,2})?/g)) out.push({ kind: 'valor', raw: m[0] })
  for (const m of text.matchAll(/protocolo\s*(?:n[º°o.]*\s*)?:?\s*([A-Za-z0-9][A-Za-z0-9-]{4,})/gi)) out.push({ kind: 'protocolo', raw: m[1] })
  // código solto, mesmo sem a palavra "protocolo" colada ("o protocolo que temos é XEHS8QPW"): maiúsculas e números misturados, 6+ caracteres
  for (const m of text.matchAll(/(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,14}/g)) if (!out.some((c) => c.kind === 'protocolo' && fold(c.raw) === fold(m[0]))) out.push({ kind: 'protocolo', raw: m[0] })
  for (const m of text.matchAll(/\b\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}\b/g)) out.push({ kind: 'processo', raw: m[0] })
  return out
}

/**
 * valores em dinheiro de um texto: com "R$", com vírgula/ponto decimal ou milhar, seguidos de "reais" ou logo depois de "valor/total/dívida/cobre…".
 * Um número solto NÃO vale ("1ª pessoa", "dia 19", "14:00" não autorizam "R$ 1,00").
 */
export function moneyIn(text: string): number[] {
  const out: number[] = []
  const take = (raw: string) => out.push(...amountsIn(raw))
  for (const re of [/R\$\s*\d[\d.]*(?:,\d{1,2})?/g, /\b\d{1,3}(?:\.\d{3})*,\d{1,2}\b/g, /\b\d+\.\d{2}\b/g, /\b\d{1,3}(?:\.\d{3})+\b/g, /\b\d[\d.]*(?:,\d{1,2})?\s*(?:reais|real|pila|conto)s?\b/gi]) for (const m of text.matchAll(re)) take(m[0])
  for (const m of text.matchAll(/(?:valor|cobr\w*|total|d[ií]vida|d[ée]bito|pend[êe]ncia|pag\w*|dev\w*)\W{0,3}(?:(?:de|do|da|em|uns|cerca de|é)\s+)?(\d[\d.]*(?:,\d{1,2})?)/gi)) take(m[1])
  return out
}

/** o que, na mensagem, NÃO aparece em `grounded` (texto com tudo o que o agente pode afirmar) */
export function ungroundedFacts(text: string, grounded: string): string[] {
  const claims = claimsIn(text)
  if (!claims.length) return []
  const amounts = moneyIn(grounded)
  const folded = fold(grounded)
  const dig = digits(grounded)
  const bad: string[] = []
  for (const c of claims) {
    if (c.kind === 'valor') {
      const n = amountsIn(c.raw)[0]
      if (n === undefined || !amounts.some((a) => Math.abs(a - n) < 0.01)) bad.push(c.raw.trim())
    } else if (c.kind === 'protocolo') {
      if (!folded.includes(fold(c.raw))) bad.push(`protocolo ${c.raw}`)
    } else if (!dig.includes(digits(c.raw))) bad.push(`processo ${c.raw}`)
  }
  return [...new Set(bad)]
}

/** motivos para reescrever (frases prontas para o redator/revisor) */
export function issuesOf(text: string, o: { voice: VoiceCtx; grounded: string }): string[] {
  const facts = ungroundedFacts(text, o.grounded)
  return [...personIssues(text, o.voice), ...(facts.length ? [`cita ${facts.join(', ')}, que NÃO consta nos dados da cobrança/instrução da equipe nem foi dito pelo cliente: é invenção. Não cite valor, protocolo ou processo que não esteja nos dados`] : [])]
}

/** remove da mensagem as frases com fato sem base; o que sobrar é enviado (vazio = quem chama usa o texto padrão) */
export function stripUngrounded(text: string, grounded: string): string {
  const bad = ungroundedFacts(text, grounded)
  if (!bad.length) return text
  const keep = (text.match(SENTENCE) ?? []).filter((s) => !ungroundedFacts(s, grounded).length)
  return keep.join('').replace(/[ \t]{2,}/g, ' ').trim()
}
