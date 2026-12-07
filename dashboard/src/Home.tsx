import Platforms from './Platforms'
import { useEffect, useState, type FormEvent } from 'react'
import { api } from './api'
import { Tile, type SiteRow } from './Shell'

type Go = (to: string) => void
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

function Spark({ domain }: { domain: string }) {
  const [pts, setPts] = useState<number[] | null>(null)
  useEffect(() => {
    const to = iso(Date.now()), from = iso(Date.now() - 13 * 86400_000)
    api<{ visitors: number }[]>('GET', `/api/stats/${encodeURIComponent(domain)}/timeseries?from=${from}&to=${to}&interval=day`).then((r) => setPts(r.map((x) => x.visitors)), () => setPts([]))
  }, [domain])
  if (!pts) return <div className="x-spark" />
  const total = pts.reduce((a, b) => a + b, 0)
  const max = Math.max(1, ...pts)
  const line = pts.map((v, i) => `${(i / Math.max(1, pts.length - 1)) * 100},${38 - (v / max) * 34}`).join(' ')
  return (
    <div className="x-spark">
      <div><b>{total.toLocaleString('en')}</b><span>{total === 1 ? 'visitor' : 'visitors'}, last 14 days</span></div>
      {total > 0 ? <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><polygon points={`0,40 ${line} 100,40`} /><polyline points={line} /></svg> : <span className="x-wait">Waiting for the first visit</span>}
    </div>
  )
}

function AddSite({ go, first, docsUrl }: { go: Go; first: boolean; docsUrl: string }) {
  const [domain, setDomain] = useState('')
  const [added, setAdded] = useState('')
  const [err, setErr] = useState('')
  const [copied, setCopied] = useState(false)
  const add = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    try { setAdded((await api<SiteRow>('POST', '/api/sites', { domain })).domain) } catch (e) { setErr((e as Error).message) }
  }
  const code = `<script defer data-domain="${added}" src="${location.origin}/js/script.js"></script>`
  return (
    <section className="x-card x-add">
      <ol className="x-steps">
        <li className={added ? 'done' : 'on'}>Add your website</li>
        <li className={added ? 'on' : ''}>Install the script</li>
        <li>See your visitors</li>
      </ol>
      {!added ? (
        <form onSubmit={add}>
          <h2>{first ? 'Add your first website' : 'Add a website'}</h2>
          <p className="x-muted">Type its domain without https:// or www.</p>
          <div className="x-row">
            <input autoFocus aria-label="Domain" placeholder="example.com" value={domain} onChange={(e) => setDomain(e.target.value)} required />
            <button className="x-btn primary" type="submit">Continue</button>
          </div>
          {err && <p className="x-error" role="alert">{err}</p>}
        </form>
      ) : (
        <div>
          <h2>Paste this into the &lt;head&gt; of {added}</h2>
          <p className="x-muted">One line, under 2 KB, no cookies. Visits show up within seconds.</p>
          <pre className="x-code">{code}</pre>
          <div className="x-row">
            <button className="x-btn" onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true) } catch { /* select it by hand */ } }}>{copied ? 'Copied' : 'Copy script'}</button>
            <button className="x-btn primary" onClick={() => go(`/site/${encodeURIComponent(added)}`)}>Open dashboard</button>
          </div>
          <details className="x-platforms">
            <summary>Using WordPress, Shopify, Wix or another platform?</summary>
            <Platforms domain={added} />
            <p className="x-muted"><a href={docsUrl}>More in the docs</a></p>
          </details>
        </div>
      )}
    </section>
  )
}

/** The list of sites, and adding a new one (with the tracking script to install). */
export function Home({ go, home, docsUrl }: { go: Go; home: string; docsUrl: string }) {
  const [sites, setSites] = useState<SiteRow[] | null>(null)
  const adding = new URLSearchParams(location.search).has('new')
  useEffect(() => { api<SiteRow[]>('GET', '/api/sites').then(setSites, () => setSites([])) }, [adding])
  if (!sites) return <p className="x-muted">Loading…</p>
  if (!sites.length) return (
    <div className="x-page">
      <div className="x-hello"><h1>Welcome aboard</h1><p className="x-muted">Three short steps and your first chart is live.</p></div>
      <AddSite go={go} first docsUrl={docsUrl} />
    </div>
  )
  return (
    <div className="x-page">
      <div className="x-head">
        <div><h1>Your sites</h1><p className="x-muted">{sites.length} site{sites.length === 1 ? '' : 's'} · {sites.reduce((n, s) => n + s.visitors_24h, 0).toLocaleString('en')} visitors in the last 24 hours</p></div>
        {!adding && <button className="x-btn primary" onClick={() => go(`${home}?new=1`)}>+ Add a site</button>}
      </div>
      {adding && <AddSite key="add" go={go} first={false} docsUrl={docsUrl} />}
      <div className="x-sites">
        {sites.map((s) => (
          <a key={s.id} className="x-card x-site" href={`/site/${encodeURIComponent(s.domain)}`} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(`/site/${encodeURIComponent(s.domain)}`) }}>
            <div className="x-site-head"><Tile domain={s.domain} big /><b>{s.domain}</b>{s.visitors_24h > 0 && <span className="x-pill"><i />{s.visitors_24h} today</span>}</div>
            <Spark domain={s.domain} />
          </a>
        ))}
      </div>
    </div>
  )
}
