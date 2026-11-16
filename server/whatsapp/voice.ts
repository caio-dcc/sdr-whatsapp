import { spawn } from 'node:child_process'

/*
 * Converte o áudio gravado no navegador (webm/ogg/mp4/mp3…) para mensagem de voz do WhatsApp (ogg/opus mono).
 * Usa o ffmpeg do sistema (ou o caminho em FFMPEG_PATH). Sem ffmpeg, só passa direto o que já é ogg/opus.
 */

const FFMPEG = process.env.FFMPEG_PATH?.trim() || 'ffmpeg'
export const MAX_VOICE_BYTES = 12 * 1024 * 1024

const isOggOpus = (b: Buffer) => b.subarray(0, 4).toString('latin1') === 'OggS' && b.includes(Buffer.from('OpusHead'))

export async function toVoice(input: Buffer): Promise<{ audio: Buffer; seconds: number }> {
  try {
    return await convert(input)
  } catch (e) {
    if (isOggOpus(input)) return { audio: input, seconds: 0 }
    const missing = (e as NodeJS.ErrnoException)?.code === 'ENOENT'
    throw new Error(missing ? 'O servidor não tem o ffmpeg para converter o áudio. Instale o ffmpeg (ou defina FFMPEG_PATH).' : 'Não foi possível converter o áudio gravado.')
  }
}

function convert(input: Buffer): Promise<{ audio: Buffer; seconds: number }> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'info', '-i', 'pipe:0', '-vn', '-map_metadata', '-1', '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1', '-application', 'voip', '-f', 'ogg', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let err = ''
    const timer = setTimeout(() => p.kill('SIGKILL'), 30_000)
    p.stdout.on('data', (d: Buffer) => out.push(d))
    p.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)))
    p.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      const audio = Buffer.concat(out)
      if (code !== 0 || !audio.length) return reject(new Error(`ffmpeg saiu com código ${code}: ${err.slice(-300)}`))
      const t = [...err.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].pop()
      resolve({ audio, seconds: t ? Math.max(1, Math.round(+t[1] * 3600 + +t[2] * 60 + +t[3])) : 0 })
    })
    p.stdin.on('error', () => undefined)
    p.stdin.end(input)
  })
}
