import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { pool } from '../db.js'
import { siteForRead } from '../services/auth.js'
import { toCsv, zip } from '../services/export.js'
import { active, featuresForOwner, propertyProviders, readGuards, reportHandlers, type Features } from '../services/extensions.js'
import {
  aggregate, breakdown, DIMENSIONS, goalStats, liveView, normalizeFilters, previousRange, realtime, SESSION_DIMENSIONS,
  siteMeta, timeseries, type Ctx, type Filters, type Interval,
} from '../services/queries.js'

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const common = (feats: Features) => z.object({
  from: date,
  to: date,
  filters: z
    .string()
    .optional()
    .transform((s, ctx) => {
      if (!s) return {} as Filters
      try {
        return normalizeFilters(JSON.parse(s), feats)
      } catch (e) {
        ctx.addIssue({ code: 'custom', message: `invalid filters: ${(e as Error).message}` })
        return z.NEVER
      }
    }),
})

/** Reports included in the export, as [file name, breakdown property]. */
const EXPORT_BREAKDOWNS: [string, string][] = [
  ['pages', 'page'], ['entry_pages', 'entry_page'], ['exit_pages', 'exit_page'], ['hostnames', 'hostname'],
  ['sources', 'source'], ['channels', 'channel'], ['referrers', 'referrer'],
  ['utm_sources', 'utm_source'], ['utm_mediums', 'utm_medium'], ['utm_campaigns', 'utm_campaign'], ['utm_terms', 'utm_term'], ['utm_contents', 'utm_content'],
  ['countries', 'country'], ['regions', 'region'], ['cities', 'city'],
  ['browsers', 'browser'], ['browser_versions', 'browser_version'], ['operating_systems', 'os'], ['os_versions', 'os_version'],
  ['devices', 'device'], ['screen_sizes', 'screen'], ['custom_events', 'event'],
]

const defaultInterval = (days: number): Interval => (days <= 2 ? 'hour' : days <= 180 ? 'day' : 'month')

/**
 * Stats API. Auth: session cookie, `Authorization: Bearer <api key>`, or `?token=` (shared link).
 * Common query params: from, to (YYYY-MM-DD, inclusive, in the site's timezone), filters (JSON).
 */
export async function statsRoutes(app: FastifyInstance) {
  app.get('/api/stats/:domain/:report', async (req, reply) => {
    const { domain, report } = req.params as { domain: string; report: string }
    const site = await siteForRead(req, domain)
    if (!site) return reply.code(404).send({ error: 'not found' })
    for (const guard of readGuards) {
      const refusal = await guard(site.owner_id)
      if (refusal) return reply.code(402).send({ error: refusal })
    }
    const feats = await featuresForOwner(site.owner_id)
    const ctx: Ctx = { id: site.id, tz: site.timezone, features: feats }

    if (report === 'live') return liveView(site.id)
    if (report === 'realtime') return { visitors: await realtime(site.id) }
    if (report === 'meta') return siteMeta(ctx)

    const q = common(feats).safeParse(req.query)
    if (!q.success) return reply.code(400).send({ error: q.error.issues[0].message })
    const { from, to, filters } = q.data
    if (from > to) return reply.code(400).send({ error: 'from must be <= to' })
    const range = { from, to }
    const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1
    if (days > 3700) return reply.code(400).send({ error: 'range too large' })
    const query = req.query as Record<string, string | undefined>

    switch (report) {
      case 'aggregate': {
        const [current, previous] = await Promise.all([aggregate(ctx, range, filters), aggregate(ctx, previousRange(range), filters)])
        return { current, previous }
      }
      case 'timeseries': {
        let interval = z.enum(['hour', 'day', 'month']).catch(defaultInterval(days)).parse(query.interval)
        if (interval === 'hour' && days > 31) interval = 'day'
        return timeseries(ctx, range, filters, interval)
      }
      case 'breakdown': {
        const property = String(query.property ?? '')
        const known = property === 'event' || property in DIMENSIONS || property in SESSION_DIMENSIONS || active(propertyProviders, feats).some((p) => property.startsWith(p.prefix) && p.isValid(property))
        if (!known) return reply.code(400).send({ error: 'unknown property' })
        const limit = Math.max(1, Math.min(Number(query.limit) || 100, 500))
        return breakdown(ctx, range, filters, property, { limit, event: query.event || undefined })
      }
      case 'annotations': {
        return (await pool.query(
          `SELECT id, to_char(date, 'YYYY-MM-DD') AS date, text FROM annotations WHERE site_id = $1 AND date BETWEEN $2::date AND $3::date ORDER BY date, id`,
          [site.id, from, to],
        )).rows
      }
      case 'goals': {
        const goals = (await pool.query('SELECT id, type, value, props FROM goals WHERE site_id = $1 ORDER BY id', [site.id])).rows
        return goalStats(ctx, range, filters, goals)
      }
      case 'export': {
        // ?report=<name> (or `report` omitted) -> one CSV or a ZIP of all reports
        const one = query.name
        const stem = `${site.domain}_${from}_to_${to}`
        const build = async (name: string): Promise<string | null> => {
          if (name === 'visitors') {
            const interval = days <= 31 && query.interval === 'hour' ? 'hour' : query.interval === 'month' ? 'month' : 'day'
            return toCsv(await timeseries(ctx, range, filters, interval))
          }
          if (name === 'summary') {
            const a = await aggregate(ctx, range, filters)
            return toCsv([a as unknown as Record<string, unknown>])
          }
          if (name === 'goals') {
            const goals = (await pool.query('SELECT id, type, value, props FROM goals WHERE site_id = $1 ORDER BY id', [site.id])).rows
            return toCsv((await goalStats(ctx, range, filters, goals)).map((g) => ({ ...g, props: g.props ? JSON.stringify(g.props) : '' })))
          }
          const prop = EXPORT_BREAKDOWNS.find(([n]) => n === name)?.[1]
          return prop ? toCsv(await breakdown(ctx, range, filters, prop, { limit: 500 })) : null
        }
        reply.header('cache-control', 'no-store')
        if (one) {
          const csv = await build(one)
          if (csv === null) return reply.code(400).send({ error: 'unknown export name' })
          return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${stem}_${one}.csv"`).send(csv)
        }
        const names = ['summary', 'visitors', ...EXPORT_BREAKDOWNS.map(([n]) => n), 'goals']
        const files = []
        for (const name of names) files.push({ name: `${name}.csv`, data: (await build(name)) ?? '' })
        return reply.header('content-type', 'application/zip').header('content-disposition', `attachment; filename="${stem}.zip"`).send(zip(files))
      }
      default: {
        const extra = reportHandlers.get(report)
        if (extra && feats.has(extra.feature)) return extra.run({ site, ctx, range, filters, query })
        return reply.code(404).send({ error: 'unknown report' })
      }
    }
  })
}
