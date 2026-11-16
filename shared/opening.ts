/*
 * Abertura padrão (1ª mensagem) e seus dados. Os dados vêm de 3 fontes, nesta ordem:
 *  1. formulário da prospecção manual (manual.vars)
 *  2. card importado do Bitrix (campos com esses nomes)
 *  3. webhook de saída do Bitrix (campos extras que vierem junto com número e nome)
 */

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

export type OpeningKey = 'empresa' | 'audiencia' | 'responsavel'

/** nomes de campo aceitos (sem acento/maiúscula); os genéricos só casam por igualdade */
const FIELDS: Record<OpeningKey, { exact: string[]; contains: string[] }> = {
  empresa: { exact: ['empresa do processo', 'empresa reclamada', 'reclamada', 'empresa do cliente', 'razao social', 'nome da empresa', 'empresa', 'company_title'], contains: ['reclamada', 'razao social'] },
  audiencia: { exact: ['data da audiencia', 'data audiencia', 'data de audiencia', 'audiencia'], contains: ['audiencia'] },
  responsavel: { exact: ['advogado responsavel', 'advogada responsavel', 'advogado(a) responsavel', 'responsavel juridico', 'advogado', 'advogada'], contains: ['advogado responsavel', 'advogada responsavel'] },
}

export function pickField(source: Record<string, unknown>, key: OpeningKey): string {
  const entries = Object.entries(source)
    .filter(([, v]) => typeof v === 'string' && v.trim())
    .map(([k, v]) => [fold(k), String(v).trim()] as const)
  const f = FIELDS[key]
  for (const name of f.exact) {
    const hit = entries.find(([k]) => k === name)
    if (hit) return hit[1]
  }
  return entries.find(([k]) => f.contains.some((c) => k.includes(c)))?.[1] ?? ''
}

/** "2026-11-19", "19/11/2026 14:00" → "19/11" (ou com o ano, se não for o atual); outro texto passa como veio */
export function formatDay(raw: string, now = new Date()): string {
  const t = raw.trim()
  let d: number, m: number, y: number
  let r = /^(\d{4})-(\d{2})-(\d{2})/.exec(t)
  if (r) [y, m, d] = [+r[1], +r[2], +r[3]]
  else if ((r = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/.exec(t))) [d, m, y] = [+r[1], +r[2], r[3] ? (+r[3] < 100 ? 2000 + +r[3] : +r[3]) : now.getFullYear()]
  else return t
  const dd = String(d).padStart(2, '0')
  const mm = String(m).padStart(2, '0')
  return y === now.getFullYear() ? `${dd}/${mm}` : `${dd}/${mm}/${y}`
}

/** Bom dia / Boa tarde / Boa noite, pelo horário de Brasília */
export function greeting(now = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(now)) % 24
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
}

/** palpite pelo primeiro nome: 'f' | 'm' | null (sem certeza). Nomes terminados em "a" costumam ser femininos. */
export function guessGender(first: string | null): 'f' | 'm' | null {
  const n = fold(first ?? '')
  if (!n) return null
  if (['luca', 'joshua', 'jonas', 'elias', 'matias', 'tomas', 'lucas', 'nicolas'].includes(n)) return 'm'
  if (/a$/.test(n) || ['beatriz', 'raquel', 'ester', 'isabel', 'miriam', 'ruth', 'carmen', 'iris'].includes(n)) return 'f'
  if (/[oiuel]$|s$|r$|n$/.test(n)) return 'm'
  return null
}

export interface OpeningData {
  saudacao: string
  nome: string | null
  agente: string
  escritorio: string
  empresa: string
  audiencia: string
  responsavel: string
  agenteGenero: 'f' | 'm' | null
  clienteGenero: 'f' | 'm' | null
}

/**
 * Padrão de abertura (2 mensagens, como na conversa de referência):
 *  "Boa tarde, Andrea. Sou advogada do escritório X (Dr. Y)."
 *  "Verifiquei que tem um processo contra a empresa Z, com audiência marcada para o dia 19/11. A senhora já tem conhecimento?"
 * Só existe quando há dado do processo (empresa ou data): sem isso nada é afirmado, devolve null.
 */
export function defaultOpeningParts(d: OpeningData): string[] | null {
  if (!d.empresa && !d.audiencia) return null
  const adv = d.agenteGenero === 'm' ? 'advogado' : d.agenteGenero === 'f' ? 'advogada' : 'advogado(a)'
  const treat = d.clienteGenero === 'f' ? 'A senhora' : d.clienteGenero === 'm' ? 'O senhor' : 'O(a) senhor(a)'
  const p1 = `${d.saudacao}${d.nome ? `, ${d.nome}` : ''}. Sou ${adv}${d.escritorio ? ` do escritório ${d.escritorio}` : ''}${d.responsavel ? ` (${d.responsavel})` : ''}.`
  const p2 = `Verifiquei que tem um processo contra ${d.empresa ? `a empresa ${d.empresa}` : 'sua empresa'}${d.audiencia ? `, com audiência marcada para o dia ${d.audiencia}` : ''}. ${treat} já tem conhecimento?`
  return [p1, p2]
}

const HONORIFIC = /^(sr|sra|srta|senhor|senhora|dr|dra|doutor|doutora|prof|profa|dona|seu)\.?$/i
/** primeiro nome de verdade: pula o tratamento ("Senhor Caio" → "Caio") */
export const firstNameOf = (n: string | null | undefined) => (n ? (n.trim().split(/\s+/).find((w) => !HONORIFIC.test(w)) ?? null) : null)
