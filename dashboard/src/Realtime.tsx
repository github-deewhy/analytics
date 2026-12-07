import { useEffect, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from './api'
import { countryName, fmt } from './format'
import { NameCell } from './ui'

interface Top { value: string; visitors: number }
interface Live {
  visitors: number
  minutes: { minute: string; visitors: number; pageviews: number }[]
  pages: Top[]; sources: Top[]; countries: Top[]; devices: Top[]
  recent: { ts: string; name: string; pathname: string; country: string | null; device: string | null }[]
}

const ago = (ts: string, now: number) => {
  const s = Math.max(0, Math.round((now - Date.parse(ts)) / 1000))
  return s < 60 ? `${s}s ago` : `${Math.floor(s / 60)} min ago`
}
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Live tab: the last 30 minutes, refreshed every 5 seconds while the browser tab is visible. */
export default function Realtime({ domain, token }: { domain: string; token?: string }) {
  const [data, setData] = useState<Live | null>(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const t = token ? `?token=${encodeURIComponent(token)}` : ''
    let alive = true
    const poll = () => {
      if (document.hidden) return
      api<Live>('GET', `/api/stats/${encodeURIComponent(domain)}/live${t}`).then(
        (d) => { if (alive) { setData(d); setError(''); setNow(Date.now()) } },
        (e) => alive && setError(e.message),
      )
    }
    poll()
    const id = setInterval(poll, 5000)
    document.addEventListener('visibilitychange', poll)
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', poll) }
  }, [domain, token])

  if (error && !data) return <p className="error" role="alert">{error}</p>
  if (!data) return <p className="muted">Loading…</p>
  const views = data.minutes.reduce((n, m) => n + m.pageviews, 0)
  return (
    <div className="stack-lg">
      <section className="cards" aria-label="Right now">
        <div className="stat static"><span className="stat-label">Online now</span><span className="stat-value">{fmt(data.visitors)}</span><span className="delta flat">last 5 minutes</span></div>
        <div className="stat static"><span className="stat-label">Pageviews</span><span className="stat-value">{fmt(views)}</span><span className="delta flat">last 30 minutes</span></div>
      </section>

      <section className="card" aria-label="Visitors per minute">
        <h3 className="section-title">Visitors per minute, last 30 minutes</h3>
        <div style={{ height: 200 }}>
          <ResponsiveContainer>
            <BarChart data={data.minutes} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="minute" tickFormatter={hhmm} stroke="var(--muted)" fontSize={12} minTickGap={36} />
              <YAxis allowDecimals={false} stroke="var(--muted)" fontSize={12} width={36} />
              <Tooltip contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8 }} labelFormatter={(m) => hhmm(String(m))} formatter={(v, n) => [String(v), n === 'visitors' ? 'Visitors' : 'Pageviews']} />
              <Bar dataKey="visitors" fill="var(--accent)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div className="panels">
        <List title="Active pages" rows={data.pages} />
        <List title="Sources" rows={data.sources} />
        <List title="Countries" rows={data.countries} label={countryName} />
        <List title="Devices" rows={data.devices} />
      </div>

      <section className="card panel" aria-label="Recent activity">
        <h3 className="section-title">Recent activity</h3>
        {data.recent.length === 0 ? <p className="muted">No activity in the last 30 minutes.</p> : (
          <table className="rep">
            <thead><tr><th scope="col">When</th><th scope="col">Event</th><th scope="col">Page</th><th scope="col">Country</th><th scope="col">Device</th></tr></thead>
            <tbody>
              {data.recent.map((r, i) => (
                <tr key={`${r.ts}-${i}`}>
                  <td className="muted">{ago(r.ts, now)}</td>
                  <td>{r.name === 'pageview' ? 'Pageview' : r.name}</td>
                  <td>{r.pathname}</td>
                  <td>{r.country ? countryName(r.country) : '–'}</td>
                  <td>{r.device ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}

function List({ title, rows, label }: { title: string; rows: Top[]; label?: (v: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.visitors))
  return (
    <section className="card panel" aria-label={title}>
      <div className="panel-head"><h3>{title}</h3><span className="muted small-text">last 5 min</span></div>
      {rows.length === 0 ? <p className="muted">Nothing right now.</p> : (
        <table className="rep">
          <thead><tr><th scope="col">{title}</th><th scope="col">Visitors</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.value}>
                <NameCell text={label ? label(r.value) : r.value} share={r.visitors / max} />
                <td>{fmt(r.visitors)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
