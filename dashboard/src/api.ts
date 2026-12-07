export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, data?.error ?? res.statusText)
  return data as T
}

export type Op = 'is' | 'is_not' | 'contains' | 'not_contains' | 'matches' | 'not_matches'
export interface FilterSpec { op: Op; values: string[] }
export type Filters = Record<string, FilterSpec>

export const OP_LABELS: Record<Op, string> = {
  is: 'is',
  is_not: 'is not',
  contains: 'contains',
  not_contains: 'does not contain',
  matches: 'matches (* wildcard)',
  not_matches: 'does not match',
}

export type Interval = 'hour' | 'day' | 'month'
export interface Range {
  from: string
  to: string
  interval: Interval
}
export interface Meta { timezone: string; today: string; first_date: string }

export const PRESETS: Record<string, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  mtd: 'Month to date',
  last_month: 'Last month',
  '6mo': 'Last 6 months',
  '12mo': 'Last 12 months',
  all: 'All time',
  custom: 'Custom range…',
}

const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const addDays = (d: string, n: number) => iso(Date.parse(d) + n * 86400000)
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1
export const autoInterval = (days: number): Interval => (days <= 2 ? 'hour' : days <= 180 ? 'day' : 'month')

/** Date range for a preset, computed on the site's own calendar (`meta.today` is "today" in the site timezone). */
export function rangeFor(preset: string, meta: Meta, custom: { from: string; to: string }, interval: Interval | 'auto'): Range {
  const t = meta.today
  let from = addDays(t, -29)
  let to = t
  switch (preset) {
    case 'today': from = t; break
    case 'yesterday': from = to = addDays(t, -1); break
    case '7d': from = addDays(t, -6); break
    case 'mtd': from = `${t.slice(0, 8)}01`; break
    case 'last_month': {
      const first = `${t.slice(0, 8)}01`
      to = addDays(first, -1)
      from = `${to.slice(0, 8)}01`
      break
    }
    case '6mo': from = addDays(t, -182); break
    case '12mo': from = addDays(t, -364); break
    case 'all': from = meta.first_date; break
    case 'custom':
      from = custom.from || addDays(t, -29)
      to = custom.to || t
      if (from > to) [from, to] = [to, from]
      break
  }
  const days = daysBetween(from, to)
  const chosen = interval === 'auto' || (interval === 'hour' && days > 31) ? autoInterval(days) : interval
  return { from, to, interval: chosen }
}

const query = (r: Range, filters: Filters, token?: string, extra: Record<string, string> = {}) => {
  const q = new URLSearchParams({ from: r.from, to: r.to, ...extra })
  if (Object.keys(filters).length) q.set('filters', JSON.stringify(filters))
  if (token) q.set('token', token)
  return q
}

/** Query string for stats endpoints; shared-link token is added when viewing a public dashboard. */
export function statsUrl(domain: string, report: string, r: Range, filters: Filters, token?: string, extra: Record<string, string> = {}) {
  const q = query(r, filters, token, extra)
  if (report === 'timeseries') q.set('interval', r.interval)
  return `/api/stats/${encodeURIComponent(domain)}/${report}?${q}`
}

export const metaUrl = (domain: string, token?: string) =>
  `/api/stats/${encodeURIComponent(domain)}/meta${token ? `?token=${encodeURIComponent(token)}` : ''}`

/** Download URL for the CSV export (ZIP of all reports, or a single CSV when `name` is given). */
export const exportUrl = (domain: string, r: Range, filters: Filters, token?: string, name?: string) =>
  `/api/stats/${encodeURIComponent(domain)}/export?${query(r, filters, token, name ? { name } : {})}`

/**
 * Optional features available to the viewer (empty on the this build): for a site (and shared-link token)
 * those of the site owner's settings, otherwise the signed-in user's. Cached per site.
 */
const featureCache = new Map<string, Promise<string[]>>()
export function loadFeatures(domain?: string, token?: string): Promise<string[]> {
  const key = `${domain ?? ''}|${token ?? ''}`
  let p = featureCache.get(key)
  if (!p) {
    const q = new URLSearchParams()
    if (domain) q.set('domain', domain)
    if (token) q.set('token', token)
    p = api<{ features: string[] }>('GET', `/api/features${q.size ? `?${q}` : ''}`).then((r) => r.features, () => [])
    featureCache.set(key, p)
  }
  return p
}
/** Forget cached features (after a change). */
export const resetFeatures = () => featureCache.clear()
