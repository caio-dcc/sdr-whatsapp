/** cliente da API do servidor Node (o Next repassa /api e /webhook para ele; o cookie de sessão vai junto) */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  })
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error ?? (res.status >= 500 ? 'Servidor indisponível. Ele está rodando? (npm run dev)' : `Erro ${res.status}`)
    throw new ApiError(msg, res.status)
  }
  return data as T
}

export const WS_URL = () => {
  const port = process.env.NEXT_PUBLIC_SERVER_PORT ?? '4120'
  return process.env.NEXT_PUBLIC_WS_URL ?? `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.hostname}:${port}/ws`
}
