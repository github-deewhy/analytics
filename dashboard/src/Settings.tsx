import { Fragment, useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, ApiError } from './api'
import Platforms from './Platforms'
import { ee, useFeatures } from './extensions'

interface Site { id: number; domain: string; timezone: string; ignore_ips: string[] }
interface Goal { id: number; type: 'page' | 'event'; value: string; props?: Record<string, string> | null }
interface Key { id: number; name: string; created_at: string; key_prefix: string | null; last_used_at: string | null; revealable: boolean }

export default function Settings({ domain, onSiteChanged }: { domain: string; onSiteChanged?: () => void }) {
  const [site, setSite] = useState<Site | null>(null)
  const features = useFeatures()
  useEffect(() => {
    api<Site[]>('GET', '/api/sites').then((s) => setSite(s.find((x) => x.domain === domain) ?? null))
  }, [domain])
  if (site === null) return <p className="muted">Loading…</p>
  const siteId = site.id
  return (
    <div className="stack">
      <Snippet domain={domain} />
      <Timezone site={site} onChanged={(tz) => { setSite({ ...site, timezone: tz }); onSiteChanged?.() }} />
      <ExcludedIps site={site} onChanged={(ignore_ips) => setSite({ ...site, ignore_ips })} />
      <GoalsEditor id={siteId} />
      <Annotations id={siteId} />
      {(ee.settingsSections ?? []).filter((s) => features.includes(s.id)).map((s) => <div key={s.id}>{s.render({ siteId })}</div>)}
      <Sharing id={siteId} domain={domain} />
      <Keys />
      <Danger id={siteId} domain={domain} />
    </div>
  )
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fall through to the legacy path */
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  ta.remove()
  return ok
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle')
  return (
    <button
      className="btn small"
      onClick={async () => {
        setState((await copyText(text)) ? 'ok' : 'fail')
        setTimeout(() => setState('idle'), 2000)
      }}
    >
      {state === 'ok' ? 'Copied!' : state === 'fail' ? 'Press Ctrl+C on the selected text' : 'Copy'}
    </button>
  )
}

function Snippet({ domain }: { domain: string }) {
  const features = useFeatures()
  const code = `<script defer data-domain="${domain}" src="${location.origin}/js/script.js"></script>`
  return (
    <div className="card stack">
      <h3>Tracking snippet</h3>
      <p className="muted" style={{ margin: 0 }}>Paste into the &lt;head&gt; of every page. No cookies, no personal data. Custom events: <code>track('Signup', {'{ plan: "pro" }'})</code></p>
      <pre className="code">{code}</pre>
      <div><CopyButton text={code} /></div>
      <details>
        <summary className="muted">WordPress, Shopify, Wix and other platforms</summary>
        <Platforms domain={domain} className="stack" />
      </details>
      <details>
        <summary className="muted">Optional script attributes and tagged events</summary>
        <ul className="muted" style={{ margin: '8px 0 0', paddingLeft: 20 }}>
          <li><code>data-exclude="/admin*,/preview/*"</code> / <code>data-include="/blog/*"</code> — skip or restrict paths (<code>*</code> wildcard)</li>
          <li><code>data-api="https://your-proxy/api/event"</code> — send events through your own domain to avoid ad blockers</li>
          <li><code>data-404</code> — send a <code>404</code> event on pages whose title says "404" or "not found"</li>
          <li><code>data-no-engagement</code>, <code>data-no-outbound</code>, <code>data-no-downloads</code>, <code>data-no-hash</code>, <code>data-local</code> — switch features off / on</li>
          <li>Tagged events: <code>class="analytics-event-name=Signup analytics-event-plan=pro"</code> (use <code>+</code> for spaces)</li>
          {features.includes('revenue') && <li>Revenue: <code>track('Purchase', {'{}'}, {'{ revenue: { amount: 29.9, currency: "EUR" } }'})</code></li>}
        </ul>
      </details>
    </div>
  )
}

