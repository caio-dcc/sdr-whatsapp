import { mkdirSync } from 'node:fs'
import path from 'node:path'

export const PORT = Number(process.env.SERVER_PORT ?? 4120)
export const HOST = process.env.HOST ?? '127.0.0.1'
export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? 'data')
export const AUTH_DIR = path.join(DATA_DIR, 'wa-auth')
export const MEDIA_DIR = path.join(DATA_DIR, 'media')
export const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
export const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '')

for (const d of [DATA_DIR, AUTH_DIR, MEDIA_DIR]) mkdirSync(d, { recursive: true })
