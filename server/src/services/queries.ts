import { pool } from '../db.js'
import { active, aggregateEnrichers, breakdownEnrichers, features, goalEnrichers, propertyProviders, stepConditions, type Features } from './extensions.js'

/** Site context for every query: id plus IANA timezone used for date ranges and buckets. */
export interface Ctx {
  id: number
  tz: string
  /** Optional modules the site owner may use; omitted means every feature in the build. */
  features?: Features
}

/** Whitelisted SQL expressions (alias `e` = events) for each filterable / breakable dimension. */
export const DIMENSIONS: Record<string, string> = {
  page: 'e.pathname',
  hostname: 'e.hostname',
  source: 'e.referrer_source',
  referrer: 'e.referrer',
  channel: 'e.channel',
  utm_source: 'e.utm_source',
  utm_medium: 'e.utm_medium',
  utm_campaign: 'e.utm_campaign',
  utm_term: 'e.utm_term',
  utm_content: 'e.utm_content',
  country: 'e.country',
  region: 'e.region',
  city: 'e.city',
  browser: 'e.browser',
  browser_version: `CASE WHEN e.browser_version IS NULL THEN NULL ELSE e.browser || ' ' || e.browser_version END`,
  os: 'e.os',
  os_version: `CASE WHEN e.os_version IS NULL THEN NULL ELSE e.os || ' ' || e.os_version END`,
  device: 'e.device',
  screen: 'e.screen_size',
}
/** Session-level dimensions: filtered via the visit, not the event row. */
export const SESSION_DIMENSIONS: Record<string, string> = { entry_page: 's.entry_page', exit_page: 's.exit_page' }

export const OPS = ['is', 'is_not', 'contains', 'not_contains', 'matches', 'not_matches'] as const
export type Op = (typeof OPS)[number]
export interface FilterSpec {
  op: Op
  values: string[]
}
export type Filters = Record<string, FilterSpec>

export interface Range {
  from: string // YYYY-MM-DD, inclusive, in the site timezone
  to: string // YYYY-MM-DD, inclusive, in the site timezone
}
export type Interval = 'hour' | 'day' | 'month'

export const RESERVED = `('pageview','engagement')`

export function isFilterKey(k: string, feats: Features = features): boolean {
  return k in DIMENSIONS || k in SESSION_DIMENSIONS || k === 'goal' || active(propertyProviders, feats).some((p) => k.startsWith(p.prefix) && p.isValid(k))
}

/** Accepts `{dim: "v"}`, `{dim: ["a","b"]}` or `{dim: {op, values}}`; throws on anything unknown. */
export function normalizeFilters(raw: unknown, feats: Features = features): Filters {
  if (raw == null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('filters must be an object')
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > 20) throw new Error('too many filters')
  const out: Filters = {}
  for (const [k, v] of entries) {
    if (!isFilterKey(k, feats)) throw new Error(`unknown filter: ${k}`)
    let spec: FilterSpec
    if (typeof v === 'string') spec = { op: 'is', values: [v] }
    else if (Array.isArray(v)) spec = { op: 'is', values: v.map(String) }
    else if (v && typeof v === 'object') {
      const o = v as { op?: unknown; values?: unknown }
      const op = (o.op ?? 'is') as Op
      if (!OPS.includes(op)) throw new Error(`unknown operator: ${String(o.op)}`)
      const values = Array.isArray(o.values) ? o.values.map(String) : typeof o.values === 'string' ? [o.values] : []
      spec = { op, values }
    } else throw new Error(`invalid filter: ${k}`)
    if (!spec.values.length || spec.values.length > 20 || spec.values.some((x) => !x.length || x.length > 300)) throw new Error(`invalid values for filter ${k}`)
    if (k === 'goal') {
      if (spec.op !== 'is' && spec.op !== 'is_not') throw new Error('goal filter supports is / is_not only')
      if (spec.values.some((x) => !/^(event|page):.+/.test(x))) throw new Error('goal filter value must be event:<name> or page:<path>')
    }
    out[k] = spec
  }
  return out
}

export class Params {
  values: unknown[] = []
  add(v: unknown): string {
    this.values.push(v)
    return `$${this.values.length}`
  }
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, '\\$&')

