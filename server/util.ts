import { randomBytes, randomUUID } from 'node:crypto'

export const uid = () => randomUUID().replace(/-/g, '').slice(0, 16)
export const token = (n = 24) => randomBytes(n).toString('base64url')
export const now = () => Date.now()
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
export const rand = (min: number, max: number) => min + Math.random() * Math.max(0, max - min)
export const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '')

/** sem acentos, minúsculas */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** serializa tarefas por chave (uma conversa por vez) */
export function keyedQueue() {
  const tails = new Map<string, Promise<unknown>>()
  return <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = tails.get(key) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(fn)
    tails.set(key, next)
    void next.finally(() => tails.get(key) === next && tails.delete(key)).catch(() => undefined)
    return next
  }
}

/** telefone brasileiro → somente dígitos com DDI 55 (aceita 10/11 dígitos sem DDI) */
export function normalizePhone(raw: unknown): string | null {
  let d = digits(raw)
  if (!d) return null
  d = d.replace(/^0+/, '')
  if (d.length === 10 || d.length === 11) d = `55${d}`
  return d.length >= 12 && d.length <= 15 ? d : null
}

/** CPF válido (dígitos verificadores) → 11 dígitos, ou null */
export function validCpf(raw: unknown): string | null {
  const c = digits(raw)
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return null
  const calc = (len: number) => {
    let sum = 0
    for (let i = 0; i < len; i++) sum += Number(c[i]) * (len + 1 - i)
    const r = (sum * 10) % 11
    return r === 10 ? 0 : r
  }
  return calc(9) === Number(c[9]) && calc(10) === Number(c[10]) ? c : null
}

/** acha CPFs válidos dentro de um texto livre (com ou sem pontuação) */
export function findCpfs(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g)) {
    const v = validCpf(m[0])
    if (v) out.add(v)
  }
  return [...out]
}

export const fmtCpf = (c: string) => c.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
