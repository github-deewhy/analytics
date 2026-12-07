import { describe, expect, it } from 'vitest'
import { hashVisitor } from '../src/services/identity.js'
import { channelOf, isBot, isLocalHost, parseReferrer, parseUA, parseUtm, screenSize } from '../src/services/enrich.js'
import { buildWhere, normalizeFilters, previousRange } from '../src/services/queries.js'
import { csvField, crc32, toCsv, zip } from '../src/services/export.js'
import { decryptKey, encryptKey } from '../src/services/keycrypt.js'
import { cleanProps } from '../src/services/ingest.js'

describe('visitor hashing', () => {
  it('is stable for same inputs and differs when salt/ip/ua/domain differ', () => {
    const a = hashVisitor('s1', 'a.com', '1.2.3.4', 'UA')
    expect(hashVisitor('s1', 'a.com', '1.2.3.4', 'UA')).toBe(a)
    expect(hashVisitor('s2', 'a.com', '1.2.3.4', 'UA')).not.toBe(a)
    expect(hashVisitor('s1', 'a.com', '1.2.3.5', 'UA')).not.toBe(a)
    expect(hashVisitor('s1', 'b.com', '1.2.3.4', 'UA')).not.toBe(a)
    expect(a).not.toContain('1.2.3.4')
  })
})

describe('enrichment', () => {
  it('detects bots', () => {
    expect(isBot('Googlebot/2.1')).toBe(true)
    expect(isBot('')).toBe(true)
    expect(isBot('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36')).toBe(false)
  })
  it('parses user agents', () => {
    const r = parseUA('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1')
    expect(r.device).toBe('Mobile')
    expect(r.os).toBe('iOS')
    expect(parseUA('Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36').device).toBe('Desktop')
  })
  it('parses referrers, dropping self referrals', () => {
    expect(parseReferrer('https://www.google.de/search?q=x', 'a.com').source).toBe('Google')
    expect(parseReferrer('https://t.co/abc', 'a.com').source).toBe('Twitter')
    expect(parseReferrer('https://a.com/page', 'www.a.com').source).toBeNull()
    expect(parseReferrer(undefined, 'a.com').source).toBeNull()
    expect(parseReferrer('not a url', 'a.com').source).toBeNull()
  })
  it('parses utm params', () => {
    const u = parseUtm(new URL('https://a.com/?utm_source=news&utm_medium=email&utm_campaign=x'))
    expect(u).toEqual({ utm_source: 'news', utm_medium: 'email', utm_campaign: 'x', utm_term: null, utm_content: null })
    const t = parseUtm(new URL('https://a.com/?utm_term=shoes&utm_content=banner'))
    expect(t.utm_term).toBe('shoes')
    expect(t.utm_content).toBe('banner')
  })
  it('detects local hosts', () => {
    expect(isLocalHost('localhost:3000')).toBe(true)
    expect(isLocalHost('127.0.0.1')).toBe(true)
    expect(isLocalHost('example.com')).toBe(false)
  })
  it('cleans props', () => {
    expect(cleanProps({ a: 'x', b: 1, c: true, d: { nested: 1 }, e: null })).toEqual({ a: 'x', b: 1, c: true })
    expect(cleanProps({ d: {} })).toBeNull()
  })
})