/** SQL condition for `expr` against filter values. `(none)` matches NULL. */
function opCond(expr: string, spec: FilterSpec, p: Params): string {
  const base = spec.op.replace(/^(is_not|not_contains|not_matches)$/, (m) => (m === 'is_not' ? 'is' : m === 'not_contains' ? 'contains' : 'matches'))
  const negate = spec.op === 'is_not' || spec.op === 'not_contains' || spec.op === 'not_matches'
  let cond: string
  if (base === 'is') {
    const none = spec.values.includes('(none)') || spec.values.includes('Direct / None')
    const vals = spec.values.filter((v) => v !== '(none)' && v !== 'Direct / None')
    const parts: string[] = []
    if (vals.length) parts.push(`${expr} = ANY(${p.add(vals)}::text[])`)
    if (none) parts.push(`${expr} IS NULL`)
    cond = `(${parts.join(' OR ')})`
  } else {
    const pats = spec.values.map((v) => (base === 'contains' ? `%${likeEscape(v)}%` : likeEscape(v).replace(/\*/g, '%')))
    cond = `${expr} ILIKE ANY(${p.add(pats)}::text[])`
  }
  return negate ? `NOT coalesce(${cond}, false)` : cond
}

export interface Step {
  type: 'page' | 'event'
  value: string
  props?: Record<string, string> | null
}

/** SQL condition for a goal step against alias `a`. A trailing `*` in a page value is a prefix wildcard. */
export function stepCond(step: Step, p: Params, a = 'e', feats: Features = features): string {
  let c: string
  if (step.type === 'event') c = `${a}.name = ${p.add(step.value)}`
  else if (step.value.endsWith('*')) c = `(${a}.name = 'pageview' AND ${a}.pathname LIKE ${p.add(likeEscape(step.value.slice(0, -1)) + '%')})`
  else c = `(${a}.name = 'pageview' AND ${a}.pathname = ${p.add(step.value)})`
  for (const extra of active(stepConditions, feats)) {
    const x = extra.run(step, p, a)
    if (x) c = `(${c} AND ${x})`
  }
  return c
}

function rangeConds(a: string, siteId: number, range: Range, tz: string, p: Params) {
  const t = p.add(tz)
  return [
    `${a}.site_id = ${p.add(siteId)}`,
    `${a}.ts >= (${p.add(range.from)}::date)::timestamp AT TIME ZONE ${t}::text`,
    `${a}.ts < (${p.add(range.to)}::date + 1)::timestamp AT TIME ZONE ${t}::text`,
  ]
}

/** Builds the WHERE clause (alias `e`) for a site, date range and filters. Only whitelisted expressions are interpolated. */
export function buildWhere(ctx: Ctx, range: Range, filters: Filters, p = new Params()) {
  const conds = rangeConds('e', ctx.id, range, ctx.tz, p)
  for (const [k, spec] of Object.entries(filters)) {
    if (k === 'goal') {
      // visitors who completed the goal in the period; value is `event:Name` or `page:/path`
      if (spec.op !== 'is' && spec.op !== 'is_not') throw new Error('goal filter supports is / is_not only')
      const subs = spec.values.map((v) => {
        const i = v.indexOf(':')
        const type = v.slice(0, i)
        if (i < 1 || (type !== 'event' && type !== 'page')) throw new Error('goal filter value must be event:<name> or page:<path>')
        return `(${rangeConds('g', ctx.id, range, ctx.tz, p).join(' AND ')} AND ${stepCond({ type, value: v.slice(i + 1) }, p, 'g', ctx.features)})`
      })
      conds.push(`e.visitor_id ${spec.op === 'is' ? 'IN' : 'NOT IN'} (SELECT g.visitor_id FROM events g WHERE ${subs.join(' OR ')})`)
    } else if (k in SESSION_DIMENSIONS) {
      conds.push(`EXISTS (SELECT 1 FROM sessions s WHERE s.id = e.session_id AND ${opCond(SESSION_DIMENSIONS[k], spec, p)})`)
    } else if (active(propertyProviders, ctx.features).some((x) => k.startsWith(x.prefix))) {
      const provider = active(propertyProviders, ctx.features).find((x) => k.startsWith(x.prefix))!
      conds.push(opCond(provider.filterExpr(k, p), spec, p))
    } else {
      const expr = DIMENSIONS[k]
      if (!expr) throw new Error(`unknown filter: ${k}`)
      conds.push(opCond(`(${expr})`, spec, p))
    }
  }
  return { where: conds.join(' AND '), params: p }
}

export function previousRange(range: Range): Range {
  const from = Date.parse(range.from)
  const to = Date.parse(range.to)
  const days = Math.round((to - from) / 86400000) + 1
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
  return { from: iso(from - days * 86400000), to: iso(from - 86400000) }
}

