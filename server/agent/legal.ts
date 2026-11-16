import { getSecret, legalSettings, logEvent } from '../repo'
import { digits, errMsg, fmtCpf, validCpf } from '../util'

/*
 * Busca de processos pelo CPF do cliente.
 *  1) DJEN (comunicaapi.pje.jus.br): pesquisa no texto das comunicações; só vale o item cujo texto realmente contém o CPF.
 *  2) Datajud (CNJ): a API pública não indexa CPF; é usada para detalhar (classe, órgão, última movimentação) cada
 *     número de processo achado.
 *  3) Provedor privado (opcional, ex.: Infosimples): consulta por CPF e devolve processos; resposta lida de forma tolerante.
 * Nada aqui é confidencial de OUTRO cliente: só se consulta o CPF informado na própria conversa (ver tools.ts).
 */

export interface ProcessHit {
  numero: string // com máscara CNJ
  tribunal: string | null
  classe: string | null
  orgao: string | null
  assuntos: string[]
  ultimaMovimentacao: string | null
  ultimaData: string | null
  fontes: string[]
}

export interface LegalResult {
  hits: ProcessHit[]
  notes: string[]
}

const CNJ_RE = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/g
const mask = (n: string) => {
  const d = digits(n)
  return d.length === 20 ? `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}` : n
}

async function getJson(url: string, init: RequestInit = {}, ms = 25_000): Promise<any> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(ms), headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0', ...init.headers } })
  const text = await res.text()
  let body: any = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return body
}

/* ------------------------------ DJEN ------------------------------ */

async function djen(cpf: string, notes: string[]): Promise<Map<string, ProcessHit>> {
  const found = new Map<string, ProcessHit>()
  const variants = [fmtCpf(cpf), cpf]
  let total = 0
  for (const v of variants) {
    try {
      const j = await getJson(`https://comunicaapi.pje.jus.br/api/v1/comunicacao?texto=${encodeURIComponent(v)}&itensPorPagina=50`)
      const items: any[] = Array.isArray(j?.items) ? j.items : []
      total += items.length
      for (const it of items) {
        // a busca é textual e frouxa: confirma que o CPF está mesmo no texto antes de aceitar
        const body = digits(`${it.texto ?? ''} ${JSON.stringify(it.destinatarios ?? '')}`)
        if (!body.includes(cpf)) continue
        const numero = mask(String(it.numeroprocessocommascara ?? it.numero_processo ?? ''))
        if (!CNJ_RE.test(numero)) continue
        CNJ_RE.lastIndex = 0
        const cur = found.get(digits(numero)) ?? { numero, tribunal: null, classe: null, orgao: null, assuntos: [], ultimaMovimentacao: null, ultimaData: null, fontes: ['DJEN'] }
        cur.tribunal ??= it.siglaTribunal ?? null
        cur.classe ??= it.nomeClasse ?? null
        cur.orgao ??= it.nomeOrgao ?? null
        const data = String(it.data_disponibilizacao ?? '')
        if (data && (!cur.ultimaData || data > cur.ultimaData)) {
          cur.ultimaData = data
          cur.ultimaMovimentacao = [it.tipoComunicacao, it.tipoDocumento].filter(Boolean).join(' · ') || null
        }
        found.set(digits(numero), cur)
      }
    } catch (e) {
      notes.push(`DJEN indisponível (${errMsg(e)}).`)
      break
    }
  }
  if (total > 0 && !found.size) notes.push('DJEN: houve resultados textuais, mas nenhum continha esse CPF (o DJEN costuma ocultar documentos das partes).')
  return found
}

/* ------------------------------ Datajud ------------------------------ */

const ESTADUAIS = ['', 'tjac', 'tjal', 'tjap', 'tjam', 'tjba', 'tjce', 'tjdft', 'tjes', 'tjgo', 'tjma', 'tjmt', 'tjms', 'tjmg', 'tjpa', 'tjpb', 'tjpr', 'tjpe', 'tjpi', 'tjrj', 'tjrn', 'tjrs', 'tjro', 'tjrr', 'tjsc', 'tjse', 'tjsp', 'tjto']

