import { apiKeyFor } from './llm'

/*
 * Voz sintetizada (TTS) das respostas do agente, para acessibilidade: a mesma mensagem que iria escrita sai como áudio.
 * Usa a API de voz da OpenAI (chave em Configurações → Modelos de IA, ou OPENAI_API_KEY) e devolve ogg/opus,
 * o formato das mensagens de voz do WhatsApp.
 */

const MODEL = process.env.TTS_MODEL?.trim() || 'gpt-4o-mini-tts'
const VOICES = new Set(['nova', 'shimmer', 'coral', 'sage', 'alloy', 'onyx', 'echo', 'ash'])

export const ttsAvailable = () => !!apiKeyFor('openai')

/** texto pronto para falar: sem formatação do WhatsApp nem emojis */
export function speakable(text: string) {
  return text
    .replace(/[*_~`]+/g, '')
    .replace(/\p{Extended_Pictographic}|️|‍/gu, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '. ')
    .trim()
}

/** links não funcionam em voz: mensagens com link continuam saindo como texto */
export const canSpeak = (text: string) => !/https?:\/\/|www\./i.test(text) && speakable(text).length > 0 && text.length <= 3500

export async function synthesize(text: string, voice: string): Promise<Buffer> {
  const key = apiKeyFor('openai')
  if (!key) throw new Error('Para respostas em áudio, cadastre a chave da OpenAI em Configurações → Modelos de IA.')
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      voice: VOICES.has(voice) ? voice : 'nova',
      input: speakable(text),
      response_format: 'opus',
      instructions: 'Fale em português do Brasil, com naturalidade, calma e um tom acolhedor e profissional.',
    }),
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) {
    const body: any = await res.json().catch(() => null)
    throw new Error(body?.error?.message ?? `HTTP ${res.status}`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  if (!buf.length) throw new Error('A voz sintetizada veio vazia.')
  return buf
}
