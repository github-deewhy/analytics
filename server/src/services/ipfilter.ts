import { BlockList, isIP } from 'node:net'

/** IPv4-mapped IPv6 (::ffff:1.2.3.4) is matched as plain IPv4. */
const unmap = (ip: string) => ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+(\/|$))/i, '')

/** Builds a matcher from IP addresses and CIDR ranges. Entries that are not valid are returned, never thrown. */
export function parseIpList(entries: string[]) {
  const list = new BlockList()
  const valid: string[] = []
  const invalid: string[] = []
  for (const raw of entries) {
    const entry = unmap(raw.trim().toLowerCase())
    if (!entry) continue
    const [addr, bits, extra] = entry.split('/')
    const v = addr.includes('%') ? 0 : isIP(addr)
    const max = v === 6 ? 128 : 32
    if (!v || extra !== undefined || (bits !== undefined && !(/^\d{1,3}$/.test(bits) && Number(bits) >= 1 && Number(bits) <= max))) {
      invalid.push(raw.trim())
      continue
    }
    const type = v === 6 ? 'ipv6' : 'ipv4'
    if (bits !== undefined) list.addSubnet(addr, Number(bits), type)
    else list.addAddress(addr, type)
    if (!valid.includes(entry)) valid.push(entry)
  }
  return { list, valid, invalid }
}

export function ipListed(list: BlockList, ip: string) {
  const addr = unmap(ip)
  const v = isIP(addr)
  return v !== 0 && list.check(addr, v === 6 ? 'ipv6' : 'ipv4')
}

/** What to offer for "exclude my address": IPv6 privacy addresses change often, so the whole /64 network. */
export function suggestExclusion(ip: string) {
  const addr = unmap(ip).split('%')[0]
  if (isIP(addr) !== 6) return addr
  const [head, tail] = addr.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]
  return `${groups.slice(0, 4).join(':')}::/64`
}
