import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { MEDIA_DIR } from '../config'
import { getMessageMedia, setMessageMedia, type MediaDesc } from '../repo'
import { uid } from '../util'

/*
 * Mídia das mensagens (áudio, imagem, figurinha). Guardamos só o "como baixar" (chaves do WhatsApp) e baixamos sob demanda;
 * o arquivo fica em data/media e as próximas leituras saem do disco. Áudios TTS do agente já nascem como arquivo local.
 */

const EXT: Record<string, string> = {
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}
const baseMime = (m: string) => m.split(';')[0].trim().toLowerCase()
export const extFor = (d: Pick<MediaDesc, 'type' | 'mimetype'>) => EXT[baseMime(d.mimetype)] ?? (d.type === 'audio' ? 'ogg' : d.type === 'sticker' ? 'webp' : 'jpg')

/** extrai os dados de mídia de uma mensagem do Baileys (já desembrulhada) */
export function describe(m: Record<string, any>): MediaDesc | null {
  const pick = (msg: any, type: MediaDesc['type'], fallbackMime: string): MediaDesc | null => {
    if (!msg?.mediaKey || !(msg.directPath || msg.url)) return null
    return {
      type,
      mimetype: String(msg.mimetype || fallbackMime),
      ...(msg.seconds ? { seconds: Number(msg.seconds) } : {}),
      ...(msg.url ? { url: String(msg.url) } : {}),
      ...(msg.directPath ? { directPath: String(msg.directPath) } : {}),
      mediaKey: Buffer.from(msg.mediaKey).toString('base64'),
    }
  }
  return pick(m.audioMessage, 'audio', 'audio/ogg; codecs=opus') ?? pick(m.imageMessage, 'image', 'image/jpeg') ?? pick(m.stickerMessage, 'sticker', 'image/webp')
}

/** grava o áudio gerado (TTS) e devolve os dados para ligar à mensagem */
export async function saveLocal(type: MediaDesc['type'], mimetype: string, data: Buffer, seconds?: number): Promise<MediaDesc> {
  const file = `${uid()}.${extFor({ type, mimetype })}`
  await writeFile(path.join(MEDIA_DIR, file), data)
  return { type, mimetype, file, ...(seconds ? { seconds } : {}) }
}

const inflight = new Map<string, Promise<string>>()

/** caminho do arquivo da mensagem (baixa do WhatsApp se ainda não estiver em disco). Lança se a mídia não existe mais. */
export function fileOf(messageId: string): Promise<{ file: string; mimetype: string } | null> {
  const desc = getMessageMedia(messageId)
  if (!desc) return Promise.resolve(null)
  const mimetype = baseMime(desc.mimetype)
  if (desc.file) {
    const full = path.join(MEDIA_DIR, path.basename(desc.file))
    return Promise.resolve(existsSync(full) ? { file: full, mimetype } : null)
  }
  let job = inflight.get(messageId)
  if (!job) {
    job = download(messageId, desc).finally(() => inflight.delete(messageId))
    inflight.set(messageId, job)
  }
  return job.then((file) => ({ file, mimetype }))
}

async function download(messageId: string, desc: MediaDesc): Promise<string> {
  if (!desc.mediaKey) throw new Error('Mídia sem chave de download.')
  const baileys: any = await import('baileys')
  const stream = await baileys.downloadContentFromMessage({ mediaKey: Buffer.from(desc.mediaKey, 'base64'), directPath: desc.directPath, url: desc.url }, desc.type)
  const chunks: Buffer[] = []
  for await (const c of stream) chunks.push(c as Buffer)
  const data = Buffer.concat(chunks)
  if (!data.length) throw new Error('Mídia vazia.')
  const file = `${messageId}.${extFor(desc)}`
  await writeFile(path.join(MEDIA_DIR, file), data)
  setMessageMedia(messageId, { ...desc, file })
  return path.join(MEDIA_DIR, file)
}