const round1 = (n: number) => Math.round(n * 10) / 10

// A visit is a bounce when it contains exactly one event (engagement pings are never counted as events).
const BOUNCE = `avg(CASE WHEN s.events = 1 THEN 1 ELSE 0 END) * 100`
const DURATION = `avg(extract(epoch FROM s.last_seen - s.started_at))`

export interface Aggregate {
  visitors: number
  pageviews: number
  visits: number
  views_per_visit: number
  bounce_rate: number
  visit_duration: number
  time_on_page: number
  scroll_depth: number
  /** added by optional enrichers (revenue) */
  revenue?: number
  currency?: string | null
}

export async function aggregate(ctx: Ctx, range: Range, filters: Filters): Promise<Aggregate> {
  const { where, params } = buildWhere(ctx, range, filters)
  const ev = await pool.query(
    `SELECT count(DISTINCT e.visitor_id)::int AS visitors, count(*)::int AS pageviews
       FROM events e WHERE ${where} AND e.name = 'pageview'`,
    params.values,
  )
  const ss = await pool.query(
    `SELECT count(*)::int AS visits, coalesce(${BOUNCE}, 0)::float AS bounce_rate, coalesce(${DURATION}, 0)::float AS visit_duration
       FROM sessions s
      WHERE s.id IN (SELECT DISTINCT e.session_id FROM events e WHERE ${where} AND e.name = 'pageview')`,
    params.values,
  )
  const en = await pool.query(
    `SELECT coalesce(sum(e.engagement_ms), 0)::float / 1000.0 AS engaged_seconds, coalesce(avg(e.scroll_depth), 0)::float AS scroll_depth
       FROM events e WHERE ${where} AND e.name = 'engagement'`,
    params.values,
  )
  const extra = Object.assign({}, ...(await Promise.all(active(aggregateEnrichers, ctx.features).map((f) => f.run({ ctx, range, filters })))))
  const visits = ss.rows[0].visits as number
  const pageviews = ev.rows[0].pageviews as number
  return {
    ...ev.rows[0],
    ...ss.rows[0],
    ...extra,
    scroll_depth: Math.round(en.rows[0].scroll_depth),
    views_per_visit: visits ? round1(pageviews / visits) : 0,
    // time on page = foreground seconds reported by the tracker, averaged over pageviews
    time_on_page: pageviews ? round1(en.rows[0].engaged_seconds / pageviews) : 0,
  }
}

async function totalVisitors(ctx: Ctx, range: Range, filters: Filters): Promise<number> {
  const { where, params } = buildWhere(ctx, range, filters)
  const { rows } = await pool.query(`SELECT count(DISTINCT e.visitor_id)::int AS n FROM events e WHERE ${where} AND e.name = 'pageview'`, params.values)
  return rows[0].n
}

export async function timeseries(ctx: Ctx, range: Range, filters: Filters, interval: Interval) {
  const { where, params } = buildWhere(ctx, range, filters)
  const tz = params.add(ctx.tz) + '::text'
  const from = params.add(range.from)
  const to = params.add(range.to)
  const fmt = interval === 'hour' ? `YYYY-MM-DD"T"HH24":00:00"` : interval === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM-"01"'
  // the series is generated on local (naive) timestamps so empty buckets are zero-filled in the site timezone
  const { rows } = await pool.query(
    `WITH pv AS (
       SELECT date_trunc('${interval}', e.ts AT TIME ZONE ${tz}) AS b, e.visitor_id, e.session_id
         FROM events e WHERE ${where} AND e.name = 'pageview'),
     a AS (SELECT b, count(DISTINCT visitor_id)::int AS visitors, count(*)::int AS pageviews, count(DISTINCT session_id)::int AS visits FROM pv GROUP BY b),
     q AS (SELECT x.b, ${BOUNCE} AS bounce_rate, ${DURATION} AS visit_duration
             FROM (SELECT DISTINCT b, session_id FROM pv) x JOIN sessions s ON s.id = x.session_id GROUP BY x.b),
     series AS (SELECT generate_series(
                  date_trunc('${interval}', ${from}::date::timestamp),
                  date_trunc('${interval}', ${to}::date::timestamp + interval '1 day' - interval '1 second'),
                  interval '1 ${interval}') AS b)
     SELECT to_char(series.b, '${fmt}') AS date,
            coalesce(a.visitors, 0) AS visitors, coalesce(a.pageviews, 0) AS pageviews, coalesce(a.visits, 0) AS visits,
            coalesce(q.bounce_rate, 0)::float AS bounce_rate, coalesce(q.visit_duration, 0)::float AS visit_duration
       FROM series LEFT JOIN a ON a.b = series.b LEFT JOIN q ON q.b = series.b ORDER BY series.b`,
    params.values,
  )
  return rows.map((r) => ({ ...r, views_per_visit: r.visits ? round1(r.pageviews / r.visits) : 0 }))
}

