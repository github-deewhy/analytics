import { pool } from '../db.js'
import { getSalt, hashVisitor } from './identity.js'
import { channelOf, lookupLocation, parseReferrer, parseUA, parseUtm, screenSize, stripWww } from './enrich.js'

export const SESSION_WINDOW_MINUTES = 30

export interface IncomingEvent {
  name: string
  url: string
  referrer?: string
  props?: Record<string, unknown>
  /** viewport width in px, classed into Mobile/Tablet/Laptop/Desktop */
  width?: number | null
  /** revenue attached to a (goal) event */
  revenue?: { amount: number | string; currency?: string | null } | null
  /** engagement events only: foreground time on the page (ms) and max scroll depth (%) */
  engagementMs?: number | null
  scrollDepth?: number | null
}

/** Reserved name of the internal time-on-page / scroll-depth event. It never counts as a visit interaction. */
export const ENGAGEMENT = 'engagement'

export function cleanRevenue(r: IncomingEvent['revenue']): { amount: number; currency: string | null } | null {
  if (!r) return null
  const amount = typeof r.amount === 'string' ? Number(r.amount) : r.amount
  if (!Number.isFinite(amount) || Math.abs(amount) >= 1e11) return null
  const currency = typeof r.currency === 'string' && /^[A-Za-z]{3}$/.test(r.currency) ? r.currency.toUpperCase() : null
  return { amount: Math.round(amount * 100) / 100, currency }
}

export function cleanProps(p: Record<string, unknown> | undefined): Record<string, string | number | boolean> | null {
  if (!p) return null
  const out: Record<string, string | number | boolean> = {}
  for (const [k, v] of Object.entries(p).slice(0, 30)) {
    if (typeof v === 'string') out[k.slice(0, 100)] = v.slice(0, 300)
    else if (typeof v === 'number' || typeof v === 'boolean') out[k.slice(0, 100)] = v
  }
  return Object.keys(out).length ? out : null
}

export async function recordEvent(
  site: { id: number; domain: string },
  ev: IncomingEvent,
  ip: string,
  ua: string,
  at: Date = new Date(),
): Promise<boolean> {
  let url: URL
  try {
    url = new URL(ev.url)
  } catch {
    return false
  }
  const salt = await getSalt(at.toISOString().slice(0, 10))
  const visitor = hashVisitor(salt, site.domain, ip, ua)
  const { browser, os, device, browser_version, os_version } = parseUA(ua)
  const ref = parseReferrer(ev.referrer, url.hostname)
  const utm = parseUtm(url)
  const loc = await lookupLocation(ip)
  const pathname = (url.pathname || '/').slice(0, 500)
  const isPageview = ev.name === 'pageview'
  const isEngagement = ev.name === ENGAGEMENT
  const revenue = isPageview || isEngagement ? null : cleanRevenue(ev.revenue)
  const channel = channelOf({ utm_source: utm.utm_source, utm_medium: utm.utm_medium, source: ref.source })

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${site.id}:${visitor}`])
    // Engagement pings only extend the visit's end time. They never create a session and never count as
    // pageviews or interactions, so they cannot turn a bounce into a non-bounce.
    const upd = await client.query(
      isEngagement
        ? `UPDATE sessions SET last_seen = GREATEST(last_seen, $3)
            WHERE id = (SELECT id FROM sessions
                         WHERE site_id = $1 AND visitor_id = $2
                           AND last_seen > $3::timestamptz - make_interval(mins => $4)
                         ORDER BY last_seen DESC LIMIT 1)
            RETURNING id`
        : `UPDATE sessions SET last_seen = $3, exit_page = $4,
                  pageviews = pageviews + $5, events = events + 1
            WHERE id = (SELECT id FROM sessions
                         WHERE site_id = $1 AND visitor_id = $2
                           AND last_seen > $3::timestamptz - make_interval(mins => $6)
                         ORDER BY last_seen DESC LIMIT 1)
            RETURNING id`,
      isEngagement
        ? [site.id, visitor, at, SESSION_WINDOW_MINUTES]
        : [site.id, visitor, at, pathname, isPageview ? 1 : 0, SESSION_WINDOW_MINUTES],
    )
    let sessionId: string
    if (upd.rowCount) sessionId = upd.rows[0].id
    else if (isEngagement) {
      await client.query('ROLLBACK')
      return false
    } else {
      const ins = await client.query(
        `INSERT INTO sessions(site_id, visitor_id, started_at, last_seen, entry_page, exit_page, pageviews, events)
         VALUES ($1,$2,$3,$3,$4,$4,$5,1) RETURNING id`,
        [site.id, visitor, at, pathname, isPageview ? 1 : 0],
      )
      sessionId = ins.rows[0].id
    }
    const eng = isEngagement
      ? { ms: Math.max(0, Math.min(Math.round(ev.engagementMs ?? 0), 6 * 3600_000)), sd: Math.max(0, Math.min(Math.round(ev.scrollDepth ?? 0), 100)) }
      : { ms: null, sd: null }
    await client.query(
      `INSERT INTO events(site_id, ts, name, hostname, pathname, referrer, referrer_source,
                          utm_source, utm_medium, utm_campaign, utm_term, utm_content, channel,
                          browser, browser_version, os, os_version, device, screen_size,
                          country, region, city, visitor_id, session_id, props,
                          revenue, currency, engagement_ms, scroll_depth)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29)`,
      [
        site.id, at, ev.name.slice(0, 120), stripWww(url.hostname), pathname, ref.referrer, ref.source,
        utm.utm_source, utm.utm_medium, utm.utm_campaign, utm.utm_term, utm.utm_content, channel,
        browser, browser_version, os, os_version, device, screenSize(ev.width),
        loc.country, loc.region, loc.city, visitor, sessionId, cleanProps(ev.props),
        revenue?.amount ?? null, revenue?.currency ?? null, eng.ms, eng.sd,
      ],
    )
    await client.query('COMMIT')
    return true
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    client.release()
  }
}