function ExcludedIps({ site, onChanged }: { site: Site; onChanged: (ips: string[]) => void }) {
  const [value, setValue] = useState('')
  const [mine, setMine] = useState<{ ip: string; suggested: string } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api('GET', '/api/my-ip').then(setMine, () => {}) }, [])
  const save = async (ips: string[]) => {
    setError('')
    try {
      onChanged((await api('PUT', `/api/sites/${site.id}/ignore-ips`, { ips })).ignore_ips)
      setValue('')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const add = (e: FormEvent) => {
    e.preventDefault()
    if (value.trim()) save([...site.ignore_ips, value.trim()])
  }
  return (
    <div className="card stack">
      <h3>Excluded IP addresses</h3>
      <p className="muted" style={{ margin: 0 }}>Visits from these addresses are not counted: your home, office or VPN. Applies to new visits only.</p>
      {site.ignore_ips.map((ip) => (
        <div className="row" key={ip}>
          <code>{ip}</code>
          <button className="btn small" aria-label={`Remove ${ip}`} onClick={() => save(site.ignore_ips.filter((x) => x !== ip))}>Remove</button>
        </div>
      ))}
      <form className="row" onSubmit={add}>
        <input aria-label="IP address or range" placeholder="203.0.113.7 or 198.51.100.0/24" value={value} onChange={(e) => setValue(e.target.value)} />
        <button className="btn" type="submit">Add</button>
        {mine && !site.ignore_ips.includes(mine.suggested) && (
          <button className="btn" type="button" onClick={() => save([...site.ignore_ips, mine.suggested])}>Add my current IP ({mine.suggested})</button>
        )}
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <p className="muted small-text" style={{ margin: 0 }}>Your connection may use both an IPv4 and an IPv6 address; add both. This has no effect if your site sends events through your own proxy (<code>data-api</code>).</p>
    </div>
  )
}

const zones: string[] = (() => {
  try { return (Intl as any).supportedValuesOf('timeZone') as string[] } catch { return [] }
})()

function Timezone({ site, onChanged }: { site: Site; onChanged: (tz: string) => void }) {
  const [tz, setTz] = useState(site.timezone)
  const [msg, setMsg] = useState('')
  const options = Array.from(new Set(['UTC', site.timezone, ...zones]))
  return (
    <div className="card stack">
      <h3>Timezone</h3>
      <p className="muted" style={{ margin: 0 }}>Date ranges, days and hours in the dashboard follow this timezone. Your browser is in <code>{Intl.DateTimeFormat().resolvedOptions().timeZone}</code>.</p>
      <div className="row">
        <select aria-label="Site timezone" value={tz} onChange={(e) => setTz(e.target.value)}>
          {options.map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
        <button className="btn primary" disabled={tz === site.timezone} onClick={async () => {
          setMsg('')
          try { await api('PUT', `/api/sites/${site.id}`, { timezone: tz }); onChanged(tz); setMsg('Saved') } catch (e) { setMsg((e as ApiError).message) }
        }}>Save</button>
        {msg && <span className={msg === 'Saved' ? 'muted' : 'error'} role="status">{msg}</span>}
      </div>
    </div>
  )
}

function Annotations({ id }: { id: number }) {
  const [list, setList] = useState<{ id: number; date: string; text: string }[]>([])
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const load = useCallback(() => api<typeof list>('GET', `/api/sites/${id}/annotations`).then(setList), [id])
  useEffect(() => { load() }, [load])
  const add = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    try { await api('POST', `/api/sites/${id}/annotations`, { date, text }); setText(''); load() } catch (e) { setErr((e as ApiError).message) }
  }
  return (
    <div className="card stack">
      <h3>Annotations</h3>
      <p className="muted" style={{ margin: 0 }}>Notes pinned to a date on the visitors chart, such as a launch or a campaign. Shared dashboards show them too.</p>
      {list.map((n) => (
        <div className="row" key={n.id}>
          <span style={{ flex: 1 }}><span className="muted">{n.date}</span> {n.text}</span>
          <button className="btn small danger" onClick={async () => { await api('DELETE', `/api/sites/${id}/annotations/${n.id}`); load() }}>Remove</button>
        </div>
      ))}
      <form className="row" onSubmit={add}>
        <input type="date" aria-label="Annotation date" required value={date} onChange={(e) => setDate(e.target.value)} />
        <input aria-label="Annotation text" required maxLength={200} placeholder="Launched the new landing page" value={text} onChange={(e) => setText(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
        <button className="btn primary" type="submit">Add note</button>
      </form>
      {err && <span className="error" role="alert">{err}</span>}
    </div>
  )
}

function GoalsEditor({ id }: { id: number }) {
  const [goals, setGoals] = useState<Goal[]>([])
  const [type, setType] = useState<'page' | 'event'>('event')
  const [value, setValue] = useState('')
  const features = useFeatures()
  const [extra, setExtra] = useState<Record<string, unknown>>({})
  const [formKey, setFormKey] = useState(0) // remounts optional fields after each add
  const [err, setErr] = useState('')
  const load = useCallback(() => api<Goal[]>('GET', `/api/sites/${id}/goals`).then(setGoals), [id])
  useEffect(() => { load() }, [load])
  const add = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    try { await api('POST', `/api/sites/${id}/goals`, { type, value, ...extra }); setValue(''); setExtra({}); setFormKey((k) => k + 1); load() } catch (e) { setErr((e as ApiError).message) }
  }
  return (
    <div className="card stack">
      <h3>Goals</h3>
      {goals.map((g) => (
        <div className="row" key={g.id}>
          <span style={{ flex: 1 }}>{g.type === 'page' ? 'Visit page' : 'Event'}: <code>{g.value}</code>{g.props && <span className="muted"> where {Object.entries(g.props).map(([k, v]) => `${k} = ${v}`).join(', ')}</span>}</span>
          <button className="btn small danger" onClick={async () => { await api('DELETE', `/api/sites/${id}/goals/${g.id}`); load() }}>Remove</button>
        </div>
      ))}
      <form className="row" onSubmit={add}>
        <select aria-label="Goal type" value={type} onChange={(e) => setType(e.target.value as any)}><option value="event">Custom event</option><option value="page">Page visit</option></select>
        <input aria-label="Goal value" required placeholder={type === 'event' ? 'Signup' : '/thank-you or /blog/*'} value={value} onChange={(e) => setValue(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
        {(ee.goalFormFields ?? []).filter((f) => features.includes(f.id)).map((f) => <Fragment key={`${f.id}-${formKey}`}>{f.render({ type, onChange: setExtra })}</Fragment>)}
        <button className="btn primary" type="submit">Add goal</button>
      </form>
      {err && <span className="error" role="alert">{err}</span>}
    </div>
  )
}

function Sharing({ id, domain }: { id: number; domain: string }) {
  const [token, setToken] = useState<string | null | undefined>(undefined)
  useEffect(() => { api('GET', `/api/sites/${id}/share`).then((r) => setToken(r.token)) }, [id])
  const link = token ? `${location.origin}/share/${encodeURIComponent(domain)}?token=${token}` : ''
  return (
    <div className="card stack">
      <h3>Shared link</h3>
      <p className="muted" style={{ margin: 0 }}>Anyone with the link can view this dashboard (read-only).</p>
      {token ? (
        <>
          <pre className="code">{link}</pre>
          <div className="row">
            <CopyButton text={link} />
            <button className="btn small danger" onClick={async () => { await api('DELETE', `/api/sites/${id}/share`); setToken(null) }}>Disable link</button>
          </div>
        </>
      ) : <div><button className="btn" onClick={async () => setToken((await api('POST', `/api/sites/${id}/share`)).token)}>Create shared link</button></div>}
    </div>
  )
}

const EyeIcon = ({ off }: { off: boolean }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
    {off && <line x1="3" y1="3" x2="21" y2="21" />}
  </svg>
)

/** One API key: masked by default, eye toggle to reveal, copy button that works without revealing. */
function KeyRow({ k, initialSecret, onRevoke }: { k: Key; initialSecret?: string; onRevoke: () => void }) {
  const [secret, setSecret] = useState<string | null>(initialSecret ?? null)
  const [shown, setShown] = useState(!!initialSecret)
  const [copy, setCopy] = useState<'idle' | 'ok' | 'fail'>('idle')
  const [err, setErr] = useState('')
  const fetchSecret = async (): Promise<string | null> => {
    if (secret !== null) return secret
    try {
      const r = await api<{ key: string }>('GET', `/api/keys/${k.id}/reveal`)
      setSecret(r.key)
      return r.key
    } catch (e) {
      setErr((e as ApiError).message)
      return null
    }
  }
  const toggle = async () => {
    setErr('')
    if (shown) return setShown(false)
    if ((await fetchSecret()) !== null) setShown(true)
  }
  const doCopy = async () => {
    setErr('')
    // Safari only allows clipboard writes inside the click: hand it the pending fetch as a ClipboardItem
    if (secret === null && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write && window.isSecureContext) {
      try {
        const pending = api<{ key: string }>('GET', `/api/keys/${k.id}/reveal`).then((r) => { setSecret(r.key); return new Blob([r.key], { type: 'text/plain' }) })
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': pending })])
        setCopy('ok')
        setTimeout(() => setCopy('idle'), 2000)
        return
      } catch { /* fall back to the regular path below */ }
    }
    const v = await fetchSecret()
    if (v === null) return
    setCopy((await copyText(v)) ? 'ok' : 'fail')
    setTimeout(() => setCopy('idle'), 2000)
  }
  const mask = `${k.key_prefix ?? 'ak_…'}${'•'.repeat(20)}`
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span><b>{k.name}</b> <span className="muted">· created {new Date(k.created_at).toLocaleDateString()} · {k.last_used_at ? `last used ${new Date(k.last_used_at).toLocaleString()}` : 'never used'}</span></span>
        <button className="btn small danger" onClick={onRevoke}>Revoke</button>
      </div>
      {k.revealable ? (
        <div className="row">
          <code className="secret" aria-label="API key" data-testid="api-key-value">{shown && secret !== null ? secret : mask}</code>
          <button className="btn small iconbtn" onClick={toggle} aria-label={shown ? 'Hide API key' : 'Show API key'} aria-pressed={shown} title={shown ? 'Hide key' : 'Show key'}><EyeIcon off={shown} /></button>
          <button className="btn small" onClick={doCopy} aria-label="Copy API key">{copy === 'ok' ? 'Copied!' : copy === 'fail' ? 'Copy failed — show the key and press Ctrl+C' : 'Copy'}</button>
        </div>
      ) : (
        <span className="muted">Created before keys could be shown again. Revoke it and create a new key to get a copyable one.</span>
      )}
      {err && <span className="error" role="alert">{err}</span>}
    </div>
  )
}

function Keys() {
  const [keys, setKeys] = useState<Key[]>([])
  const [name, setName] = useState('')
  const [created, setCreated] = useState<{ id: number; key: string } | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(() => api<Key[]>('GET', '/api/keys').then(setKeys, (e) => setErr((e as ApiError).message)), [])
  useEffect(() => { load() }, [load])
  const create = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    try {
      const r = await api<{ id: number; key: string }>('POST', '/api/keys', { name })
      setCreated({ id: r.id, key: r.key })
      setName('')
      await load()
    } catch (e) { setErr((e as ApiError).message) }
  }
  return (
    <div className="card stack">
      <h3>API keys</h3>
      <p className="muted" style={{ margin: 0 }}>Use <code>Authorization: Bearer &lt;key&gt;</code> with <code>/api/stats/{'{domain}'}/{'{aggregate|timeseries|breakdown|goals|realtime|export}'}?from=YYYY-MM-DD&amp;to=YYYY-MM-DD</code>. Keys grant access to all your sites. Click the eye to show a key, or copy it directly.</p>
      {keys.length === 0 && <p className="muted" style={{ margin: 0 }}>No API keys yet.</p>}
      {keys.map((k) => (
        <KeyRow key={`${k.id}-${created?.id === k.id}`} k={k} initialSecret={created?.id === k.id ? created.key : undefined}
          onRevoke={async () => {
            if (!confirm(`Revoke key "${k.name}"? Anything using it will stop working.`)) return
            try { await api('DELETE', `/api/keys/${k.id}`); if (created?.id === k.id) setCreated(null); load() } catch (e) { setErr((e as ApiError).message) }
          }} />
      ))}
      <form className="row" onSubmit={create}>
        <input aria-label="Key name" required placeholder="Key name" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
        <button className="btn primary" type="submit">Create key</button>
      </form>
      {err && <span className="error" role="alert">{err}</span>}
    </div>
  )
}

function Danger({ id, domain }: { id: number; domain: string }) {
  return (
    <div className="card row" style={{ justifyContent: 'space-between' }}>
      <div><h3>Delete site</h3><span className="muted">Permanently removes all data for {domain}.</span></div>
      <button className="btn danger" onClick={async () => { if (confirm(`Delete ${domain} and all its data?`)) { await api('DELETE', `/api/sites/${id}`); location.href = '/' } }}>Delete site</button>
    </div>
  )
}
