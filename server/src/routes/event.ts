import type { FastifyInstance } from 'fastify'
import { BlockList, isIP } from 'node:net'
import { z } from 'zod'
import { pool } from '../db.js'
import { config } from '../config.js'
import { isBot, isLocalHost, stripWww } from '../services/enrich.js'
import { recordEvent } from '../services/ingest.js'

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

const ignored = new BlockList()
for (const entry of config.ignoreIps) {
  const [addr, bits] = entry.split('/')
  const v = isIP(addr)
  if (!v) { console.warn(`IGNORE_IPS: skipping invalid entry "${entry}"`); continue }
  const type = v === 6 ? 'ipv6' : 'ipv4'
  if (bits !== undefined) ignored.addSubnet(addr, Number(bits), type)
  else ignored.addAddress(addr, type)
}
function isIgnoredIp(ip: string) {
  const m = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i) // IPv4-mapped IPv6
  const addr = m ? m[1] : ip
  const v = isIP(addr)
  return v !== 0 && ignored.check(addr, v === 6 ? 'ipv6' : 'ipv4')
}

const siteCache = new Map<string, { id: number | null; at: number }>()
async function findSite(domain: string) {
  const key = stripWww(domain)
  const hit = siteCache.get(key)
  if (hit && Date.now() - hit.at < 60_000) return hit.id === null ? null : { id: hit.id, domain: key }
  const { rows } = await pool.query('SELECT id, domain FROM sites WHERE domain = $1', [key])
  siteCache.set(key, { id: rows[0]?.id ?? null, at: Date.now() })
  return rows[0] ?? null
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
    if (isBot(ua) || isIgnoredIp(req.ip)) return reply.code(202).send('ok')
    let host = ''
    try {
      host = new URL(u).host
    } catch {
      return reply.code(400).send({ error: 'invalid url' })
    }
    if (!config.trackLocalhost && isLocalHost(host)) return reply.code(202).send('ok')
    const site = await findSite(d)
    if (!site) return reply.code(202).send('ok')
    await recordEvent(site, { name: n, url: u, referrer: r ?? undefined, props: p ?? undefined, width: w, revenue: v, engagementMs: e, scrollDepth: sd }, req.ip, ua)
    return reply.code(202).send('ok')
  })
}
