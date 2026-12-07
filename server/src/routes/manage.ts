import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { parseIpList, suggestExclusion } from '../services/ipfilter.js'
import { z } from 'zod'
import { pool } from '../db.js'
import { config } from '../config.js'
import {
  createSession, currentUser, hashPassword, sameOrigin, setSessionCookie, verifyPassword, SESSION_COOKIE,
  type AuthUser,
} from '../services/auth.js'
import { hashToken, newToken } from '../services/identity.js'
import { stripWww } from '../services/enrich.js'
import { decryptKey, encryptKey } from '../services/keycrypt.js'
import { clearSiteCache } from './event.js'
import { featuresForOwner, siteCreateGuards } from '../services/extensions.js'
import { normalizeFilters } from '../services/queries.js'

const creds = z.object({ email: z.string().email().max(254).transform((s) => s.toLowerCase()), password: z.string().min(8).max(200) })
const stepSchema = z.object({ type: z.enum(['page', 'event']), value: z.string().min(1).max(300) })
const goalSchema = stepSchema.extend({ props: z.record(z.string().min(1).max(100), z.string().max(300)).refine((o) => Object.keys(o).length <= 5, 'at most 5 props').nullish() })

export async function manageRoutes(app: FastifyInstance) {
  // All mutating requests authenticated by cookie must be same-origin (CSRF).
  app.addHook('preHandler', async (req, reply) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.url.startsWith('/api/') && req.url !== '/api/event' && !sameOrigin(req)) {
      return reply.code(403).send({ error: 'cross-origin request blocked' })
    }
  })

  async function requireUser(req: FastifyRequest, reply: FastifyReply): Promise<AuthUser | null> {
    const u = await currentUser(req)
    if (!u) reply.code(401).send({ error: 'unauthorized' })
    return u
  }
  async function ownedSite(user: AuthUser, id: number) {
    const { rows } = await pool.query('SELECT * FROM sites WHERE id = $1 AND owner_id = $2', [id, user.id])
    return rows[0] as { id: number; domain: string; public_token: string | null } | undefined
  }
  const idParam = (req: FastifyRequest) => Number((req.params as { id: string }).id)

  // ---------- auth ----------
  app.post('/api/auth/register', async (req, reply) => {
    const p = creds.safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'valid email and password (min 8 chars) required' })
    const count = (await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n
    if (count > 0 && !config.allowRegistration) return reply.code(403).send({ error: 'registration is disabled' })
    try {
      const { rows } = await pool.query('INSERT INTO users(email, password_hash) VALUES ($1,$2) RETURNING id, email', [
        p.data.email, await hashPassword(p.data.password),
      ])
      setSessionCookie(reply, await createSession(rows[0].id), config.secureCookies)
      return rows[0]
    } catch (e: any) {
      if (e.code === '23505') return reply.code(409).send({ error: 'email already registered' })
      throw e
    }
  })

  app.post('/api/auth/login', async (req, reply) => {
    const p = creds.safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'invalid credentials' })
    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [p.data.email])
    const ok = rows[0] ? await verifyPassword(p.data.password, rows[0].password_hash) : (await hashPassword('x'), false)
    if (!ok) return reply.code(401).send({ error: 'invalid credentials' })
    setSessionCookie(reply, await createSession(rows[0].id), config.secureCookies)
    return { id: rows[0].id, email: rows[0].email }
  })

  app.post('/api/auth/logout', async (req, reply) => {
    const sid = req.cookies?.[SESSION_COOKIE]
    if (sid) await pool.query('DELETE FROM auth_sessions WHERE token_hash = $1', [hashToken(sid)])
    reply.clearCookie(SESSION_COOKIE, { path: '/' })
    return { ok: true }
  })

  app.get('/api/auth/me', async (req, reply) => {
    const u = await currentUser(req)
    if (!u) return reply.code(401).send({ error: 'unauthorized' })
    const n = (await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n
    return { ...u, registration_open: config.allowRegistration && n > 0 }
  })

  app.get('/api/auth/status', async () => {
    const n = (await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n
    return { has_users: n > 0, registration_open: n === 0 || config.allowRegistration }
  })

  // ---------- sites ----------
  app.get('/api/sites', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const { rows } = await pool.query(
      `SELECT s.id, s.domain, s.name, s.timezone, s.public_token IS NOT NULL AS shared, s.created_at, s.ignore_ips,
              (SELECT count(DISTINCT visitor_id)::int FROM events e WHERE e.site_id = s.id AND e.ts > now() - interval '24 hours' AND e.name = 'pageview') AS visitors_24h
         FROM sites s WHERE s.owner_id = $1 ORDER BY s.created_at`,
      [u.id],
    )
    return rows
  })

  app.post('/api/sites', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const p = z.object({ domain: z.string().min(3).max(253), name: z.string().max(100).optional() }).safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'domain required' })
    const domain = stripWww(p.data.domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim())
    if (!/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(domain) && !/^localhost(:\d+)?$/.test(domain)) return reply.code(400).send({ error: 'invalid domain' })
    for (const guard of siteCreateGuards) {
      const refusal = await guard(u.id)
      if (refusal) return reply.code(403).send({ error: refusal })
    }
    try {
      const { rows } = await pool.query('INSERT INTO sites(domain, name, owner_id) VALUES ($1,$2,$3) RETURNING id, domain, name', [
        domain, p.data.name || domain, u.id,
      ])
      clearSiteCache()
      return rows[0]
    } catch (e: any) {
      if (e.code === '23505') return reply.code(409).send({ error: 'site already exists' })
      throw e
    }
  })

  // site settings: timezone (IANA name) used for date ranges and day/hour buckets
  app.put('/api/sites/:id', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    const p = z.object({ timezone: z.string().min(1).max(64) }).safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'timezone required' })
    const ok = (await pool.query('SELECT 1 FROM pg_timezone_names WHERE name = $1', [p.data.timezone])).rowCount
    if (!ok) return reply.code(400).send({ error: 'unknown timezone (use an IANA name such as Europe/Berlin)' })
    await pool.query('UPDATE sites SET timezone = $1 WHERE id = $2', [p.data.timezone, site.id])
    return { id: site.id, timezone: p.data.timezone }
  })

  // addresses whose visits are not recorded for this site
  app.put('/api/sites/:id/ignore-ips', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    const p = z.object({ ips: z.array(z.string().max(64)).max(50) }).safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'send up to 50 addresses or ranges' })
    const { valid, invalid } = parseIpList(p.data.ips)
    if (invalid.length) return reply.code(400).send({ error: `not an IP address or range: ${invalid.join(', ')}` })
    await pool.query('UPDATE sites SET ignore_ips = $1 WHERE id = $2', [valid, site.id])
    clearSiteCache()
    return { ignore_ips: valid }
  })

  // the caller's own address as the server sees it, for "exclude my IP"
  app.get('/api/my-ip', async (req, reply) => {
    if (!(await requireUser(req, reply))) return
    reply.header('cache-control', 'no-store')
    return { ip: req.ip, suggested: suggestExclusion(req.ip) }
  })

  app.delete('/api/sites/:id', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    await pool.query('DELETE FROM sites WHERE id = $1 AND owner_id = $2', [idParam(req), u.id])
    clearSiteCache()
    return { ok: true }
  })

  // shared link: POST enables (returns token), DELETE disables
  app.post('/api/sites/:id/share', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    const token = site.public_token ?? newToken(18)
    await pool.query('UPDATE sites SET public_token = $1 WHERE id = $2', [token, site.id])
    return { token }
  })
  app.delete('/api/sites/:id/share', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    await pool.query('UPDATE sites SET public_token = NULL WHERE id = $1', [site.id])
    return { ok: true }
  })
  app.get('/api/sites/:id/share', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    return { token: site.public_token }
  })

  // ---------- goals ----------
  app.get('/api/sites/:id/goals', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    return (await pool.query('SELECT id, type, value, props FROM goals WHERE site_id = $1 ORDER BY id', [site.id])).rows
  })
  app.post('/api/sites/:id/goals', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    const p = goalSchema.safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'type (page|event), value and optional props required' })
    if (p.data.props && Object.keys(p.data.props).length && !(await featuresForOwner(u.id)).has('props')) return reply.code(403).send({ error: 'property goals are not available' })
    const props = p.data.props && Object.keys(p.data.props).length ? JSON.stringify(p.data.props) : null
    const { rows } = await pool.query(
      `INSERT INTO goals(site_id, type, value, props) VALUES ($1,$2,$3,$4)
       ON CONFLICT (site_id, type, value, (coalesce(props::text, ''))) DO UPDATE SET value = EXCLUDED.value RETURNING id, type, value, props`,
      [site.id, p.data.type, p.data.value, props],
    )
    return rows[0]
  })
  app.delete('/api/sites/:id/goals/:goalId', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    await pool.query('DELETE FROM goals WHERE id = $1 AND site_id = $2', [(req.params as any).goalId, site.id])
    return { ok: true }
  })

  // ---------- saved segments ----------
  // A segment is a named filter set. Filters are validated against the owner's features.
  app.get('/api/sites/:id/segments', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    return (await pool.query('SELECT id, name, filters FROM segments WHERE site_id = $1 ORDER BY lower(name), id', [site.id])).rows
  })
  app.post('/api/sites/:id/segments', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    const p = z.object({ name: z.string().trim().min(1).max(100), filters: z.unknown() }).safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'name and filters required' })
    let filters
    try {
      filters = normalizeFilters(p.data.filters, await featuresForOwner(u.id))
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message })
    }
    if (!Object.keys(filters).length) return reply.code(400).send({ error: 'a segment needs at least one filter' })
    if ((await pool.query('SELECT count(*)::int AS n FROM segments WHERE site_id = $1', [site.id])).rows[0].n >= 100) {
      return reply.code(400).send({ error: 'at most 100 segments per site' })
    }
    // saving under an existing name replaces that segment
    const { rows } = await pool.query(
      `INSERT INTO segments(site_id, name, filters) VALUES ($1,$2,$3)
       ON CONFLICT (site_id, name) DO UPDATE SET filters = EXCLUDED.filters RETURNING id, name, filters`,
      [site.id, p.data.name, JSON.stringify(filters)],
    )
    return rows[0]
  })
  app.delete('/api/sites/:id/segments/:segmentId', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    await pool.query('DELETE FROM segments WHERE id = $1 AND site_id = $2', [Number((req.params as any).segmentId) || 0, site.id])
    return { ok: true }
  })

  // ---------- annotations ----------
  // Notes pinned to a date. Written here (owner only); read through the stats API (`annotations` report) so shared links see them.
  app.get('/api/sites/:id/annotations', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    return (await pool.query(`SELECT id, to_char(date, 'YYYY-MM-DD') AS date, text FROM annotations WHERE site_id = $1 ORDER BY date DESC, id DESC LIMIT 500`, [site.id])).rows
  })
  app.post('/api/sites/:id/annotations', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    const p = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), text: z.string().trim().min(1).max(200) }).safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'date (YYYY-MM-DD) and text (up to 200 characters) required' })
    if (Number.isNaN(Date.parse(p.data.date)) || new Date(p.data.date).toISOString().slice(0, 10) !== p.data.date) return reply.code(400).send({ error: 'invalid date' })
    if ((await pool.query('SELECT count(*)::int AS n FROM annotations WHERE site_id = $1', [site.id])).rows[0].n >= 500) {
      return reply.code(400).send({ error: 'at most 500 annotations per site' })
    }
    const { rows } = await pool.query(`INSERT INTO annotations(site_id, date, text) VALUES ($1,$2,$3) RETURNING id, to_char(date, 'YYYY-MM-DD') AS date, text`, [site.id, p.data.date, p.data.text])
    return rows[0]
  })
  app.delete('/api/sites/:id/annotations/:annotationId', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const site = await ownedSite(u, idParam(req))
    if (!site) return reply.code(404).send({ error: 'not found' })
    await pool.query('DELETE FROM annotations WHERE id = $1 AND site_id = $2', [Number((req.params as any).annotationId) || 0, site.id])
    return { ok: true }
  })

  // ---------- API keys ----------
  // Keys are stored hashed (lookup) and AES-GCM encrypted (so the owner can reveal and copy them again).
  app.get('/api/keys', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    return (
      await pool.query(
        `SELECT id, name, created_at, key_prefix, last_used_at, key_enc IS NOT NULL AS revealable
           FROM api_keys WHERE user_id = $1 ORDER BY id`,
        [u.id],
      )
    ).rows
  })
  app.post('/api/keys', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    const p = z.object({ name: z.string().min(1).max(100) }).safeParse(req.body)
    if (!p.success) return reply.code(400).send({ error: 'name required' })
    const key = `ak_${newToken(30)}`
    const prefix = `${key.slice(0, 7)}…`
    const { rows } = await pool.query(
      'INSERT INTO api_keys(user_id, name, key_hash, key_enc, key_prefix) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, key_prefix',
      [u.id, p.data.name, hashToken(key), encryptKey(key), prefix],
    )
    reply.header('cache-control', 'no-store')
    return { ...rows[0], key }
  })
  // Reveal an existing key. Browser session only: an API key can never be used to read other keys.
  app.get('/api/keys/:id/reveal', async (req, reply) => {
    if (req.headers.authorization) return reply.code(403).send({ error: 'keys can only be revealed from a logged-in browser session' })
    const u = await requireUser(req, reply)
    if (!u) return
    const { rows } = await pool.query('SELECT key_enc FROM api_keys WHERE id = $1 AND user_id = $2', [idParam(req), u.id])
    if (!rows[0]) return reply.code(404).send({ error: 'not found' })
    if (!rows[0].key_enc) return reply.code(410).send({ error: 'this key was created before reveal support; revoke it and create a new one' })
    reply.header('cache-control', 'no-store')
    try {
      return { key: decryptKey(rows[0].key_enc) }
    } catch {
      return reply.code(500).send({ error: 'could not decrypt key (was KEY_ENCRYPTION_SECRET changed?)' })
    }
  })
  app.delete('/api/keys/:id', async (req, reply) => {
    const u = await requireUser(req, reply)
    if (!u) return
    await pool.query('DELETE FROM api_keys WHERE id = $1 AND user_id = $2', [idParam(req), u.id])
    return { ok: true }
  })
}
