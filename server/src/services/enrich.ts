import UAParserPkg from 'ua-parser-js'
import maxmind, { type CityResponse, type CountryResponse, type Reader } from 'maxmind'
import { existsSync } from 'node:fs'
import { config } from '../config.js'

const UAParser: any = (UAParserPkg as any).UAParser ?? UAParserPkg

const BOT_RE =
  /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python-requests|httpclient|facebookexternalhit|preview|scrapy|phantomjs|puppeteer|playwright/i

export function isBot(ua: string): boolean {
  return !ua || BOT_RE.test(ua)
}

const major = (v: unknown) => (typeof v === 'string' && v ? v.split('.')[0].slice(0, 20) : null)

export function parseUA(ua: string): { browser: string; os: string; device: string; browser_version: string | null; os_version: string | null } {
  const r = new UAParser(ua).getResult()
  const type = r.device?.type as string | undefined
  const device = type === 'mobile' ? 'Mobile' : type === 'tablet' ? 'Tablet' : 'Desktop'
  return {
    browser: r.browser?.name ?? 'Unknown',
    os: r.os?.name ?? 'Unknown',
    device,
    browser_version: major(r.browser?.major ?? r.browser?.version),
    os_version: major(r.os?.version),
  }
}

/** Viewport width -> size class (common breakpoints). */
export function screenSize(width: number | null | undefined): string | null {
  if (!width || width < 1) return null
  return width < 576 ? 'Mobile' : width < 992 ? 'Tablet' : width < 1440 ? 'Laptop' : 'Desktop'
}

const SOURCE_ALIASES: Record<string, string> = {
  't.co': 'Twitter',
  'twitter.com': 'Twitter',
  'x.com': 'Twitter',
  'l.facebook.com': 'Facebook',
  'm.facebook.com': 'Facebook',
  'facebook.com': 'Facebook',
  'lm.facebook.com': 'Facebook',
  'google.com': 'Google',
  'bing.com': 'Bing',
  'duckduckgo.com': 'DuckDuckGo',
  'news.ycombinator.com': 'Hacker News',
  'reddit.com': 'Reddit',
  'old.reddit.com': 'Reddit',
  'linkedin.com': 'LinkedIn',
  'lnkd.in': 'LinkedIn',
  'github.com': 'GitHub',
  'youtube.com': 'YouTube',
  'm.youtube.com': 'YouTube',
  'search.yahoo.com': 'Yahoo',
  'yahoo.com': 'Yahoo',
  'baidu.com': 'Baidu',
  'yandex.ru': 'Yandex',
  'yandex.com': 'Yandex',
  'ecosia.org': 'Ecosia',
  'search.brave.com': 'Brave',
  'startpage.com': 'Startpage',
  'qwant.com': 'Qwant',
  'instagram.com': 'Instagram',
  'l.instagram.com': 'Instagram',
  'pinterest.com': 'Pinterest',
  'tiktok.com': 'TikTok',
  't.me': 'Telegram',
  'web.telegram.org': 'Telegram',
  'mastodon.social': 'Mastodon',
  'threads.net': 'Threads',
}

const SEARCH = new Set(['google', 'bing', 'duckduckgo', 'yahoo', 'baidu', 'yandex', 'ecosia', 'brave', 'startpage', 'qwant'])
const SOCIAL = new Set(['twitter', 'x', 'facebook', 'linkedin', 'reddit', 'youtube', 'hacker news', 'instagram', 'pinterest', 'tiktok', 'telegram', 'mastodon', 'threads', 'github'])

/** Traffic channel (standard channel grouping) from UTM params and the referrer source. */
export function channelOf(opts: { utm_source: string | null; utm_medium: string | null; source: string | null }): string {
  const medium = (opts.utm_medium ?? '').toLowerCase()
  const src = (opts.source ?? opts.utm_source ?? '').toLowerCase()
  const paid = /^(cpc|ppc|paid|paidsearch|paid-search|paidsocial|paid-social|display|banner|cpm|retargeting)/.test(medium)
  if (paid) return SOCIAL.has(src) || /social/.test(medium) ? 'Paid Social' : SEARCH.has(src) || /search|cpc|ppc/.test(medium) ? 'Paid Search' : 'Paid Other'
  if (/^e-?mail|newsletter/.test(medium) || /mail|newsletter/.test(src)) return 'Email'
  if (SEARCH.has(src) || /^organic/.test(medium)) return 'Organic Search'
  if (SOCIAL.has(src) || /social|^sm$/.test(medium)) return 'Organic Social'
  if (src || medium) return 'Referral'
  return 'Direct'
}

export function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, '')
}

/** Returns the referrer source name, or null for direct / self referrals. */
export function parseReferrer(referrer: string | undefined, selfHost: string): { referrer: string | null; source: string | null } {
  if (!referrer) return { referrer: null, source: null }
  let host: string
  try {
    host = stripWww(new URL(referrer).hostname)
  } catch {
    return { referrer: null, source: null }
  }
  if (!host || host === stripWww(selfHost)) return { referrer: null, source: null }
  const googleLike = /^(www\.)?google\.[a-z.]+$/.test(host) ? 'google.com' : host
  return { referrer: referrer.slice(0, 500), source: SOURCE_ALIASES[googleLike] ?? host }
}

export function parseUtm(url: URL) {
  const g = (k: string) => url.searchParams.get(k)?.slice(0, 200) || null
  return {
    utm_source: g('utm_source') ?? g('ref') ?? g('source'),
    utm_medium: g('utm_medium'),
    utm_campaign: g('utm_campaign'),
    utm_term: g('utm_term'),
    utm_content: g('utm_content'),
  }
}

let countryReader: Reader<CountryResponse> | null | undefined
let cityReader: Reader<CityResponse> | null | undefined
export interface Location { country: string | null; region: string | null; city: string | null }

/** Country always (country DB); region and city only when a GeoLite2-City database is present. */
export async function lookupLocation(ip: string): Promise<Location> {
  if (cityReader === undefined) {
    cityReader = existsSync(config.geoipCityPath) ? await maxmind.open<CityResponse>(config.geoipCityPath) : null
    if (cityReader) console.log(`GeoIP city database loaded from ${config.geoipCityPath}`)
  }
  try {
    if (cityReader) {
      const r = cityReader.get(ip)
      return { country: r?.country?.iso_code ?? null, region: r?.subdivisions?.[0]?.names?.en ?? null, city: r?.city?.names?.en ?? null }
    }
  } catch {
    /* fall through to the country database */
  }
  return { country: await lookupCountry(ip), region: null, city: null }
}

export async function lookupCountry(ip: string): Promise<string | null> {
  if (countryReader === undefined) {
    countryReader = existsSync(config.geoipPath) ? await maxmind.open<CountryResponse>(config.geoipPath) : null
    if (!countryReader && !cityReader) console.log(`GeoIP database not found at ${config.geoipPath}; country will be empty`)
  }
  try {
    return countryReader?.get(ip)?.country?.iso_code ?? null
  } catch {
    return null
  }
}

export function isLocalHost(host: string): boolean {
  return /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1\]|[^:]+\.local)(:\d+)?$/.test(host.toLowerCase())
}
