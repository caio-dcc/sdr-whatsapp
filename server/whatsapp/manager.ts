import { existsSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import pino from 'pino'
import QRCode from 'qrcode'
import type { Instance } from '@shared/types'
import { AUTH_DIR } from '../config'
import { emit } from '../bus'
import { getInstance, importChats, jidForLid, listInstances, logEvent, rememberLid, setInstanceStatus, type HistoryChat, type MediaDesc } from '../repo'
import { errMsg, sleep } from '../util'
import { describe } from './media'

/*
 * Uma sessão Baileys por instância (número). O servidor mantém todas conectadas, reconecta sozinho e avisa o resto
 * do sistema (handlers) sobre mensagens recebidas e números que caíram — é daí que nasce o fallback.
 */

export interface Incoming {
  instanceId: string
  waId: string
  /** JIDs possíveis do remetente (telefone e/ou @lid) */
  jids: string[]
  lid: string | null
  pushName: string | null
  kind: 'text' | 'audio' | 'image' | 'other'
  text: string
  /** como baixar o áudio/imagem/figurinha (null = sem mídia) */
  media?: MediaDesc | null
  ts: number
  key: unknown
}

interface Handlers {
  onIncoming: (m: Incoming) => Promise<void>
  onInstanceDown: (instanceId: string, reason: 'logout' | 'banned' | 'timeout') => Promise<void>
}
let handlers: Handlers | null = null
export const registerHandlers = (h: Handlers) => {
  handlers = h
}

interface Session {
  instanceId: string
  sock: any | null
  qr: string | null
  pairingCode: string | null
  stopping: boolean
  retries: number
  timer: ReturnType<typeof setTimeout> | null
  disconnectedSince: number | null
  downNotified: boolean
}
const sessions = new Map<string, Session>()
const logger = pino({ level: 'silent' })
const authPath = (id: string) => path.join(AUTH_DIR, id)
export const hasCreds = (id: string) => existsSync(path.join(authPath(id), 'creds.json'))

const phoneOf = (jid?: string | null) => (jid ? jid.split('@')[0].split(':')[0].replace(/\D/g, '') : '')
const isUser = (jid?: string | null) => !!jid && /@(s\.whatsapp\.net|lid)$/.test(jid)

/** junta o estado em memória (QR, código de pareamento) ao registro do banco */
export function view(n: Instance): Instance {
  const s = sessions.get(n.id)
  return { ...n, qr: s?.qr ?? null, pairingCode: s?.pairingCode ?? null }
}
export const viewAll = () => listInstances().map(view)

/** texto legível de qualquer tipo de mensagem (mídia vira rótulo) */
function parseContent(m: Record<string, any> | null | undefined): { kind: Incoming['kind']; text: string; media: MediaDesc | null } | null {
  const r = parseText(m)
  return r ? { ...r, media: m ? describe(unwrap(m)) : null } : null
}
const unwrap = (m: Record<string, any>): Record<string, any> => {
  const inner = m.ephemeralMessage?.message ?? m.viewOnceMessage?.message ?? m.viewOnceMessageV2?.message ?? m.documentWithCaptionMessage?.message
  return inner ? unwrap(inner) : m
}
function parseText(m: Record<string, any> | null | undefined): { kind: Incoming['kind']; text: string } | null {
  if (!m) return null
  const inner = m.ephemeralMessage?.message ?? m.viewOnceMessage?.message ?? m.viewOnceMessageV2?.message ?? m.documentWithCaptionMessage?.message
  if (inner) return parseText(inner)
  if (m.conversation) return { kind: 'text', text: m.conversation }
  if (m.extendedTextMessage?.text) return { kind: 'text', text: m.extendedTextMessage.text }
  if (m.imageMessage) return { kind: 'image', text: m.imageMessage.caption ?? '' }
  if (m.audioMessage) return { kind: 'audio', text: '' }
  if (m.videoMessage) return { kind: 'other', text: m.videoMessage.caption ? `🎬 ${m.videoMessage.caption}` : '🎬 Vídeo' }
  if (m.stickerMessage) return { kind: 'other', text: '🩷 Figurinha' }
  if (m.documentMessage) return { kind: 'other', text: `📄 ${m.documentMessage.fileName ?? 'Documento'}` }
  if (m.contactMessage) return { kind: 'other', text: `👤 ${m.contactMessage.displayName ?? 'Contato'}` }
  if (m.locationMessage) return { kind: 'other', text: '📍 Localização' }
  if (m.buttonsResponseMessage?.selectedDisplayText) return { kind: 'text', text: m.buttonsResponseMessage.selectedDisplayText }
  if (m.listResponseMessage?.title) return { kind: 'text', text: m.listResponseMessage.title }
  return null // reações, recibos, mensagens de protocolo: ignoradas
}

async function handleUpsert(s: Session, baileys: any, upsert: { messages: any[]; type: string }) {
  if (upsert.type !== 'notify') return
  for (const m of upsert.messages) {
    try {
      if (!m.message || m.key?.fromMe) continue
      const remote: string | undefined = m.key?.remoteJid
      if (!isUser(remote)) continue // grupos, status, canais: fora do escopo
      const alt: string | undefined = m.key?.remoteJidAlt ?? m.key?.participantAlt
      const jids = new Set<string>([remote!])
      if (alt && isUser(alt)) jids.add(alt)
      let lid: string | null = remote!.endsWith('@lid') ? remote! : alt?.endsWith('@lid') ? alt : null
      if (lid) {
        let pn: string | undefined = [...jids].find((j) => j.endsWith('@s.whatsapp.net'))
        if (!pn) {
          try {
            const mapped = await s.sock?.signalRepository?.lidMapping?.getPNForLID?.(lid)
            if (mapped) pn = baileys.jidNormalizedUser(mapped)
          } catch {
            /* sem mapeamento */
          }
        }
        pn ??= jidForLid(lid)
        if (pn) {
          jids.add(pn)
          rememberLid(lid, pn)
        }
      }
      const parsed = parseContent(m.message)
      if (!parsed) continue
      await handlers?.onIncoming({
        instanceId: s.instanceId,
        waId: String(m.key.id),
        jids: [...jids],
        lid,
        pushName: m.pushName ?? null,
        kind: parsed.kind,
        text: parsed.text,
        media: parsed.media,
        ts: (Number(m.messageTimestamp) || Math.floor(Date.now() / 1000)) * 1000,
        key: m.key,
      })
    } catch (e) {
      logEvent('whatsapp', `Erro ao processar mensagem recebida: ${errMsg(e)}`, { level: 'error' })
    }
  }
}

const tsOf = (t: unknown) => {
  const n = typeof t === 'object' && t && 'toNumber' in t ? (t as { toNumber(): number }).toNumber() : Number(t)
  return (n || Math.floor(Date.now() / 1000)) * 1000
}
const asJid = (v: string) => (v.includes('@') ? v : `${v}@s.whatsapp.net`)

/**
 * Histórico que o WhatsApp entrega ao vincular o número (chats 1:1 já existentes). Vira conversas "importadas":
 * só consulta/atendimento humano, o agente nunca responde. Grupos, status e canais são ignorados.
 */
function handleHistory(s: Session, h: { contacts?: any[]; messages?: any[]; lidPnMappings?: { pn: string; lid: string }[] }) {
  try {
    const names = new Map<string, string>()
    const pnOf = new Map<string, string>() // lid -> jid de telefone
    for (const c of h.contacts ?? []) {
      const nm: string | undefined = c.name || c.notify || c.verifiedName
      for (const id of [c.id, c.lid, c.phoneNumber]) if (id && nm) names.set(id, nm)
      const pn: string | undefined = c.phoneNumber ?? (String(c.id).endsWith('@s.whatsapp.net') ? c.id : undefined)
      if (c.lid && pn) pnOf.set(c.lid, asJid(pn))
    }
    for (const m of h.lidPnMappings ?? []) if (m.lid && m.pn) pnOf.set(m.lid, asJid(m.pn))
    for (const [lid, pn] of pnOf) rememberLid(lid, pn)

    const chats = new Map<string, HistoryChat>()
    for (const m of h.messages ?? []) {
      const remote: string | undefined = m.key?.remoteJid
      if (!m.message || !m.key?.id || !isUser(remote)) continue
      const parsed = parseContent(m.message)
      if (!parsed) continue
      const alt: string | undefined = m.key?.remoteJidAlt
      const lid = remote!.endsWith('@lid') ? remote! : alt?.endsWith('@lid') ? alt : null
      const pn = remote!.endsWith('@s.whatsapp.net') ? remote! : alt?.endsWith('@s.whatsapp.net') ? alt : lid ? (pnOf.get(lid) ?? jidForLid(lid)) : undefined
      const key = pn ?? remote!
      let chat = chats.get(key)
      if (!chat) chats.set(key, (chat = { jids: [], lid: null, name: null, messages: [] }))
      for (const j of [remote!, alt, pn]) if (j && isUser(j) && !chat.jids.includes(j)) chat.jids.push(j)
      chat.lid ??= lid
      chat.name ??= names.get(remote!) ?? (pn ? names.get(pn) : undefined) ?? (!m.key.fromMe ? m.pushName : undefined) ?? null
      chat.messages.push({ waId: String(m.key.id), fromMe: !!m.key.fromMe, kind: parsed.kind, text: parsed.text, ts: tsOf(m.messageTimestamp), media: parsed.media })
    }
    if (!chats.size) return
    const r = importChats(s.instanceId, [...chats.values()])
    if (r.conversations || r.messages) {
      logEvent('whatsapp', `Histórico do número "${getInstance(s.instanceId)?.label}": ${r.conversations} conversa(s) nova(s), ${r.messages} mensagem(ns) importada(s)${r.skipped ? `, ${r.skipped} chat(s) sem telefone identificável ignorado(s)` : ''}.`)
    }
  } catch (e) {
    logEvent('whatsapp', `Erro ao importar histórico: ${errMsg(e)}`, { level: 'error' })
  }
}

function scheduleReconnect(s: Session) {
  if (s.timer || s.stopping) return
  s.retries += 1
  const wait = Math.min(30_000, 1500 * 2 ** Math.min(s.retries, 5))
  s.timer = setTimeout(() => {
    s.timer = null
    void connect(s.instanceId)
  }, wait)
}

async function down(s: Session, reason: 'logout' | 'banned', message: string) {
  s.sock = null
  s.qr = null
  s.pairingCode = null
  s.stopping = true
  rmSync(authPath(s.instanceId), { recursive: true, force: true })
  setInstanceStatus(s.instanceId, 'logged_out', { error: message })
  logEvent('instance_down', `Número "${getInstance(s.instanceId)?.label ?? s.instanceId}" caiu: ${message}`, { level: 'error' })
  s.downNotified = true
  await handlers?.onInstanceDown(s.instanceId, reason).catch((e) => logEvent('fallback', `Falha no fallback: ${errMsg(e)}`, { level: 'error' }))
}

export async function connect(instanceId: string): Promise<void> {
  const inst = getInstance(instanceId)
  if (!inst) return
  let s = sessions.get(instanceId)
  if (s?.sock && !s.stopping) return
  if (!s) {
    s = { instanceId, sock: null, qr: null, pairingCode: null, stopping: false, retries: 0, timer: null, disconnectedSince: null, downNotified: false }
    sessions.set(instanceId, s)
  }
  s.stopping = false
  if (s.timer) clearTimeout(s.timer)
  s.timer = null
  setInstanceStatus(instanceId, 'connecting')
  const sess = s

  try {
    const baileys: any = await import('baileys')
    const makeWASocket = baileys.default ?? baileys.makeWASocket
    const { state, saveCreds } = await baileys.useMultiFileAuthState(authPath(instanceId))
    const { version } = await baileys.fetchLatestBaileysVersion().catch(() => ({ version: undefined }))
    const sock = makeWASocket({
      auth: state,
      version,
      logger,
      browser: ['Operacao SDR', 'Chrome', '1.0.0'],
      // o WhatsApp só envia o histórico ao vincular o número (QR/código): ele vira conversa importada, sem resposta do agente
      syncFullHistory: true,
      shouldSyncHistoryMessage: () => true,
      markOnlineOnConnect: false,
    })
    sess.sock = sock
    sock.ev.on('creds.update', saveCreds)
    sock.ev.on('messages.upsert', (u: any) => void handleUpsert(sess, baileys, u))
    sock.ev.on('messaging-history.set', (h: any) => handleHistory(sess, h))
    sock.ev.on('connection.update', async (u: any) => {
      if (sess.sock !== sock) return // soquete antigo
      if (u.qr) {
        sess.qr = await QRCode.toDataURL(u.qr, { margin: 1, width: 280 })
        setInstanceStatus(instanceId, 'qr')
      }
      if (u.connection === 'open') {
        sess.qr = null
        sess.pairingCode = null
        sess.retries = 0
        sess.disconnectedSince = null
        sess.downNotified = false
        setInstanceStatus(instanceId, 'open', { phone: phoneOf(sock.user?.id) || null, error: null })
        logEvent('whatsapp', `Número "${getInstance(instanceId)?.label}" conectado (${phoneOf(sock.user?.id)}).`)
      }
      if (u.connection === 'close') {
        const code: number | undefined = u.lastDisconnect?.error?.output?.statusCode
        sess.sock = null
        sess.qr = null
        if (sess.stopping) return setInstanceStatus(instanceId, 'disconnected')
        if (code === baileys.DisconnectReason.loggedOut) return void down(sess, 'logout', 'Sessão encerrada pelo WhatsApp (logout)')
        if (code === baileys.DisconnectReason.forbidden) return void down(sess, 'banned', 'Número bloqueado ou restrito pelo WhatsApp')
        if (code === baileys.DisconnectReason.connectionReplaced) {
          sess.stopping = true
          return setInstanceStatus(instanceId, 'disconnected', { error: 'Sessão aberta em outro lugar (conexão substituída).' })
        }
        if (code === baileys.DisconnectReason.restartRequired) {
          // 515: esperado logo após ler o QR/código; reinicia o soquete em silêncio, sem tratar como queda
          setInstanceStatus(instanceId, 'connecting')
          void connect(instanceId)
          return
        }
        sess.disconnectedSince ??= Date.now()
        setInstanceStatus(instanceId, 'connecting', { error: `Desconectado (código ${code ?? '?'}); tentando reconectar…` })
        scheduleReconnect(sess)
      }
    })
  } catch (e) {
    sess.sock = null
    setInstanceStatus(instanceId, 'disconnected', { error: errMsg(e) })
    sess.disconnectedSince ??= Date.now()
    scheduleReconnect(sess)
  }
}

export async function disconnect(instanceId: string, opts: { logout?: boolean } = {}) {
  const s = sessions.get(instanceId)
  if (!s) {
    if (opts.logout) rmSync(authPath(instanceId), { recursive: true, force: true })
    return setInstanceStatus(instanceId, 'disconnected')
  }
  s.stopping = true
  if (s.timer) clearTimeout(s.timer)
  s.timer = null
  try {
    if (opts.logout) await s.sock?.logout?.()
    else s.sock?.end?.(undefined)
  } catch {
    /* já desconectado */
  }
  s.sock = null
  s.qr = null
  s.pairingCode = null
  if (opts.logout) rmSync(authPath(instanceId), { recursive: true, force: true })
  sessions.delete(instanceId)
  setInstanceStatus(instanceId, 'disconnected')
}

/** remove a sessão e os arquivos de autenticação (ao excluir a instância) */
export async function destroy(instanceId: string) {
  await disconnect(instanceId, { logout: false })
  rmSync(authPath(instanceId), { recursive: true, force: true })
  sessions.delete(instanceId)
}

/** código de 8 dígitos para vincular sem QR (WhatsApp → Aparelhos conectados → Conectar com número) */
export async function pairingCode(instanceId: string, phone: string): Promise<string> {
  const d = phone.replace(/\D/g, '')
  if (d.length < 10) throw new Error('Informe o telefone com DDI e DDD (ex.: 5511999999999).')
  if (hasCreds(instanceId)) throw new Error('Este número já está vinculado. Desconecte (logout) antes de vincular de novo.')
  await connect(instanceId)
  const s = sessions.get(instanceId)
  for (let i = 0; i < 40 && s && !s.qr && s.sock; i++) await sleep(500)
  if (!s?.sock) throw new Error('A sessão não iniciou. Tente de novo.')
  const code: string = await s.sock.requestPairingCode(d)
  s.pairingCode = code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code
  emit({ type: 'instance', instanceId })
  return s.pairingCode
}

export const isOpen = (instanceId: string) => {
  const s = sessions.get(instanceId)
  return !!s?.sock && getInstance(instanceId)?.status === 'open'
}

function open(instanceId: string) {
  const s = sessions.get(instanceId)
  if (!s?.sock || getInstance(instanceId)?.status !== 'open') throw new Error('Este número não está conectado ao WhatsApp.')
  return s.sock
}

/** o número está no WhatsApp? devolve o JID certo (resolve o 9º dígito) */
export async function resolveJid(instanceId: string, phone: string): Promise<{ jid: string; lid: string | null } | null> {
  const sock = open(instanceId)
  const [r] = (await sock.onWhatsApp(phone)) ?? []
  if (!r?.exists) return null
  return { jid: r.jid as string, lid: (r.lid as string | undefined) ?? null }
}

export async function typing(instanceId: string, jid: string, ms: number, presence: 'composing' | 'recording' = 'composing') {
  const sock = open(instanceId)
  try {
    await sock.sendPresenceUpdate(presence, jid)
    await sleep(ms)
    await sock.sendPresenceUpdate('paused', jid)
  } catch {
    /* presença é cosmética */
  }
}

export async function markRead(instanceId: string, key: unknown) {
  try {
    await open(instanceId).readMessages([key])
  } catch {
    /* cosmético */
  }
}

export const sendText = async (instanceId: string, jid: string, text: string) => ((await open(instanceId).sendMessage(jid, { text }))?.key?.id as string | undefined) ?? null

/** envia um áudio como mensagem de voz (ogg/opus) */
export const sendVoice = async (instanceId: string, jid: string, audio: Buffer, seconds?: number) =>
  ((await open(instanceId).sendMessage(jid, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true, ...(seconds ? { seconds } : {}) }))?.key?.id as string | undefined) ?? null

