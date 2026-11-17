import { createServer } from 'node:http'
import express from 'express'
import { WebSocketServer, WebSocket } from 'ws'
import type { RealtimeMsg } from '@shared/types'
import { api, ensureHooks, originAllowed, webhookRouter } from './api'
import { initAdminKey, meOf } from './auth'
import { bus } from './bus'
import { HOST, PORT } from './config'
import { onInstanceDown } from './flows/fallback'
import { onIncoming } from './flows/inbound'
import { startScheduler } from './flows/scheduler'
import { ensureInstanceAgents, logEvent } from './repo'
import * as wa from './whatsapp/manager'

initAdminKey()
ensureHooks()
ensureInstanceAgents()

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 'loopback')
app.use('/webhook', webhookRouter)
app.use('/api', api)
app.use((_req, res) => void res.status(404).json({ error: 'Rota não encontrada.' }))

const server = createServer(app)

/* tempo real: a interface recebe "algo mudou" e recarrega só o que precisa (exige sessão válida) */
const wss = new WebSocketServer({ noServer: true })
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://x')
  if (url.pathname !== '/ws' || !originAllowed(req.headers.origin) || !meOf(req as never)) return void socket.destroy()
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
})
// o 1º aviso sai na hora (a resposta aparece sem espera); o que chegar em rajada logo depois é agrupado a cada 60 ms
const pendingMsgs = new Map<string, RealtimeMsg>()
let flushTimer: ReturnType<typeof setTimeout> | null = null
const flush = () => {
  const batch = JSON.stringify([...pendingMsgs.values()])
  pendingMsgs.clear()
  for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(batch)
}
bus.on('rt', (m: RealtimeMsg) => {
  pendingMsgs.set(JSON.stringify(m), m)
  if (flushTimer) return
  flush()
  flushTimer = setTimeout(() => {
    flushTimer = null
    if (pendingMsgs.size) flush()
  }, 60)
})
setInterval(() => {
  for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.ping()
}, 25_000)

wa.registerHandlers({ onIncoming, onInstanceDown })

process.on('unhandledRejection', (e) => {
  console.error('[unhandledRejection]', e)
  try {
    logEvent('server', `Erro não tratado: ${e instanceof Error ? e.message : String(e)}`, { level: 'error' })
  } catch {
    /* banco indisponível */
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[operacao] servidor em http://${HOST}:${PORT}  (API /api, webhook /webhook/leads/:token, WebSocket /ws)`)
  void wa.boot()
  startScheduler()
})

const shutdown = () => {
  console.log('[operacao] encerrando…')
  server.close()
  setTimeout(() => process.exit(0), 500)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
