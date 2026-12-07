import { describe, expect, it } from 'vitest'
import { logLevel, safeUrl } from '../src/services/logging.js'

describe('logging', () => {
  it('accepts known levels and falls back to info', () => {
    expect(logLevel('WARN')).toBe('warn')
    expect(logLevel('loud')).toBe('info')
    expect(logLevel('')).toBe('info')
  })
  it('keeps tokens and codes out of logged addresses', () => {
    expect(safeUrl('/share/a.example?token=abc&bare=1')).toBe('/share/a.example?token=***&bare=1')
    expect(safeUrl('/x?a=1&code=zz')).toBe('/x?a=1&code=***')
  })
})