export interface BreakdownOpts {
  limit?: number
  /** for `prop:<key>` breakdowns: only count this event */
  event?: string
}

/**
 * Breakdown of a dimension (`page`, `source`, …), of session entry/exit pages, of custom events (`event`),
 * or of a optional keyed property (see `propertyProviders`). Dimension rows carry visitors, pageviews, visits, bounce rate,
 * visit duration and % of visitors; event rows carry visitors, events and conversion rate.
 */
export async function breakdown(ctx: Ctx, range: Range, filters: Filters, property: string, opts: BreakdownOpts = {}) {
  const limit = Math.min(opts.limit ?? 100, 500)
  const { where, params } = buildWhere(ctx, range, filters)
  const total = await totalVisitors(ctx, range, filters)
  const pct = (n: number) => (total ? round1((n / total) * 100) : 0)

  if (property === 'event') {
    const { rows } = await pool.query(
      `SELECT e.name AS value, count(DISTINCT e.visitor_id)::int AS visitors, count(*)::int AS events
         FROM events e WHERE ${where} AND e.name NOT IN ${RESERVED}
        GROUP BY 1 ORDER BY visitors DESC, events DESC LIMIT ${limit}`,
      params.values,
    )
    const out = rows.map((r) => ({ ...r, conversion_rate: pct(r.visitors) })) as Record<string, any>[]
    for (const f of active(breakdownEnrichers, ctx.features)) await f.run({ ctx, range, filters, property, rows: out })
    return out
  }

  const provider = active(propertyProviders, ctx.features).find((x) => property.startsWith(x.prefix))
  if (provider) {
    if (!provider.isValid(property)) throw new Error(`unknown property: ${property}`)
    const out = await provider.breakdown({ ctx, range, filters, property, event: opts.event, limit, pct })
    for (const f of active(breakdownEnrichers, ctx.features)) await f.run({ ctx, range, filters, property, event: opts.event, rows: out })
    return out
  }

  if (property in SESSION_DIMENSIONS) {
    const col = SESSION_DIMENSIONS[property]
    const { rows } = await pool.query(
      `SELECT coalesce(${col}, '(none)') AS value, count(DISTINCT s.visitor_id)::int AS visitors, count(*)::int AS visits,
              sum(s.pageviews)::int AS pageviews, coalesce(${BOUNCE}, 0)::float AS bounce_rate, coalesce(${DURATION}, 0)::float AS visit_duration
         FROM sessions s
        WHERE s.id IN (SELECT DISTINCT e.session_id FROM events e WHERE ${where} AND e.name = 'pageview')
        GROUP BY 1 ORDER BY visitors DESC, visits DESC LIMIT ${limit}`,
      params.values,
    )
    return rows.map((r) => ({ ...r, percentage: pct(r.visitors) }))
  }

  const expr = DIMENSIONS[property]
  if (!expr) throw new Error(`unknown property: ${property}`)
  const none = property === 'source' ? 'Direct / None' : '(none)'
  const withEngagement = property === 'page'
  const { rows } = await pool.query(
    `WITH pv AS (SELECT (${expr}) AS value, e.visitor_id, e.session_id FROM events e WHERE ${where} AND e.name = 'pageview'),
          a AS (SELECT value, count(DISTINCT visitor_id)::int AS visitors, count(*)::int AS pageviews, count(DISTINCT session_id)::int AS visits FROM pv GROUP BY value),
          q AS (SELECT x.value, ${BOUNCE} AS bounce_rate, ${DURATION} AS visit_duration
                  FROM (SELECT DISTINCT value, session_id FROM pv) x JOIN sessions s ON s.id = x.session_id GROUP BY x.value)
          ${withEngagement ? `, g AS (SELECT e.pathname AS value, sum(e.engagement_ms) / 1000.0 AS engaged_seconds, avg(e.scroll_depth) AS scroll_depth FROM events e WHERE ${where} AND e.name = 'engagement' GROUP BY 1)` : ''}
     SELECT coalesce(a.value, '${none}') AS value, a.visitors, a.pageviews, a.visits,
            coalesce(q.bounce_rate, 0)::float AS bounce_rate, coalesce(q.visit_duration, 0)::float AS visit_duration
            ${withEngagement ? ', (g.engaged_seconds / nullif(a.pageviews, 0))::float AS time_on_page, round(g.scroll_depth)::float AS scroll_depth' : ''}
       FROM a LEFT JOIN q ON q.value IS NOT DISTINCT FROM a.value
            ${withEngagement ? 'LEFT JOIN g ON g.value IS NOT DISTINCT FROM a.value' : ''}
      ORDER BY a.visitors DESC, a.pageviews DESC LIMIT ${limit}`,
    params.values,
  )
  return rows.map((r) => ({ ...r, percentage: pct(r.visitors) }))
}