/** alias do Datajud a partir do número CNJ (campos J e TR) */
export function datajudAlias(numero: string): string | null {
  const d = digits(numero)
  if (d.length !== 20) return null
  const j = d[13]
  const tr = Number(d.slice(14, 16))
  if (j === '8') return ESTADUAIS[tr] ? `tj${ESTADUAIS[tr].slice(2)}` : null
  if (j === '4' && tr >= 1 && tr <= 6) return `trf${tr}`
  if (j === '5' && tr >= 1 && tr <= 24) return `trt${tr}`
  return null
}

async function datajud(numero: string, key: string): Promise<Partial<ProcessHit> | null> {
  const alias = datajudAlias(numero)
  if (!alias) return null
  const j = await getJson(`https://api-publica.datajud.cnj.jus.br/api_publica_${alias}/_search`, {
    method: 'POST',
    headers: { Authorization: `APIKey ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ size: 1, query: { match: { numeroProcesso: digits(numero) } } }),
  }, 30_000)
  const src = j?.hits?.hits?.[0]?._source
  if (!src) return null
  const movs: any[] = Array.isArray(src.movimentos) ? [...src.movimentos].sort((a, b) => String(b.dataHora).localeCompare(String(a.dataHora))) : []
  return {
    tribunal: src.tribunal ?? null,
    classe: src.classe?.nome ?? null,
    orgao: src.orgaoJulgador?.nome ?? null,
    assuntos: (Array.isArray(src.assuntos) ? src.assuntos : []).map((a: any) => a?.nome).filter(Boolean).slice(0, 3),
    ultimaMovimentacao: movs[0]?.nome ?? null,
    ultimaData: movs[0]?.dataHora ? String(movs[0].dataHora).slice(0, 10) : null,
  }
}

/* ------------------------------ provedor privado por CPF ------------------------------ */

/** lê a resposta de qualquer formato: junta todo candidato (raiz, objetos aninhados, itens de lista, texto) e casa por dígitos */
function harvest(node: unknown, out: Map<string, Partial<ProcessHit>>, depth = 0) {
  if (depth > 6 || node == null) return
  if (typeof node === 'string') {
    for (const m of node.matchAll(CNJ_RE)) if (!out.has(digits(m[0]))) out.set(digits(m[0]), { numero: m[0] })
    for (const m of node.matchAll(/\b\d{20}\b/g)) if (!out.has(m[0])) out.set(m[0], { numero: mask(m[0]) })
    return
  }
  if (Array.isArray(node)) return void node.forEach((n) => harvest(n, out, depth + 1))
  if (typeof node === 'object') {
    const o = node as Record<string, unknown>
    const num = o.numero_processo ?? o.numero_cnj ?? o.processo ?? o.numero
    if (typeof num === 'string' && digits(num).length === 20) {
      const k = digits(num)
      const cur = out.get(k) ?? { numero: mask(num) }
      cur.classe ??= (o.classe_processual ?? o.classe ?? null) as string | null
      cur.tribunal ??= (o.tribunal ?? o.sigla_tribunal ?? null) as string | null
      cur.orgao ??= (o.orgao_julgador ?? o.orgao ?? o.vara ?? null) as string | null
      out.set(k, cur)
    }
    for (const v of Object.values(o)) harvest(v, out, depth + 1)
  }
}

async function privateLookup(cpf: string, notes: string[]): Promise<Map<string, ProcessHit>> {
  const out = new Map<string, ProcessHit>()
  const cfg = legalSettings()
  const base = (cfg.cpfLookupUrl || process.env.CPF_LOOKUP_URL || '').trim()
  if (!base) return out
  const tok = getSecret('legal:cpfToken') || process.env.CPF_LOOKUP_TOKEN || ''
  try {
    const u = new URL(base.replace('{cpf}', cpf))
    if (!base.includes('{cpf}')) u.searchParams.set('cpf', cpf)
    if (tok && !u.searchParams.has('token')) u.searchParams.set('token', tok)
    const body = await getJson(u.toString(), {}, 60_000)
    const raw = new Map<string, Partial<ProcessHit>>()
    harvest(body, raw)
    for (const [k, v] of raw) out.set(k, { numero: v.numero ?? mask(k), tribunal: v.tribunal ?? null, classe: v.classe ?? null, orgao: v.orgao ?? null, assuntos: [], ultimaMovimentacao: null, ultimaData: null, fontes: ['Consulta CPF'] })
    const count = Number(body?.data_count ?? body?.header?.data_count ?? 0)
    if (!out.size && (count > 0 || (body && typeof body === 'object'))) {
      // sucesso "com resultados", mas nada reconhecido: loga as chaves recebidas em vez de descartar em silêncio
      logEvent('legal', `Provedor de CPF respondeu sem processos reconhecíveis (data_count=${count}). Chaves: ${Object.keys(body ?? {}).join(', ')}`, { level: 'warn' })
      if (count > 0) notes.push('O provedor de CPF retornou dados em formato não reconhecido; avise o time para revisar a integração.')
    }
  } catch (e) {
    notes.push(`Consulta por CPF indisponível (${errMsg(e)}).`)
  }
  return out
}

/* ------------------------------ orquestração ------------------------------ */

export async function searchProcessesByCpf(rawCpf: string): Promise<LegalResult> {
  const cpf = validCpf(rawCpf)
  if (!cpf) return { hits: [], notes: ['CPF inválido.'] }
  const notes: string[] = []
  const [fromDjen, fromPrivate] = await Promise.all([djen(cpf, notes), privateLookup(cpf, notes)])
  const merged = new Map<string, ProcessHit>(fromDjen)
  for (const [k, v] of fromPrivate) {
    const cur = merged.get(k)
    if (cur) {
      cur.fontes.push(...v.fontes)
      cur.classe ??= v.classe
      cur.orgao ??= v.orgao
      cur.tribunal ??= v.tribunal
    } else merged.set(k, v)
  }

  const key = legalSettings().datajudKey || process.env.DATAJUD_API_KEY || ''
  if (key && merged.size) {
    let failed = 0
    for (const h of [...merged.values()].slice(0, 8)) {
      try {
        const d = await datajud(h.numero, key)
        if (d) {
          h.fontes.push('Datajud')
          h.tribunal = d.tribunal ?? h.tribunal
          h.classe = d.classe ?? h.classe
          h.orgao = d.orgao ?? h.orgao
          h.assuntos = d.assuntos?.length ? d.assuntos : h.assuntos
          if (d.ultimaData && (!h.ultimaData || d.ultimaData >= h.ultimaData)) {
            h.ultimaData = d.ultimaData
            h.ultimaMovimentacao = d.ultimaMovimentacao ?? h.ultimaMovimentacao
          }
        }
      } catch {
        failed++
      }
    }
    if (failed) notes.push(`Datajud não respondeu para ${failed} processo(s); os dados podem estar incompletos.`)
  } else if (!key && merged.size) notes.push('Datajud sem chave configurada: detalhes limitados ao DJEN.')

  const hits = [...merged.values()].sort((a, b) => String(b.ultimaData ?? '').localeCompare(String(a.ultimaData ?? '')))
  if (!hits.length) notes.push('Nenhum processo localizado nas bases consultadas (isso não prova que não existam).')
  return { hits, notes }
}

/** texto enxuto para o agente (sem inventar nada) */
export function formatLegal(r: LegalResult): string {
  const lines = r.hits.slice(0, 6).map(
    (h, i) => `${i + 1}. Processo ${h.numero}${h.tribunal ? ` (${h.tribunal})` : ''}${h.classe ? ` — ${h.classe}` : ''}${h.orgao ? ` — ${h.orgao}` : ''}${h.assuntos.length ? ` — assunto: ${h.assuntos.join(', ')}` : ''}${h.ultimaMovimentacao ? ` — última movimentação: ${h.ultimaMovimentacao}${h.ultimaData ? ` em ${h.ultimaData}` : ''}` : ''} [fontes: ${[...new Set(h.fontes)].join(', ')}]`,
  )
  return [r.hits.length ? `Foram encontrados ${r.hits.length} processo(s):` : 'Nenhum processo encontrado.', ...lines, ...r.notes.map((n) => `Obs.: ${n}`)].join('\n')
}
