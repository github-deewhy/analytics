export const fmt = (n: number) => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : n.toLocaleString())
export const dur = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${Math.round(s)}s`)
export const pct = (n: number) => `${Math.round(n * 10) / 10}%`
export const money = (n: number, cur?: string | null) => {
  try { return cur ? new Intl.NumberFormat(undefined, { style: 'currency', currency: cur }).format(n) : n.toFixed(2) } catch { return `${n.toFixed(2)} ${cur ?? ''}` }
}
const regionNames = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'region' }) : null
export const countryName = (c: string) => { try { return regionNames?.of(c) ?? c } catch { return c } }

export const DIM_LABELS: Record<string, string> = {
  page: 'Page', entry_page: 'Entry page', exit_page: 'Exit page', hostname: 'Hostname',
  channel: 'Channel', source: 'Source', referrer: 'Referrer URL',
  utm_source: 'UTM source', utm_medium: 'UTM medium', utm_campaign: 'UTM campaign', utm_term: 'UTM term', utm_content: 'UTM content',
  country: 'Country', region: 'Region', city: 'City',
  browser: 'Browser', browser_version: 'Browser version', os: 'Operating system', os_version: 'OS version', device: 'Device type', screen: 'Screen size',
  goal: 'Goal',
}
/** Label for a filter key; `keyed` are optional dimensions addressed as `<prefix><name>` (see extensions.ts). */
export const filterLabel = (k: string, keyed: { prefix: string; keyLabel: string }[] = []) => {
  const d = keyed.find((x) => k.startsWith(x.prefix))
  return d ? `${d.keyLabel} “${k.slice(d.prefix.length)}”` : DIM_LABELS[k] ?? k
}

/** Dimensions grouped for the filter dialog. */
export const DIM_GROUPS: [string, string[]][] = [
  ['Pages', ['page', 'entry_page', 'exit_page', 'hostname']],
  ['Traffic sources', ['channel', 'source', 'referrer', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']],
  ['Location', ['country', 'region', 'city']],
  ['Devices', ['browser', 'browser_version', 'os', 'os_version', 'device', 'screen']],
  ['Conversions', ['goal']],
]
