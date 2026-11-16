import { ChatAnthropic } from '@langchain/anthropic'
import { ChatGoogleGenerativeAI } from '@langchain/google-genai'
import { ChatOpenAI } from '@langchain/openai'
import { HumanMessage, SystemMessage, type AIMessage } from '@langchain/core/messages'
import type { Provider } from '@shared/types'
import type { ZodType } from 'zod'
import { getSecret, llmSettings } from '../repo'

const ENV_KEYS: Record<Provider, string> = { openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' }

/** a chave da interface vale mais que a do ambiente */
export const apiKeyFor = (p: Provider) => getSecret(`llm:${p}`) || process.env[ENV_KEYS[p]] || ''

/** modelos de raciocínio não aceitam temperature */
const reasoning = (model: string) => /^(o\d|gpt-5)/.test(model)

export function createModel(o: { temperature?: number; maxTokens?: number; timeoutMs?: number; provider?: Provider; effort?: 'minimal' | 'low' } = {}) {
  const s = llmSettings()
  const provider = o.provider ?? s.provider
  const model = s.models[provider]
  const apiKey = apiKeyFor(provider)
  if (!apiKey) throw new Error(`Sem chave de API para ${provider}. Cadastre em Configurações → Modelos de IA.`)
  const temperature = o.temperature ?? 0.4
  const maxTokens = o.maxTokens ?? 600
  const timeout = o.timeoutMs ?? 40_000
  // modelos de raciocínio (gpt-5, o-series) "pensam" por muito tempo por padrão: aqui o esforço é o mínimo, pois a conversa é curta e precisa de resposta rápida
  if (provider === 'openai') return new ChatOpenAI({ model, apiKey, maxRetries: 1, timeout, ...(reasoning(model) ? { reasoning: { effort: /^gpt-5/.test(model) ? (o.effort ?? 'minimal') : 'low' } } : { temperature, maxTokens }) })
  if (provider === 'anthropic') return new ChatAnthropic({ model, apiKey, maxRetries: 1, temperature, maxTokens: Math.max(maxTokens, 256) })
  return new ChatGoogleGenerativeAI({ model, apiKey, maxRetries: 1, temperature, maxOutputTokens: Math.max(maxTokens, 256) })
}

export const hasLlm = () => !!apiKeyFor(llmSettings().provider)

/** texto de uma resposta (Anthropic/Gemini podem devolver blocos em vez de string) */
export function textOf(content: AIMessage['content']): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((p) => (typeof p === 'string' ? p : p && typeof p === 'object' && 'text' in p && typeof (p as { text: unknown }).text === 'string' ? (p as { text: string }).text : ''))
    .join('')
}

/* ------------------------------ confiabilidade: limite de concorrência e provedor reserva ------------------------------ */

/** no máximo N chamadas à IA ao mesmo tempo (rajadas de leads/mensagens não estouram o limite do provedor) */
const MAX_CONCURRENT = 6
let active = 0
const waiters: (() => void)[] = []
export async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_CONCURRENT) await new Promise<void>((r) => waiters.push(r))
  active++
  try {
    return await fn()
  } finally {
    active--
    waiters.shift()?.()
  }
}

/** outros provedores com chave cadastrada: se o principal falhar (cota, limite, instabilidade), a chamada tenta o próximo */
export const fallbackProviders = (): Provider[] => (['openai', 'anthropic', 'gemini'] as Provider[]).filter((p) => p !== llmSettings().provider && !!apiKeyFor(p))

/** monta o modelo principal e, se houver, os de reserva (LangChain withFallbacks); `wrap` aplica algo a cada um (bindTools, structured output) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function modelWithFallbacks(o: Parameters<typeof createModel>[0], wrap: (m: any) => any = (m) => m): any {
  const primary = wrap(createModel(o))
  const extras = fallbackProviders().flatMap((provider) => {
    try {
      return [wrap(createModel({ ...o, provider }))]
    } catch {
      return []
    }
  })
  return extras.length ? primary.withFallbacks({ fallbacks: extras }) : primary
}

/** chamada simples (classificação, resumo, abertura): sem ferramentas. `temperature` > 0 varia o texto (aberturas não ficam idênticas) */
export async function complete(system: string, user: string, o: { maxTokens?: number; timeoutMs?: number; temperature?: number; effort?: 'minimal' | 'low' } = {}) {
  const ms = o.timeoutMs ?? 25_000
  const model = modelWithFallbacks({ temperature: o.temperature ?? 0, maxTokens: o.maxTokens ?? 200, timeoutMs: ms, effort: o.effort })
  const res = await slot(() => model.invoke([new SystemMessage(system), new HumanMessage(user)], { signal: AbortSignal.timeout(ms) }))
  return textOf((res as AIMessage).content).trim()
}

