import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { pool } from '../db.js'
import { hashToken, newToken } from './identity.js'

export const SESSION_COOKIE = 'sid'
const SESSION_DAYS = 30

function scryptAsync(pw: string, salt: Buffer): Promise<Buffer> {
  return new Promise((res, rej) => scrypt(pw, salt, 64, (e, k) => (e ? rej(e) : res(k))))
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await scryptAsync(pw, salt)).toString('hex')}`
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [s, h] = stored.split(':')
  if (!s || !h) return false
  const key = await scryptAsync(pw, Buffer.from(s, 'hex'))
  const want = Buffer.from(h, 'hex')
  return key.length === want.length && timingSafeEqual(key, want)
}

export async function createSession(userId: number): Promise<string> {
  const token = newToken()
  await pool.query(
    `INSERT INTO auth_sessions(token_hash, user_id, expires_at) VALUES ($1,$2, now() + make_interval(days => $3))`,
    [hashToken(token), userId, SESSION_DAYS],
  )
  return token
}

export function setSessionCookie(reply: FastifyReply, token: string, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: SESSION_DAYS * 86400,
  })
}

export interface AuthUser {
  id: number
  email: string
}

/** Resolves the current user from the session cookie or `Authorization: Bearer <api key>`. */
export async function currentUser(req: FastifyRequest): Promise<AuthUser | null> {
  const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (bearer) {
    const { rows } = await pool.query(
      `SELECT u.id, u.email, k.id AS key_id FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = $1`,
      [hashToken(bearer)],
    )
    if (!rows[0]) return null
    // record last use (at most once a minute per key)
    pool.query(
      `UPDATE api_keys SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`,
      [rows[0].key_id],
    ).catch(() => {})
    return { id: rows[0].id, email: rows[0].email }
  }
  const sid = req.cookies?.[SESSION_COOKIE]
  if (!sid) return null
  const { rows } = await pool.query(
    `SELECT u.id, u.email FROM auth_sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hashToken(sid)],
  )
  return rows[0] ?? null
}

/** CSRF defence for cookie-authenticated writes: require same-origin when an Origin header is present. */
export function sameOrigin(req: FastifyRequest): boolean {
  const origin = req.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

export interface SiteRow {
  id: number
  domain: string
  name: string
  owner_id: number
  timezone: string
  public_token: string | null
}

/** Site access for stats: owner (cookie / API key) or a valid shared-link token. Returns null when not allowed. */
export async function siteForRead(req: FastifyRequest, domain: string): Promise<SiteRow | null> {
  const { rows } = await pool.query('SELECT * FROM sites WHERE domain = $1', [domain])
  const site = rows[0] as SiteRow | undefined
  if (!site) return null
  const token = (req.query as Record<string, string | undefined>)?.token
  if (token && site.public_token && token.length === site.public_token.length) {
    if (timingSafeEqual(Buffer.from(token), Buffer.from(site.public_token))) return site
  }
  const user = await currentUser(req)
  return user && user.id === site.owner_id ? site : null
}
