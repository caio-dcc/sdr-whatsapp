import { z } from 'zod'
import { complete, completeStructured, hasLlm } from '../agent/llm'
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

const WRONG = [/ numero errado /, / engano /, / nao sou (ele|ela|o|a) /, / nao e (ele|ela|comigo|esse numero) /, / nao conheco (o|a|essa|esse|ninguem) /, / pessoa errada /, / errou o numero /, / nao tem ninguem com esse nome /, / aqui nao e /]
/** pedido EXPLÍCITO de parar (e ameaça de bloqueio/denúncia): obedece já, sem consultar a IA */
const HARD_STOP = [
  / pare /, / parar /, / para de /, / nao (me )?(envie|mande|chame|ligue|procure|incomode|perturbe|escreva) /,
  / (me )?(tire|remova|exclua|retire) (meu|o meu|o) /, / descadastr /, / sair da lista /, / spam /, / vou (bloquear|denunciar) /, / bloque(ei|ar|io) /, / denunci /, / me deixe em paz /, / chega /,
]
/** recusas que dependem do contexto ("não quero perder esse dinheiro, me explica"): a IA julga antes de encerrar */
const SOFT_STOP = [/ nao quero /, / nao tenho interesse /, / sem interesse /, / nao me interessa /, / nao preciso /, / deixa pra la /, / nao obrigad[oa] /]
/** confusão, não recusa: "não entendi", "que Karen?", "quem é você?", "não sei" */
const CONFUSED = [/ nao (estou |to )?(entend|compreend)/, / nao (sei|lembro|sabia) /, / quem (e|eh|ta|esta|fala|voce|vc|sao) /, / que [a-z]+ /, / como assim /, / nao (conheco|conhecia) (voce|vcs|voces|vc|a empresa|essa empresa|a premium) /, / do que (se trata|e isso|voce fala|vc fala) /, / o que (e|eh|voce quer|vc quer|seria) /, / por que /, / porque /, / de onde /]
const YES = [/^ (sim|s|ss|simm|isso|isso mesmo|sou eu|sou|eu mesmo|eu mesma|correto|exato|exatamente|positivo|claro|com certeza|uhum|aham|pode sim|pode falar|pode ser|e sim|e eu|sim senhor|sim senhora|ok|certo|fala) /]
const NO = [/^ (nao|n|nn|nao senhor|nao senhora|negativo|nunca|de jeito nenhum) /]

const hit = (res: RegExp[], t: string) => res.some((r) => r.test(t))

/** só regras; null = indeciso */
export function ruleReply(text: string, stage: 'confirming' | 'engaged' | 'closing'): Reply | null {
  const t = norm(text)
  if (hit(HARD_STOP, t)) return 'stop'
  if (hit(WRONG, t)) return 'wrong'
  if (hit(SOFT_STOP, t)) return 'stop'
  if (hit(CONFUSED, t)) return null // dúvida: o agente explica, não encerra
  const words = t.trim().split(/\s+/).length
  if (stage === 'confirming') {
    if (hit(NO, t) && words <= 4) return 'wrong' // "Não" à pergunta "o senhor é fulano?"
    if (hit(YES, t) && words <= 6) return 'yes'
    return null
  }
  if (hit(NO, t) && words <= 1) return 'stop' // só "não", seco; "não entendi…", "não sei…" não encerram
  if (hit(YES, t) && words <= 3) return 'yes'
  return null
}

const REPLY_SCHEMA = z.object({ resposta: z.enum(['sim', 'errado', 'negativo', 'neutro']) })
const REPLY_SYSTEM = `Você julga, PELO CONTEXTO, a última resposta de um cliente numa prospecção por WhatsApp. Escolha uma:
- "sim": o cliente concordou de verdade com o que foi PERGUNTADO na nossa última mensagem (não vale um "sim" solto que responde a outra coisa).
- "errado": diz que não é a pessoa ou que o número está errado.
- "negativo": recusa FIRME e informada: sabe do que se trata e não quer, pede para parar ou demonstra desinteresse claro.
- "neutro": todo o resto, em especial dúvida ou confusão ("não entendi", "que Karen?", "quem é você?", "não estou entendendo", "não sei", "não lembro", "como assim?"), "não" que nega só um detalhe, pedido para falar depois ("agora não posso", "me chama amanhã"), pergunta, objeção que ainda dá para contornar ou resposta ambígua.
Um "não" NÃO é recusa só por ser "não": veja o que foi perguntado. Um "não" a "você tem interesse?" logo na primeira resposta, sem o cliente ter entendido quem somos, é neutro até explicarmos; só é negativo se ele já entendeu. Na dúvida entre negativo e neutro, ou entre sim e neutro, escolha neutro.`
const FROM_WORD: Record<string, Reply> = { sim: 'yes', errado: 'wrong', negativo: 'stop', neutro: 'neutral' }

async function askModel(text: string, context: string): Promise<Reply | null> {
  const user = `Conversa recente (mais antiga primeiro):\n${context || '(sem histórico)'}\n\nResposta do cliente a julgar: ${text}`
  // 1º: saída estruturada (LangChain + zod); 2º: uma palavra em texto
  const st = await completeStructured(REPLY_SCHEMA, REPLY_SYSTEM, user, { maxTokens: 40 })
  if (st) return FROM_WORD[st.resposta]
  const out = (await complete(REPLY_SYSTEM + ' Responda com UMA palavra.', user, { maxTokens: 8 })).toLowerCase()
  if (out.startsWith('sim')) return 'yes'
  if (out.startsWith('err')) return 'wrong'
  if (out.startsWith('neg')) return 'stop'
  if (out.startsWith('neu')) return 'neutral'
  return null
}

/** "SDR: …/Cliente: …" das últimas mensagens, para a IA julgar a resposta no contexto */
export const contextOf = (msgs: { who: 'agent' | 'lead'; text: string }[], n = 8) =>
  msgs
    .filter((m) => m.text)
    .slice(-n)
    .map((m) => `${m.who === 'lead' ? 'Cliente' : 'SDR'}: ${m.text.replace(/\s+/g, ' ').slice(0, 300)}`)
    .join('\n')

/**
 * Pedido explícito de parar encerra na hora. Qualquer outra recusa, "número errado" ou "sim" que mude o rumo da conversa
 * (encerrar e agendar não têm volta) é julgada pela IA com o contexto: "não entendi" não é recusa, "sim" solto não é aceite.
 * `context` = últimas mensagens (veja contextOf). Sem IA, valem só as regras (que já não encerram "não entendi…").
 */
export async function classifyReply(text: string, stage: 'confirming' | 'engaged' | 'closing', context = ''): Promise<Reply> {
  const byRule = ruleReply(text, stage)
  if (byRule === 'stop' && hit(HARD_STOP, norm(text))) return 'stop'
  if (!hasLlm()) return byRule ?? 'neutral'
  // regra indecisa e sem "não": nada a julgar (exceto na confirmação de identidade)
  if (!byRule && !/\b(n[aã]o|nunca|nem|jamais)\b/i.test(text) && stage !== 'confirming') return 'neutral'
  // "sim" por regra na confirmação de identidade é seguro e frequente; no fechamento de contrato a IA confirma
  if (byRule === 'yes' && stage !== 'closing') return byRule
  try {
    return (await askModel(text, context)) ?? byRule ?? 'neutral'
  } catch {
    return byRule ?? 'neutral'
  }
}
