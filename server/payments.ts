import type { PaymentSettings } from '@shared/types'
import { getSecret, getSetting } from './repo'
import { errMsg } from './util'

/*
 * Link de pagamento da cobrança. Duas formas (escolhidas em Configurações → Pagamento):
 *  - "template": uma URL sua com {{valor}}, {{descricao}}, {{referencia}}, {{nome}}, {{telefone}} (serve para qualquer provedor);
 *  - "mercadopago": cria a preferência de Checkout Pro pela API (token de acesso) e devolve o link.
 */

export const DEFAULT_PAYMENT: PaymentSettings = { provider: 'none', urlTemplate: '', maxAmount: 100_000 }
export const paymentSettings = (): PaymentSettings => ({ ...DEFAULT_PAYMENT, ...getSetting<Partial<PaymentSettings>>('payment', {}) })
export const paymentConfigured = () => {
  const p = paymentSettings()
  return (p.provider === 'template' && /^https?:\/\//.test(p.urlTemplate)) || (p.provider === 'mercadopago' && !!getSecret('payment:mp'))
}

export interface PayRequest {
  amount: number
  description: string
  reference: string
  name: string | null
  phone: string
}

const enc = encodeURIComponent
export const fmtBRL = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** gera o link; lança erro legível se o provedor não estiver configurado ou falhar */
export async function createPaymentLink(r: PayRequest): Promise<string> {
  const p = paymentSettings()
  if (!paymentConfigured()) throw new Error('Link de pagamento não configurado (Configurações → Pagamento).')
  if (!(r.amount > 0)) throw new Error('Valor inválido.')
  if (p.maxAmount > 0 && r.amount > p.maxAmount) throw new Error(`Valor acima do limite configurado (${fmtBRL(p.maxAmount)}).`)
  if (p.provider === 'template') {
    return p.urlTemplate
      .replace(/\{\{\s*valor_centavos\s*\}\}/g, String(Math.round(r.amount * 100)))
      .replace(/\{\{\s*valor\s*\}\}/g, r.amount.toFixed(2))
      .replace(/\{\{\s*descricao\s*\}\}/g, enc(r.description))
      .replace(/\{\{\s*referencia\s*\}\}/g, enc(r.reference))
      .replace(/\{\{\s*nome\s*\}\}/g, enc(r.name ?? ''))
      .replace(/\{\{\s*telefone\s*\}\}/g, enc(r.phone))
  }
  try {
    const res = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getSecret('payment:mp')}` },
      body: JSON.stringify({ items: [{ title: r.description.slice(0, 120), quantity: 1, unit_price: Math.round(r.amount * 100) / 100, currency_id: 'BRL' }], external_reference: r.reference }),
      signal: AbortSignal.timeout(15_000),
    })
    const j = (await res.json().catch(() => ({}))) as { init_point?: string; message?: string }
    if (!res.ok || !j.init_point) throw new Error(j.message ?? `HTTP ${res.status}`)
    return j.init_point
  } catch (e) {
    throw new Error(`Não foi possível gerar o link no Mercado Pago: ${errMsg(e)}`)
  }
}

/* ------------------------------ valores conhecidos (anti-alucinação) ------------------------------ */

/** valores em reais citados em um texto ("R$ 40.000,00", "1500,50", "2.300") */
export function amountsIn(text: string): number[] {
  const out: number[] = []
  for (const m of text.matchAll(/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?|\d+\.\d{1,2})(?!\d)/g)) {
    const raw = m[1]
    const n = raw.includes(',') ? Number(raw.replace(/\./g, '').replace(',', '.')) : /^\d{1,3}(\.\d{3})+$/.test(raw) ? Number(raw.replace(/\./g, '')) : Number(raw)
    if (Number.isFinite(n) && n > 0) out.push(Math.round(n * 100) / 100)
  }
  return out
}