/**
 * Saída estruturada (LangChain withStructuredOutput + zod): o modelo devolve o objeto no formato do schema, sem "parsear" texto.
 * Devolve null se o provedor/modelo não suportar ou falhar; quem chama usa o plano B.
 */
export async function completeStructured<T>(schema: ZodType<T>, system: string, user: string, o: { maxTokens?: number; timeoutMs?: number } = {}): Promise<T | null> {
  const ms = o.timeoutMs ?? 25_000
  try {
    const model = modelWithFallbacks({ temperature: 0, maxTokens: o.maxTokens ?? 300, timeoutMs: ms }, (m) => m.withStructuredOutput(schema, { name: 'resultado' }))
    const out = await slot(() => model.invoke([new SystemMessage(system), new HumanMessage(user)], { signal: AbortSignal.timeout(ms) }))
    const parsed = schema.safeParse(out)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function friendlyError(e: unknown) {
  const msg = String((e as Error)?.message ?? e)
  if (/Sem chave/.test(msg)) return msg
  if (/API key|API_KEY|incorrect api key|invalid_api_key|authentication|401|403|permission/i.test(msg)) return 'Chave de API inválida ou sem permissão. Confira em Configurações → Modelos de IA.'
  if (/insufficient_quota|exceeded your current quota|billing|credit balance/i.test(msg)) return 'A conta do provedor de IA está sem crédito ou cota.'
  if (/429|quota|rate.?limit|RESOURCE_EXHAUSTED|overloaded/i.test(msg)) return 'Limite de uso da API de IA atingido. Tente de novo em instantes.'
  if (/not found|404|does not exist|model_not_found/i.test(msg)) return 'Modelo de IA não encontrado ou sem acesso. Escolha outro modelo.'
  if (/timeout|timed out|abort/i.test(msg)) return 'O modelo de IA demorou demais para responder.'
  return `Erro da IA: ${msg.slice(0, 300)}`
}

/** lista os modelos de chat disponíveis na conta do provedor */
const versionOf = (id: string) => Number(id.match(/(\d+(?:\.\d+)?)/)?.[1] ?? 0)
const byNewest = (a: string, b: string) => versionOf(b) - versionOf(a) || a.localeCompare(b)
export async function listModels(provider: Provider): Promise<string[]> {
  const key = apiKeyFor(provider)
  if (!key) throw new Error('Cadastre a chave deste provedor primeiro.')
  const bad = (status: number, body: any) => new Error([400, 401, 403].includes(status) ? 'Chave inválida ou sem acesso à API.' : (body?.error?.message ?? `HTTP ${status}`))
  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) })
    const body: any = await res.json().catch(() => null)
    if (!res.ok) throw bad(res.status, body)
    const notChat = /image|dall-e|tts|whisper|transcribe|embedding|moderation|realtime|audio|search|instruct|davinci|babbage|computer-use|codex|sora|deep-research/i
    return (body.data as { id: string }[]).map((m) => m.id).filter((id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !notChat.test(id)).sort(byNewest)
  }
  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/models?limit=100', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(20_000) })
    const body: any = await res.json().catch(() => null)
    if (!res.ok) throw bad(res.status, body)
    return (body.data as { id: string }[]).map((m) => m.id)
  }
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(20_000) })
  const body: any = await res.json().catch(() => null)
  if (!res.ok) throw bad(res.status, body)
  return ((body.models ?? []) as any[])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent') && !/image|tts|embedding|aqa|imagen|veo|audio|live|native|robotics|computer-use|lyria|learnlm/i.test(m.name))
    .map((m) => String(m.name).replace(/^models\//, ''))
    .sort(byNewest)
}
