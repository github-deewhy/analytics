import type { FastifyInstance } from 'fastify'
import type { BlockList } from 'node:net'
import { z } from 'zod'
import { pool } from '../db.js'
import { config } from '../config.js'
import { isBot, isLocalHost, stripWww } from '../services/enrich.js'
import { recordEvent } from '../services/ingest.js'
import { ipListed, parseIpList } from '../services/ipfilter.js'

const body = z.object({
  n: z.string().min(1).max(120), // event name
  u: z.string().max(2000), // full url
  d: z.string().min(1).max(253), // site domain
  r: z.string().max(2000).nullish(), // referrer
  p: z.record(z.unknown()).nullish(), // custom props
  w: z.number().int().min(0).max(30000).nullish(), // viewport width
  v: z.object({ amount: z.union([z.number(), z.string().max(30)]), currency: z.string().max(3).nullish() }).nullish(), // revenue
  e: z.number().min(0).max(86_400_000).nullish(), // engagement: foreground ms (engagement events)
  sd: z.number().min(0).max(100).nullish(), // engagement: max scroll depth %
})

const ignored = parseIpList(config.ignoreIps) // server-wide IGNORE_IPS
for (const entry of ignored.invalid) console.warn(`IGNORE_IPS: skipping invalid entry "${entry}"`)

type CachedSite = { id: number; domain: string; ignored: BlockList }
const siteCache = new Map<string, { site: CachedSite | null; at: number }>()
async function findSite(domain: string) {
  const key = stripWww(domain)
  const hit = siteCache.get(key)
  if (hit && Date.now() - hit.at < 60_000) return hit.site
  const { rows } = await pool.query('SELECT id, domain, ignore_ips FROM sites WHERE domain = $1', [key])
  const site = rows[0] ? { id: rows[0].id, domain: rows[0].domain, ignored: parseIpList(rows[0].ignore_ips).list } : null
  siteCache.set(key, { site, at: Date.now() })
  return site
}
export const clearSiteCache = () => siteCache.clear()

export async function eventRoutes(app: FastifyInstance) {
  // navigator.sendBeacon sends text/plain to avoid a CORS preflight
  app.addContentTypeParser('text/plain', { parseAs: 'string' }, (_req, raw, done) => {
    try {
      done(null, JSON.parse(raw as string))
    } catch (e) {
      done(e as Error)
    }
  })

  app.options('/api/event', async (_req, reply) => {
    reply
      .header('access-control-allow-origin', '*')
      .header('access-control-allow-methods', 'POST, OPTIONS')
      .header('access-control-allow-headers', 'content-type')
      .header('access-control-max-age', '86400')
      .code(204)
      .send()
  })

  app.post('/api/event', async (req, reply) => {
    reply.header('access-control-allow-origin', '*')
    const parsed = body.safeParse(req.body)
    if (!parsed.success) return reply.code(400).send({ error: 'invalid payload' })
    const { n, u, d, r, p, w, v, e, sd } = parsed.data
    const ua = String(req.headers['user-agent'] ?? '')
    // Bots, localhost and unknown sites are silently dropped (still 202) so nothing about the setup leaks.
    if (isBot(ua) || ipListed(ignored.list, req.ip)) return reply.code(202).send('ok')
    let host = ''
    try {
      host = new URL(u).host
    } catch {
      return reply.code(400).send({ error: 'invalid url' })
    }
    if (!config.trackLocalhost && isLocalHost(host)) return reply.code(202).send('ok')
    const site = await findSite(d)
    if (!site || ipListed(site.ignored, req.ip)) return reply.code(202).send('ok')
    await recordEvent(site, { name: n, url: u, referrer: r ?? undefined, props: p ?? undefined, width: w, revenue: v, engagementMs: e, scrollDepth: sd }, req.ip, ua)
    return reply.code(202).send('ok')
  })
}