export async function realtime(siteId: number) {
  const { rows } = await pool.query(
    `SELECT count(DISTINCT visitor_id)::int AS visitors FROM events
      WHERE site_id = $1 AND ts > now() - interval '5 minutes' AND name <> 'engagement'`,
    [siteId],
  )
  return rows[0].visitors as number
}

/** Last 30 minutes of activity for the Live tab. Bounded by time and never exposes visitor ids or properties. */
export async function liveView(siteId: number) {
  const win = `site_id = $1 AND ts > now() - interval '30 minutes' AND name <> 'engagement'`
  const top = (col: string) =>
    pool.query(
      `SELECT ${col} AS value, count(DISTINCT visitor_id)::int AS visitors FROM events
        WHERE site_id = $1 AND ts > now() - interval '5 minutes' AND name <> 'engagement' AND ${col} IS NOT NULL AND ${col} <> ''
        GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 8`,
      [siteId],
    )
  const [visitors, minutes, pages, sources, countries, devices, recent] = await Promise.all([
    realtime(siteId),
    pool.query(
      `SELECT to_char(m, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS minute, coalesce(v.visitors, 0)::int AS visitors, coalesce(v.pageviews, 0)::int AS pageviews
         FROM generate_series(date_trunc('minute', now() - interval '29 minutes'), date_trunc('minute', now()), interval '1 minute') m
         LEFT JOIN (SELECT date_trunc('minute', ts) AS t, count(DISTINCT visitor_id) AS visitors, count(*) FILTER (WHERE name = 'pageview') AS pageviews
                      FROM events WHERE ${win} GROUP BY 1) v ON v.t = m
        ORDER BY m`,
      [siteId],
    ),
    top('pathname'),
    top('referrer_source'),
    top('country'),
    top('device'),
    pool.query(
      `SELECT ts, name, pathname, country, device FROM events WHERE ${win} ORDER BY ts DESC, id DESC LIMIT 20`,
      [siteId],
    ),
  ])
  return { visitors, minutes: minutes.rows, pages: pages.rows, sources: sources.rows, countries: countries.rows, devices: devices.rows, recent: recent.rows }
}

/** Timezone, first day with data and "today" in the site timezone (drives presets such as "All time"). */
export async function siteMeta(ctx: Ctx) {
  const { rows } = await pool.query(
    `SELECT to_char((now() AT TIME ZONE $2::text)::date, 'YYYY-MM-DD') AS today,
            to_char((SELECT min(ts) FROM events WHERE site_id = $1) AT TIME ZONE $2::text, 'YYYY-MM-DD') AS first_date`,
    [ctx.id, ctx.tz],
  )
  return { timezone: ctx.tz, today: rows[0].today as string, first_date: (rows[0].first_date as string | null) ?? rows[0].today }
}

export async function goalStats(
  ctx: Ctx,
  range: Range,
  filters: Filters,
  goals: { id: number; type: 'event' | 'page'; value: string; props: Record<string, string> | null }[],
) {
  const total = await totalVisitors(ctx, range, filters)
  const out: Record<string, any>[] = []
  for (const g of goals) {
    const { where, params } = buildWhere(ctx, range, filters)
    const { rows } = await pool.query(
      `SELECT count(DISTINCT e.visitor_id)::int AS visitors, count(*)::int AS events
         FROM events e WHERE ${where} AND ${stepCond(g, params, 'e', ctx.features)}`,
      params.values,
    )
    out.push({
      id: g.id,
      type: g.type,
      value: g.value,
      props: g.props,
      visitors: rows[0].visitors as number,
      events: rows[0].events as number,
      conversion_rate: total ? Math.round((rows[0].visitors / total) * 1000) / 10 : 0,
    })
  }
  for (const f of active(goalEnrichers, ctx.features)) await f.run({ ctx, range, filters, goals, rows: out })
  return out
}
