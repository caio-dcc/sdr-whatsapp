import { z } from 'zod'
import { completeStructured } from './llm'

/*
 * Revisor (LangChain, saída estruturada): confere se a mensagem escrita pela IA CUMPRE a ordem da equipe antes de ela ir ao cliente.
 * Modelos pequenos às vezes ignoram a ordem, copiam o modelo de confirmação ou devolvem a ordem ao pé da letra; aqui isso é pego e
 * a mensagem é reescrita uma vez, com o motivo da reprovação.
 */

const VERDICT = z.object({
  cumpriu: z.boolean().describe('true só se TODOS os pontos da ordem aparecem na mensagem, com outras palavras'),
  faltou: z.string().describe('o que não foi cumprido, em uma frase curta; vazio se cumpriu'),
})

const SYSTEM = `Você é um revisor. Recebe a ORDEM que a equipe deu a um SDR e a MENSAGEM que o SDR escreveu ao cliente.
Diga se a mensagem cumpre TODOS os pontos da ordem (inclusive o que a ordem pede para afirmar ou o nome/papel que pede para usar) e se o tom combina com o pedido.
Aceitável: cumprir a ordem com outras palavras. NÃO aceitável: ignorar um ponto da ordem; copiar a ordem ao pé da letra; usar verbos de comando da ordem ("apresente-se", "diga que…") como se fossem texto para o cliente; citar que recebeu uma ordem.
Não avalie nada além disso.`

/** { ok: true } também quando o revisor não está disponível (a mensagem segue sem a conferência) */
export async function followsOrder(order: string, message: string, tone?: string): Promise<{ ok: boolean; faltou: string }> {
  if (!order.trim() || !message.trim()) return { ok: true, faltou: '' }
  const v = await completeStructured(VERDICT, SYSTEM, `ORDEM:\n${order}\n\n${tone ? `TOM PEDIDO: ${tone}\n\n` : ''}MENSAGEM:\n${message}`, { maxTokens: 120, timeoutMs: 15_000 })
  return v ? { ok: v.cumpriu, faltou: v.faltou.trim() } : { ok: true, faltou: '' }
}