/** inicia as sessões que já têm credenciais salvas (sem pedir QR) */
export async function boot() {
  for (const n of listInstances()) if (n.status !== 'logged_out') setInstanceStatus(n.id, 'disconnected')
  const ready = listInstances().filter((n) => n.enabled && n.status !== 'logged_out' && hasCreds(n.id))
  for (const n of ready) {
    void connect(n.id)
    await sleep(2500)
  }
  // limpa pastas de sessão de instâncias que não existem mais
  if (existsSync(AUTH_DIR)) {
    const ids = new Set(listInstances().map((n) => n.id))
    for (const d of readdirSync(AUTH_DIR)) if (!ids.has(d)) rmSync(path.join(AUTH_DIR, d), { recursive: true, force: true })
  }
  setInterval(() => void watchdog(), 30_000)
}

const GRACE_MS = 3 * 60_000
/** número desconectado além da tolerância (sem logout) também aciona o fallback */
async function watchdog() {
  for (const s of sessions.values()) {
    if (!s.disconnectedSince || s.downNotified) continue
    const n = getInstance(s.instanceId)
    if (!n?.lastOpenAt) continue
    if (Date.now() - s.disconnectedSince < GRACE_MS) continue
    s.downNotified = true
    logEvent('instance_down', `Número "${n.label}" ficou offline por mais de ${GRACE_MS / 60000} min.`, { level: 'warn' })
    await handlers?.onInstanceDown(s.instanceId, 'timeout').catch((e) => logEvent('fallback', `Falha no fallback: ${errMsg(e)}`, { level: 'error' }))
  }
}