describe('queries', () => {
  it('computes previous range of equal length', () => {
    expect(previousRange({ from: '2026-12-01', to: '2026-12-07' })).toEqual({ from: '2026-11-24', to: '2026-11-30' })
    expect(previousRange({ from: '2026-12-05', to: '2026-12-05' })).toEqual({ from: '2026-12-04', to: '2026-12-04' })
  })
  it('parameterises filters and rejects unknown dimensions (no SQL injection via keys)', () => {
    const ctx = { id: 1, tz: 'UTC' }
    const { where, params } = buildWhere(ctx, { from: '2026-12-01', to: '2026-12-02' }, normalizeFilters({ country: 'DE' }))
    expect(where).toContain('= ANY($5::text[])')
    expect(params.values).toEqual(['UTC', 1, '2026-12-01', '2026-12-02', ['DE']])
    expect(() => normalizeFilters({ 'country; DROP TABLE events': 'x' })).toThrow()
    expect(() => normalizeFilters({ 'prop:a;b': 'x' })).toThrow()
    expect(() => normalizeFilters({ country: { op: 'drop', values: ['x'] } })).toThrow()
  })
  it('normalizes filter shapes and builds operator conditions', () => {
    expect(normalizeFilters({ page: ['/a', '/b'] })).toEqual({ page: { op: 'is', values: ['/a', '/b'] } })
    expect(normalizeFilters({ page: { op: 'contains', values: ['blog'] } }).page.op).toBe('contains')
    const ctx = { id: 1, tz: 'Europe/Berlin' }
    const r = { from: '2026-12-01', to: '2026-12-02' }
    const inc = buildWhere(ctx, r, normalizeFilters({ page: { op: 'contains', values: ['50%_off'] } }))
    expect(inc.where).toContain('ILIKE ANY')
    expect(inc.params.values.at(-1)).toEqual(['%50\\%\\_off%'])
    expect(buildWhere(ctx, r, normalizeFilters({ country: { op: 'is_not', values: ['DE'] } })).where).toContain('NOT coalesce')
    expect(buildWhere(ctx, r, normalizeFilters({ entry_page: '/' })).where).toContain('EXISTS')
    expect(buildWhere(ctx, r, normalizeFilters({ goal: 'event:Signup' })).where).toContain('visitor_id IN')
    expect(() => buildWhere(ctx, r, normalizeFilters({ goal: 'bogus' }))).toThrow()
  })
})

describe('enrichment extras', () => {
  it('classifies channels', () => {
    expect(channelOf({ utm_source: null, utm_medium: null, source: null })).toBe('Direct')
    expect(channelOf({ utm_source: null, utm_medium: null, source: 'Google' })).toBe('Organic Search')
    expect(channelOf({ utm_source: null, utm_medium: null, source: 'Twitter' })).toBe('Organic Social')
    expect(channelOf({ utm_source: null, utm_medium: null, source: 'example.org' })).toBe('Referral')
    expect(channelOf({ utm_source: 'news', utm_medium: 'email', source: null })).toBe('Email')
    expect(channelOf({ utm_source: 'google', utm_medium: 'cpc', source: null })).toBe('Paid Search')
    expect(channelOf({ utm_source: 'facebook', utm_medium: 'paid-social', source: null })).toBe('Paid Social')
  })
  it('classes viewport widths and parses versions', () => {
    expect([screenSize(375), screenSize(800), screenSize(1280), screenSize(1920), screenSize(null)]).toEqual(['Mobile', 'Tablet', 'Laptop', 'Desktop', null])
    const r = parseUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36')
    expect(r.browser_version).toBe('120')
    expect(r.os_version).toBe('10')
  })
})

describe('api key encryption', () => {
  it('round-trips, uses a fresh IV, and rejects tampering', () => {
    process.env.KEY_ENCRYPTION_SECRET = 'unit-test-secret-0123456789'
    const a = encryptKey('ak_secret')
    expect(a).not.toContain('ak_secret')
    expect(encryptKey('ak_secret')).not.toBe(a)
    expect(decryptKey(a)).toBe('ak_secret')
    const bad = Buffer.from(a, 'base64')
    bad[bad.length - 1] ^= 1
    expect(() => decryptKey(bad.toString('base64'))).toThrow()
    process.env.KEY_ENCRYPTION_SECRET = 'a-different-secret-9876543210'
    expect(() => decryptKey(a)).toThrow()
  })
})

describe('csv export', () => {
  it('quotes fields and neutralises formulas', () => {
    expect(csvField('a,b')).toBe('"a,b"')
    expect(csvField('say "hi"')).toBe('"say ""hi"""')
    expect(csvField('=1+1')).toBe("'=1+1")
    expect(csvField(-5)).toBe('-5')
    expect(csvField('-5')).toBe('-5')
    expect(csvField(null)).toBe('')
    expect(toCsv([{ a: 1, b: 'x' }])).toBe('a,b\r\n1,x\r\n')
  })
  it('writes a valid zip (stored)', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
    const z = zip([{ name: 'a.csv', data: 'x\r\n1' }, { name: 'b.csv', data: 'y' }])
    expect(z.readUInt32LE(0)).toBe(0x04034b50)
    expect(z.readUInt32LE(z.length - 22)).toBe(0x06054b50)
    expect(z.readUInt16LE(z.length - 22 + 10)).toBe(2)
  })
})
