import { complete, hasLlm } from '../agent/llm'
import { fold } from '../util'

/*
 * Avalia a resposta do cliente.
 *  yes      → confirmou ("sim", "sou eu"…)
 *  wrong    → não é a pessoa / número errado
 *  stop     → recusa, pede para parar ou resposta claramente negativa (o SDR não escreve mais)
 *  neutral  → qualquer outra coisa (segue a conversa)
 */
export type Reply = 'yes' | 'wrong' | 'stop' | 'neutral'

const norm = (t: string) => ` ${fold(t).replace(/[^a-z0-9]+/g, ' ').trim()} `

const WRONG = [/ numero errado /, / engano /, / nao sou (ele|ela|o|a) /, / nao e (ele|ela|comigo|esse numero) /, / nao conheco /, / pessoa errada /, / errou o numero /, / nao tem ninguem com esse nome /, / aqui nao e /]
const STOP = [
  / pare /, / parar /, / para de /, / nao (me )?(envie|mande|chame|ligue|procure|incomode|perturbe|escreva) /, / nao quero /, / nao tenho interesse /, / sem interesse /, / nao me interessa /, / nao preciso /,
  / (me )?(tire|remova|exclua|retire) (meu|o meu|o) /, / descadastr /, / sair da lista /, / spam /, / vou (bloquear|denunciar) /, / bloque(ei|ar|io) /, / denunci /, / deixa pra la /, / nao obrigad[oa] /, / chega /, / me deixe em paz /,
]
const YES = [/^ (sim|s|ss|simm|isso|isso mesmo|sou eu|sou|eu mesmo|eu mesma|correto|exato|exatamente|positivo|claro|com certeza|uhum|aham|pode sim|pode falar|pode ser|e sim|e eu|sim senhor|sim senhora|ok|certo|fala) /]
const NO = [/^ (nao|n|nn|nao senhor|nao senhora|negativo|nunca|de jeito nenhum) /]

const hit = (res: RegExp[], t: string) => res.some((r) => r.test(t))

/** só regras; null = indeciso */
export function ruleReply(text: string, stage: 'confirming' | 'engaged' | 'closing'): Reply | null {
  const t = norm(text)
  if (hit(WRONG, t)) return 'wrong'
  if (hit(STOP, t)) return 'stop'
  const words = t.trim().split(/\s+/).length
  if (stage === 'confirming') {
    if (hit(NO, t) && words <= 4) return 'wrong' // "Não" à pergunta "o senhor é fulano?"
    if (hit(YES, t) && words <= 6) return 'yes'
    return null
  }
  if (hit(NO, t) && words <= 3) return 'stop' // "não" seco: resposta negativa
  if (hit(YES, t) && words <= 3) return 'yes'
  return null
}

/** regras primeiro; se indeciso e houver IA, pergunta ao modelo (barato, temperatura 0) */
export async function classifyReply(text: string, stage: 'confirming' | 'engaged' | 'closing', lastAgentText = ''): Promise<Reply> {
  const byRule = ruleReply(text, stage)
  if (byRule) return byRule
  if (!hasLlm() || !/\b(n[aã]o|nunca|nem|jamais)\b/i.test(text) && stage !== 'confirming') return 'neutral'
  try {
    const out = (
      await complete(
        'Você classifica a resposta de um cliente a uma mensagem de WhatsApp de prospecção. Responda com UMA palavra: "sim" (confirmou/concordou), "errado" (diz que não é a pessoa ou o número está errado), "negativo" (recusa, desinteresse, pede para parar ou é uma resposta claramente negativa) ou "neutro" (qualquer outra coisa: dúvida, pergunta, conversa normal). Na dúvida entre negativo e neutro, escolha neutro.',
        `Última mensagem nossa: ${lastAgentText || '(nenhuma)'}\nResposta do cliente: ${text}`,
        { maxTokens: 8 },
      )
    ).toLowerCase()
    if (out.startsWith('sim')) return 'yes'
    if (out.startsWith('err')) return 'wrong'
    if (out.startsWith('neg')) return 'stop'
  } catch {
    /* sem IA: segue como neutro */
  }
  return 'neutral'
}
