import { timingSafeEqual } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import type { Me } from '@shared/types'
import { collaboratorByKey, getSecret, setSecret } from './repo'
import { token } from './util'

/*
 * Acesso por chave. A chave do administrador vem de ADMIN_KEY (ou é gerada na 1ª execução e mostrada no console);
 * cada colaborador recebe a própria chave na tela de Permissões. A chave fica num cookie httpOnly.
 */

export const COOKIE = 'op_session'

let adminKey = ''
export function initAdminKey() {
  adminKey = process.env.ADMIN_KEY?.trim() || getSecret('admin_key')
  if (!adminKey) {
    adminKey = token(18)
    setSecret('admin_key', adminKey)
    console.log(`\n[operacao] Chave de administrador gerada (guarde): ${adminKey}\n`)
  }
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export const ADMIN_ME: Me = { id: 'admin', name: 'Administrador', admin: true, canTakeover: true, canUploadDocs: true, canViewReports: true }

export function resolveKey(key?: string): Me {
  if (!key) return ADMIN_ME
  if (adminKey && same(key, adminKey)) return ADMIN_ME
  const c = collaboratorByKey(key)
  return c ? { id: c.id, name: c.name, admin: c.admin, canTakeover: c.canTakeover, canUploadDocs: c.canUploadDocs, canViewReports: c.canViewReports } : ADMIN_ME
}

function cookieOf(req: Request, name: string) {
  const raw = req.headers.cookie ?? ''
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return decodeURIComponent(v.join('='))
  }
  return ''
}

export const meOf = (req: Request): Me => {
  const key = cookieOf(req, COOKIE) || String(req.headers['x-access-key'] ?? '')
  return resolveKey(key)
}

declare module 'express-serve-static-core' {
  interface Request {
    me?: Me
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  req.me = meOf(req)
  next()
}

export type Perm = 'admin' | 'takeover' | 'upload' | 'reports'
export const requirePerm = (perm: Perm) => (req: Request, res: Response, next: NextFunction) => {
  const me = req.me
  const ok = !!me && (me.admin || (perm === 'takeover' && me.canTakeover) || (perm === 'upload' && me.canUploadDocs) || (perm === 'reports' && me.canViewReports))
  if (!ok) return void res.status(403).json({ error: 'Você não tem permissão para esta ação.' })
  next()
}

/** limite simples de tentativas de login por IP */
const attempts = new Map<string, { n: number; at: number }>()
export function loginAllowed(ip: string) {
  const a = attempts.get(ip)
  if (a && Date.now() - a.at > 10 * 60_000) attempts.delete(ip)
  return (attempts.get(ip)?.n ?? 0) < 10
}
export function loginFailed(ip: string) {
  const a = attempts.get(ip) ?? { n: 0, at: Date.now() }
  attempts.set(ip, { n: a.n + 1, at: a.at })
}
