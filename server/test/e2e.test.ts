import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'

process.env.TRACK_LOCALHOST = 'false'
process.env.SECURE_COOKIES = 'false'
process.env.ALLOW_REGISTRATION = 'false'
process.env.LOG_LEVEL = 'silent'
process.env.INTEGRATIONS_DIR = '../integrations'
process.env.TRACKER_FILE = '../tracker/script.js'
process.env.KEY_ENCRYPTION_SECRET = 'e2e-test-secret-0123456789'

// The suite DROPs the public schema, so it only runs against the throwaway test database
// (docker compose --profile test), never against a real DATABASE_URL.
const hasDb = !!process.env.DATABASE_URL && process.env.ALLOW_DESTRUCTIVE_TESTS === 'true'
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36'
const IP = '203.0.113.77'
const today = new Date().toISOString().slice(0, 10)

describe.skipIf(!hasDb)('end to end', () => {
  let app: FastifyInstance
  let pool: typeof import('../src/db.js').pool
  let cookie = ''
  const headers = () => ({ cookie, origin: 'http://app.test', host: 'app.test' })

  const hit = (n: string, path: string, opts: { ua?: string; ip?: string; ref?: string; domain?: string; host?: string; props?: object } = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/event',
      headers: { 'content-type': 'text/plain', 'user-agent': opts.ua ?? CHROME, 'x-forwarded-for': opts.ip ?? IP },
      payload: JSON.stringify({ n, u: `https://${opts.host ?? 'example.com'}${path}`, d: opts.domain ?? 'example.com', r: opts.ref ?? null, p: opts.props ?? null }),
    })
  const api = async (method: string, url: string, payload?: unknown) => {
    const r = await app.inject({ method: method as any, url, headers: headers(), payload: payload as any })
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null, res: r }
  }

  beforeAll(async () => {
    const db = await import('../src/db.js')
    pool = db.pool
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
    await db.migrate()
    app = await (await import('../src/app.js')).buildApp()
  })
  afterAll(async () => {
    await app?.close()
    await pool?.end()
  })

  it('first user can register, second cannot', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/register', headers: { origin: 'http://app.test', host: 'app.test' }, payload: { email: 'A@x.io', password: 'password123' } })
    expect(r.statusCode).toBe(200)
    cookie = String(r.headers['set-cookie']).split(';')[0]
    const r2 = await app.inject({ method: 'POST', url: '/api/auth/register', headers: { origin: 'http://app.test', host: 'app.test' }, payload: { email: 'b@x.io', password: 'password123' } })
    expect(r2.statusCode).toBe(403)
  })

  it('rejects cross-origin writes and unauthenticated reads', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/sites', headers: { cookie, origin: 'https://evil.com', host: 'app.test' }, payload: { domain: 'evil.com' } })
    expect(r.statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: '/api/sites' })).statusCode).toBe(401)
  })

  it('creates a site and ingests events without cookies or raw IPs', async () => {
    const s = await api('POST', '/api/sites', { domain: 'https://www.Example.com/' })
    expect(s.body.domain).toBe('example.com')

    const r1 = await hit('pageview', '/', { ref: 'https://www.google.com/search' })
    expect(r1.statusCode).toBe(202)
    expect(r1.headers['set-cookie']).toBeUndefined()
    await hit('pageview', '/pricing')
    await hit('Signup', '/pricing', { props: { plan: 'pro' } })
    await hit('pageview', '/', { ip: '198.51.100.9', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1' })

    // dropped silently: bots, localhost, unknown sites
    await hit('pageview', '/', { ua: 'Googlebot/2.1' })
    await hit('pageview', '/', { host: 'localhost:3000' })
    await hit('pageview', '/', { domain: 'unknown.com' })
    expect((await hit('pageview', '/', { domain: 'unknown.com' })).statusCode).toBe(202)

    const { rows } = await pool.query('SELECT * FROM events')
    expect(rows).toHaveLength(4)
    const dump = JSON.stringify(rows) + JSON.stringify((await pool.query('SELECT * FROM sessions')).rows)
    expect(dump).not.toContain(IP)
    expect(dump).not.toContain('198.51.100.9')
  })

  it('groups events into sessions', async () => {
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions')
    expect(rows[0].n).toBe(2)
  })

  it('computes aggregate stats', async () => {
    const r = await api('GET', `/api/stats/example.com/aggregate?from=${today}&to=${today}`)
    expect(r.status).toBe(200)
    expect(r.body.current.visitors).toBe(2)
    expect(r.body.current.pageviews).toBe(3)
    expect(r.body.current.visits).toBe(2)
    expect(r.body.current.bounce_rate).toBe(50) // iPhone session is a bounce
  })

  it('applies filters and breakdowns', async () => {
    const f = encodeURIComponent(JSON.stringify({ device: 'Mobile' }))
    const r = await api('GET', `/api/stats/example.com/aggregate?from=${today}&to=${today}&filters=${f}`)
    expect(r.body.current.visitors).toBe(1)
    const src = await api('GET', `/api/stats/example.com/breakdown?property=source&from=${today}&to=${today}`)
    expect(src.body.map((x: any) => x.value).sort()).toEqual(['Direct / None', 'Google'])
    const ev = await api('GET', `/api/stats/example.com/breakdown?property=event&from=${today}&to=${today}`)
    expect(ev.body).toHaveLength(1)
    expect(ev.body[0]).toMatchObject({ value: 'Signup', visitors: 1, events: 1, conversion_rate: 50 })
    expect((await api('GET', `/api/stats/example.com/breakdown?property=evil&from=${today}&to=${today}`)).status).toBe(400)
    expect((await api('GET', `/api/stats/example.com/aggregate?from=${today}&to=${today}&filters=${encodeURIComponent('{"x;y":"1"}')}`)).status).toBe(400)
  })

  it('returns a filled timeseries', async () => {
    const r = await api('GET', `/api/stats/example.com/timeseries?interval=hour&from=${today}&to=${today}`)
    expect(r.body).toHaveLength(24)
    expect(r.body[0]).toHaveProperty('visits')
    expect(r.body.reduce((a: number, b: any) => a + b.pageviews, 0)).toBe(3)
  })

  it('reports realtime visitors', async () => {
    expect((await api('GET', '/api/stats/example.com/realtime')).body.visitors).toBe(2)
  })

  it('supports goals', async () => {
    const site = (await api('GET', '/api/sites')).body[0]
    await api('POST', `/api/sites/${site.id}/goals`, { type: 'event', value: 'Signup' })
    await api('POST', `/api/sites/${site.id}/goals`, { type: 'page', value: '/pri*' })
    const goals = await api('GET', `/api/stats/example.com/goals?from=${today}&to=${today}`)
    expect(goals.body.map((g: any) => [g.value, g.visitors, g.conversion_rate])).toEqual([['Signup', 1, 50], ['/pri*', 1, 50]])
  })

  it('saves, replaces and deletes segments', async () => {
    const site = (await api('GET', '/api/sites')).body[0]
    const url = `/api/sites/${site.id}/segments`
    const a = await api('POST', url, { name: 'Germans', filters: { country: 'DE' } })
    expect(a.status).toBe(200)
    expect(a.body.filters).toEqual({ country: { op: 'is', values: ['DE'] } })
    // same name replaces
    const b = await api('POST', url, { name: 'Germans', filters: { country: ['DE', 'AT'], browser: { op: 'is_not', values: ['Firefox'] } } })
    expect(b.body.id).toBe(a.body.id)
    expect((await api('GET', url)).body).toHaveLength(1)
    // validation: unknown filter, empty filter set, missing name
    expect((await api('POST', url, { name: 'Bad', filters: { nope: 'x' } })).status).toBe(400)
    expect((await api('POST', url, { name: 'Empty', filters: {} })).status).toBe(400)
    expect((await api('POST', url, { filters: { country: 'DE' } })).status).toBe(400)
    // not someone else's site
    expect((await api('GET', '/api/sites/999999/segments')).status).toBe(404)
    expect((await api('POST', '/api/sites/999999/segments', { name: 'x', filters: { country: 'DE' } })).status).toBe(404)
    // owner only: no session, no access
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
    expect((await api('DELETE', `${url}/${a.body.id}`)).status).toBe(200)
    expect((await api('GET', url)).body).toHaveLength(0)
  })

  it('annotations: owner writes, shared links read, deleted with the site', async () => {
    const site = (await api('GET', '/api/sites')).body[0]
    const url = `/api/sites/${site.id}/annotations`
    const a = await api('POST', url, { date: today, text: 'Launch' })
    expect(a.body).toMatchObject({ date: today, text: 'Launch' })
    expect((await api('POST', url, { date: '2026-02-30', text: 'x' })).status).toBe(400)
    expect((await api('POST', url, { date: today, text: '' })).status).toBe(400)
    expect((await api('POST', url, { date: 'tomorrow', text: 'x' })).status).toBe(400)
    expect((await api('GET', '/api/sites/999999/annotations')).status).toBe(404)
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
    const read = `/api/stats/example.com/annotations?from=${today}&to=${today}`
    expect((await api('GET', read)).body.map((n: any) => n.text)).toEqual(['Launch'])
    expect((await api('GET', `/api/stats/example.com/annotations?from=2000-01-01&to=2000-01-02`)).body).toEqual([])
    const { token } = (await api('POST', `/api/sites/${site.id}/share`)).body
    expect((await app.inject({ method: 'GET', url: `${read}&token=${token}` })).json()).toHaveLength(1)
    // shared links cannot write
    expect((await app.inject({ method: 'POST', url, headers: { origin: 'http://app.test', host: 'app.test' }, payload: { date: today, text: 'hack' } })).statusCode).toBe(401)
    await api('DELETE', `/api/sites/${site.id}/share`)
    expect((await api('DELETE', `${url}/${a.body.id}`)).status).toBe(200)
    expect((await api('GET', url)).body).toHaveLength(0)
    // cascade: a note on a throwaway site goes when the site does
    const tmp = (await api('POST', '/api/sites', { domain: 'cascade.example.org' })).body
    await api('POST', `/api/sites/${tmp.id}/annotations`, { date: today, text: 'bye' })
    await api('POST', `/api/sites/${tmp.id}/segments`, { name: 's', filters: { country: 'DE' } })
    await api('DELETE', `/api/sites/${tmp.id}`)
    expect((await pool.query('SELECT (SELECT count(*) FROM annotations WHERE site_id = $1) + (SELECT count(*) FROM segments WHERE site_id = $1) AS n', [tmp.id])).rows[0].n).toBe('0')
  })

  it('shared links grant read-only access and can be revoked', async () => {
    const site = (await api('GET', '/api/sites')).body[0]
    const url = `/api/stats/example.com/aggregate?from=${today}&to=${today}`
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404)
    const { token } = (await api('POST', `/api/sites/${site.id}/share`)).body
    expect((await app.inject({ method: 'GET', url: `${url}&token=${token}` })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: `${url}&token=wrong` })).statusCode).toBe(404)
    await api('DELETE', `/api/sites/${site.id}/share`)
    expect((await app.inject({ method: 'GET', url: `${url}&token=${token}` })).statusCode).toBe(404)
  })

  it('API keys authenticate the Stats API', async () => {
    const k = await api('POST', '/api/keys', { name: 'ci' })
    expect(k.body.key).toMatch(/^ak_/)
    const r = await app.inject({ method: 'GET', url: `/api/stats/example.com/aggregate?from=${today}&to=${today}`, headers: { authorization: `Bearer ${k.body.key}` } })
    expect(r.statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: `/api/stats/example.com/aggregate?from=${today}&to=${today}`, headers: { authorization: 'Bearer nope' } })).statusCode).toBe(404)
  })

  // ---------------------------------------------------------------- extended analytics features
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1'
  const IP_B = '198.51.100.9'
  const raw = (payload: object, opts: { ua?: string; ip?: string } = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/event',
      headers: { 'content-type': 'text/plain', 'user-agent': opts.ua ?? CHROME, 'x-forwarded-for': opts.ip ?? IP },
      payload: JSON.stringify({ d: 'example.com', ...payload }),
    })
  const range = `from=${today}&to=${today}`
  const eventCount = async () => (await pool.query('SELECT count(*)::int AS n FROM events')).rows[0].n as number

  it('does not record visits from a site\'s excluded IP addresses', async () => {
    const site = (await api('GET', '/api/sites')).body[0]
    const url = `/api/sites/${site.id}/ignore-ips`
    expect((await api('PUT', url, { ips: ['1.2.3.4/40'] })).status).toBe(400)
    expect((await api('PUT', url, { ips: ['nonsense'] })).status).toBe(400)
    const saved = await api('PUT', url, { ips: [' 192.0.2.50 ', '198.18.0.0/15', '2001:db8:1:2::/64'] })
    expect(saved.body.ignore_ips).toEqual(['192.0.2.50', '198.18.0.0/15', '2001:db8:1:2::/64'])
    expect((await api('GET', '/api/sites')).body[0].ignore_ips).toHaveLength(3)

    const before = await eventCount()
    for (const ip of ['192.0.2.50', '::ffff:192.0.2.50', '198.19.4.4', '2001:db8:1:2:aaaa::1']) expect((await hit('pageview', '/', { ip })).statusCode).toBe(202)
    expect(await eventCount()).toBe(before)

    const mine = await app.inject({ method: 'GET', url: '/api/my-ip', headers: { ...headers(), 'x-forwarded-for': '2001:db8::5:6:7:8' } })
    expect(mine.json().suggested).toBe('2001:db8:0:0::/64')
    expect((await app.inject({ method: 'GET', url: '/api/my-ip' })).statusCode).toBe(401)

    await api('PUT', url, { ips: [] })
    await hit('pageview', '/', { ip: '192.0.2.50' })
    expect(await eventCount()).toBe(before + 1)
    await pool.query('DELETE FROM events WHERE id = (SELECT max(id) FROM events)')
    await pool.query('DELETE FROM sessions WHERE id = (SELECT max(id) FROM sessions)')
  })

  it('live report shows the last 30 minutes without visitor ids', async () => {
    const r = await api('GET', '/api/stats/example.com/live')
    expect(r.status).toBe(200)
    expect(r.body.minutes).toHaveLength(30)
    expect(r.body.visitors).toBeGreaterThan(0)
    expect(r.body.pages.length).toBeGreaterThan(0)
    expect(r.body.recent.length).toBeGreaterThan(0)
    expect(Object.keys(r.body.recent[0]).sort()).toEqual(['country', 'device', 'name', 'pathname', 'ts'])
    expect(r.body.recent.some((e: any) => e.name === 'engagement')).toBe(false)
    expect((await app.inject({ method: 'GET', url: '/api/stats/example.com/live' })).statusCode).toBe(404)
  })

  it('serves the WordPress plugin zip with this server\'s address', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/integrations/wordpress.zip', headers: { host: 'stats.example.org', 'x-forwarded-proto': 'https' } })
    expect(r.statusCode).toBe(200)
    expect(r.headers['content-type']).toBe('application/zip')
    const text = r.rawPayload.toString('latin1')
    expect(text).toContain('cookieless-analytics/cookieless-analytics.php')
    expect(text).toContain('{"server_url":"https://stats.example.org"}')
    const bad = await app.inject({ method: 'GET', url: '/api/integrations/wordpress.zip', headers: { host: 'x.test/<?php evil' } })
    expect(bad.rawPayload.toString('latin1')).not.toContain('evil')
  })

  it('engagement pings carry time on page and never change bounce, visits, realtime or custom events', async () => {
    const before = await eventCount()
    // no active session for this visitor -> dropped
    await raw({ n: 'engagement', u: 'https://example.com/pricing', e: 5000, sd: 10 }, { ip: '192.0.2.200' })
    expect(await eventCount()).toBe(before)

    await raw({ n: 'engagement', u: 'https://example.com/pricing', e: 12000, sd: 60 })
    expect(await eventCount()).toBe(before + 1)
    const a = (await api('GET', `/api/stats/example.com/aggregate?${range}`)).body.current
    expect(a.bounce_rate).toBe(50)
    expect(a.visits).toBe(2)
    expect(a.pageviews).toBe(3)
    expect(a.time_on_page).toBe(4) // 12 s over 3 pageviews
    expect(a.scroll_depth).toBe(60)
    expect((await pool.query("SELECT events, pageviews FROM sessions ORDER BY id")).rows).toEqual([{ events: 3, pageviews: 2 }, { events: 1, pageviews: 1 }])
    expect((await api('GET', '/api/stats/example.com/realtime')).body.visitors).toBe(2)
    const ev = await api('GET', `/api/stats/example.com/breakdown?property=event&${range}`)
    expect(ev.body.map((x: any) => x.value)).toEqual(['Signup'])
    const pages = (await api('GET', `/api/stats/example.com/breakdown?property=page&${range}`)).body
    expect(pages.find((r: any) => r.value === '/pricing')).toMatchObject({ time_on_page: 12, scroll_depth: 60 })
  })

  it('ingests revenue events and counts them in goals', async () => {
    await raw({ n: 'Purchase', u: 'https://example.com/', v: { amount: '29.90', currency: 'eur' }, p: { plan: 'team' } }, { ip: IP_B, ua: IPHONE })
    await raw({ n: 'Purchase', u: 'https://example.com/', v: { amount: 'abc', currency: 'EUR' } }, { ip: IP_B, ua: IPHONE }) // invalid amount ignored
    const site = (await api('GET', '/api/sites')).body[0]
    await api('POST', `/api/sites/${site.id}/goals`, { type: 'event', value: 'Purchase' })
    const goals = (await api('GET', `/api/stats/example.com/goals?${range}`)).body
    const g = goals.find((x: any) => x.value === 'Purchase')
    expect(g).toMatchObject({ visitors: 1, events: 2 })
  })

  it('reports entry and exit pages, channels and per-row metrics', async () => {
    const entry = (await api('GET', `/api/stats/example.com/breakdown?property=entry_page&${range}`)).body
    expect(entry).toHaveLength(1)
    expect(entry[0]).toMatchObject({ value: '/', visitors: 2, visits: 2, percentage: 100 })
    const exit = (await api('GET', `/api/stats/example.com/breakdown?property=exit_page&${range}`)).body
    expect(exit.map((r: any) => [r.value, r.visitors]).sort()).toEqual([['/', 1], ['/pricing', 1]])
    const ch = (await api('GET', `/api/stats/example.com/breakdown?property=channel&${range}`)).body
    expect(ch.map((r: any) => r.value).sort()).toEqual(['Direct', 'Organic Search'])
    const pages = (await api('GET', `/api/stats/example.com/breakdown?property=page&${range}`)).body
    const root = pages.find((r: any) => r.value === '/')
    expect(root).toMatchObject({ visitors: 2, pageviews: 2, visits: 2, percentage: 100 })
    expect(root.bounce_rate).toBe(0) // B's visit now holds a Purchase event
    const mv = (await api('GET', `/api/stats/example.com/breakdown?property=browser_version&${range}`)).body
    expect(mv.map((r: any) => r.value).some((v: string) => /^Chrome \d+$/.test(v))).toBe(true)
  })

  it('supports filter operators and goal filters', async () => {
    const agg = async (f: unknown) => (await api('GET', `/api/stats/example.com/aggregate?${range}&filters=${encodeURIComponent(JSON.stringify(f))}`))
    expect((await agg({ page: { op: 'contains', values: ['pric'] } })).body.current.visitors).toBe(1)
    expect((await agg({ page: { op: 'not_contains', values: ['pric'] } })).body.current.visitors).toBe(2)
    expect((await agg({ page: { op: 'matches', values: ['/pri*'] } })).body.current.visitors).toBe(1)
    expect((await agg({ device: { op: 'is_not', values: ['Mobile'] } })).body.current.visitors).toBe(1)
    expect((await agg({ device: ['Mobile', 'Desktop'] })).body.current.visitors).toBe(2)
    expect((await agg({ goal: 'event:Signup' })).body.current.visitors).toBe(1)
    expect((await agg({ goal: { op: 'is_not', values: ['event:Signup'] } })).body.current.visitors).toBe(1)
    expect((await agg({ entry_page: '/' })).body.current.visitors).toBe(2)
    expect((await agg({ exit_page: '/pricing' })).body.current.visitors).toBe(1)
    expect((await agg({ source: 'Google' })).body.current.visitors).toBe(1)
    expect((await agg({ source: '(none)' })).body.current.visitors).toBe(2) // pageviews without a referrer
    expect((await agg({ page: { op: 'weird', values: ['x'] } })).status).toBe(400)
    expect((await agg({ goal: 'nonsense' })).status).toBe(400)
  })

  it('captures screen size, UTM term/content, email channel and region/city columns', async () => {
    await raw({ n: 'pageview', u: 'https://example.com/blog/x?utm_source=news&utm_medium=email&utm_term=shoes&utm_content=banner', w: 1280 }, { ip: '198.51.100.50' })
    const get = async (p: string) => (await api('GET', `/api/stats/example.com/breakdown?property=${p}&${range}`)).body
    expect((await get('screen')).map((r: any) => r.value)).toContain('Laptop')
    expect((await get('utm_term')).map((r: any) => r.value)).toContain('shoes')
    expect((await get('utm_content')).map((r: any) => r.value)).toContain('banner')
    expect((await get('channel')).map((r: any) => r.value)).toContain('Email')
    expect((await get('hostname'))[0].value).toBe('example.com')
    expect((await get('referrer')).length).toBeGreaterThan(0)
    expect((await get('region')).map((r: any) => r.value)).toEqual(['(none)']) // no GeoIP database in tests
    expect((await get('city')).map((r: any) => r.value)).toEqual(['(none)'])
  })

  it('uses the site timezone and exposes meta for presets', async () => {
    const site = (await api('GET', '/api/sites')).body[0]
    expect(site.timezone).toBe('UTC')
    expect((await api('PUT', `/api/sites/${site.id}`, { timezone: 'Mars/Olympus' })).status).toBe(400)
    expect((await api('PUT', `/api/sites/${site.id}`, { timezone: 'America/New_York' })).status).toBe(200)
    const meta = (await api('GET', '/api/stats/example.com/meta')).body
    expect(meta.timezone).toBe('America/New_York')
    expect(meta.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    // "all time" in the site timezone covers every event
    const all = await api('GET', `/api/stats/example.com/aggregate?from=${meta.first_date}&to=${meta.today}`)
    expect(all.body.current.visitors).toBe(3)
    const hourly = await api('GET', `/api/stats/example.com/timeseries?interval=hour&from=${meta.today}&to=${meta.today}`)
    expect(hourly.body).toHaveLength(24)
    const monthly = await api('GET', `/api/stats/example.com/timeseries?interval=month&from=${meta.first_date}&to=${meta.today}`)
    expect(monthly.body.reduce((a: number, b: any) => a + b.pageviews, 0)).toBe(4)
    await api('PUT', `/api/sites/${site.id}`, { timezone: 'UTC' })
  })

  it('exports CSV (single report) and a ZIP of all reports', async () => {
    const one = await app.inject({ method: 'GET', url: `/api/stats/example.com/export?${range}&name=pages`, headers: headers() })
    expect(one.statusCode).toBe(200)
    expect(one.headers['content-type']).toContain('text/csv')
    expect(one.headers['content-disposition']).toContain('example.com')
    expect(one.body.split('\r\n')[0]).toContain('value,visitors,pageviews')
    expect(one.body).toContain('/pricing')
    const all = await app.inject({ method: 'GET', url: `/api/stats/example.com/export?${range}`, headers: headers() })
    expect(all.headers['content-type']).toContain('application/zip')
    expect(all.rawPayload.subarray(0, 2).toString()).toBe('PK')
    expect(all.rawPayload.toString('latin1')).toContain('visitors.csv')
    expect((await app.inject({ method: 'GET', url: `/api/stats/example.com/export?${range}&name=nope`, headers: headers() })).statusCode).toBe(400)
    expect((await app.inject({ method: 'GET', url: `/api/stats/example.com/export?${range}` })).statusCode).toBe(404) // unauthenticated
  })

  it('stores API keys encrypted, reveals them to the owner session only, and tracks last use', async () => {
    const k = await api('POST', '/api/keys', { name: 'copyable' })
    expect(k.body.key_prefix).toBe(`${k.body.key.slice(0, 7)}…`)
    const stored = (await pool.query('SELECT key_hash, key_enc FROM api_keys WHERE id = $1', [k.body.id])).rows[0]
    expect(stored.key_enc).toBeTruthy()
    expect(JSON.stringify(stored)).not.toContain(k.body.key)

    const list = (await api('GET', '/api/keys')).body.find((x: any) => x.id === k.body.id)
    expect(list).toMatchObject({ name: 'copyable', revealable: true, last_used_at: null })
    expect(JSON.stringify(list)).not.toContain(k.body.key)

    const rev = await api('GET', `/api/keys/${k.body.id}/reveal`)
    expect(rev.status).toBe(200)
    expect(rev.body.key).toBe(k.body.key)
    expect(rev.res.headers['cache-control']).toBe('no-store')

    // an API key must never be able to read keys
    const viaKey = await app.inject({ method: 'GET', url: `/api/keys/${k.body.id}/reveal`, headers: { authorization: `Bearer ${k.body.key}` } })
    expect(viaKey.statusCode).toBe(403)
    // not logged in
    expect((await app.inject({ method: 'GET', url: `/api/keys/${k.body.id}/reveal` })).statusCode).toBe(401)
    expect((await api('GET', '/api/keys/999999/reveal')).status).toBe(404)

    // last use is recorded when the key authenticates
    await app.inject({ method: 'GET', url: `/api/stats/example.com/realtime`, headers: { authorization: `Bearer ${k.body.key}` } })
    let used: unknown = null
    for (let i = 0; i < 20 && !used; i++) {
      await new Promise((r) => setTimeout(r, 50))
      used = (await pool.query('SELECT last_used_at FROM api_keys WHERE id = $1', [k.body.id])).rows[0].last_used_at
    }
    expect(used).toBeTruthy()

    // keys created before reveal support cannot be recovered
    const legacy = await pool.query("INSERT INTO api_keys(user_id, name, key_hash) VALUES ((SELECT id FROM users LIMIT 1), 'old', 'legacyhash') RETURNING id")
    const old = await api('GET', `/api/keys/${legacy.rows[0].id}/reveal`)
    expect(old.status).toBe(410)
    expect((await api('GET', '/api/keys')).body.find((x: any) => x.id === legacy.rows[0].id).revealable).toBe(false)
  })

  it('serves the tracker script', async () => {
    const r = await app.inject({ method: 'GET', url: '/js/script.js' })
    expect(r.statusCode).toBe(200)
    expect(r.headers['content-type']).toContain('javascript')
    expect(r.rawPayload.length).toBeLessThan(8000)
  })
})
