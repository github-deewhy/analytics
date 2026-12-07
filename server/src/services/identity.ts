import { createHash, randomBytes } from 'node:crypto'
import { pool } from '../db.js'

/** Cookieless visitor id: hash(daily salt + domain + ip + user agent). Raw IP is never stored. */
export function hashVisitor(salt: string, domain: string, ip: string, ua: string): string {
  return createHash('sha256').update(`${salt}|${domain}|${ip}|${ua}`).digest('hex').slice(0, 32)
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function newToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

const cache = new Map<string, string>()

/** Returns the salt for a UTC day (YYYY-MM-DD), creating it if needed. Old salts are purged so past visitors can't be re-identified. */
export async function getSalt(day = new Date().toISOString().slice(0, 10)): Promise<string> {
  const hit = cache.get(day)
  if (hit) return hit
  const fresh = randomBytes(32).toString('hex')
  const { rows } = await pool.query(
    `INSERT INTO salts(day, salt) VALUES ($1, $2)
     ON CONFLICT (day) DO UPDATE SET day = EXCLUDED.day RETURNING salt`,
    [day, fresh],
  )
  cache.clear()
  cache.set(day, rows[0].salt)
  pool.query(`DELETE FROM salts WHERE day < ($1::date - 1)`, [day]).catch(() => {})
  return rows[0].salt
}
