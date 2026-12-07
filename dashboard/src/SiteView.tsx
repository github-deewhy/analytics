import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  api, exportUrl, metaUrl, OP_LABELS, PRESETS, rangeFor, statsUrl,
  type Filters, type FilterSpec, type Interval, type Meta, type Range,
} from './api'
import FilterDialog from './FilterDialog'
import { countryName, dur, filterLabel, fmt, pct } from './format'
import Segments from './Segments'
import Settings from './Settings'
import { ee, useExtraColumns, useFeatures, useKeyedDimensions, useReport, type Common, type SetFilter } from './extensions'
import { NameCell, type Row } from './ui'

import Realtime from './Realtime'
const WorldMap = lazy(() => import('./WorldMap')) // keeps the map shapes out of the main bundle

interface Agg {
  visitors: number; pageviews: number; visits: number; views_per_visit: number; bounce_rate: number; visit_duration: number
  time_on_page: number; scroll_depth: number
}
interface Point { date: string; visitors: number; visits: number; pageviews: number; views_per_visit: number; bounce_rate: number; visit_duration: number }
interface Goal { id: number; type: string; value: string; props: Record<string, string> | null; visitors: number; events: number; conversion_rate: number }


type Metric = 'visitors' | 'visits' | 'pageviews' | 'views_per_visit' | 'bounce_rate' | 'visit_duration'
const METRICS: { key: Metric; label: string; hint: string; fmt: (n: number) => string; invert?: boolean }[] = [
  { key: 'visitors', label: 'Unique visitors', hint: 'People who visited (counted per day)', fmt },
  { key: 'visits', label: 'Total visits', hint: 'Sessions, ended after 30 minutes of inactivity', fmt },
  { key: 'pageviews', label: 'Pageviews', hint: 'Total pages viewed', fmt },
  { key: 'views_per_visit', label: 'Views per visit', hint: 'Average pages per visit', fmt: (n) => String(n) },
  { key: 'bounce_rate', label: 'Bounce rate', hint: 'Visits with a single interaction', fmt: (n) => `${Math.round(n)}%`, invert: true },
  { key: 'visit_duration', label: 'Visit duration', hint: 'Average time between first and last activity', fmt: dur },
]

/** `bare` hides the site header (used when a shared dashboard is shown inside another page). */
export default function SiteView({ domain, token, onBack, bare }: { domain: string; token?: string; onBack?: () => void; bare?: boolean }) {
  const [preset, setPreset] = useState('30d')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const [intervalSel, setIntervalSel] = useState<Interval | 'auto'>('auto')
  const [filters, setFilters] = useState<Filters>({})
  const [tab, setTab] = useState<string>('overview')
  const [live, setLive] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [meta, setMeta] = useState<Meta | null>(null)
  const [metaKey, setMetaKey] = useState(0)
  const [auto, setAuto] = useState(true)
  const [tick, setTick] = useState(0)
  const [dialog, setDialog] = useState<{ editKey?: string } | null>(null)
  const readOnly = !!token
  const features = useFeatures()
  const keyed = useKeyedDimensions()
  const extraTabs = (ee.tabs ?? []).filter((t) => features.includes(t.id))

  useEffect(() => {
    api<Meta>('GET', metaUrl(domain, token)).then(setMeta, (e) => setError(e.message))
  }, [domain, token, metaKey])

  useEffect(() => {
    const t = token ? `?token=${encodeURIComponent(token)}` : ''
    const poll = () => api('GET', `/api/stats/${encodeURIComponent(domain)}/realtime${t}`).then((r) => setLive(r.visitors), () => {})
    poll()
    const id = setInterval(poll, 15000)
    return () => clearInterval(id)
  }, [domain, token])

  const range = meta ? rangeFor(preset, meta, custom, intervalSel) : null
  const includesToday = !!range && !!meta && range.to >= meta.today
  const days = range ? Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86400000) + 1 : 0

  // refresh every 30 s while the range includes today
  useEffect(() => {
    if (!auto || !includesToday) return
    const id = setInterval(() => setTick((t) => t + 1), 30000)
    return () => clearInterval(id)
  }, [auto, includesToday])

  const setFilter: SetFilter = (k, spec) => setFilters((f) => ({ ...f, [k]: typeof spec === 'string' ? { op: 'is', values: [spec] } : spec }))
  const common: Common | null = range && { domain, token, range, filters, tick, onError: setError }
  const nFilters = Object.keys(filters).length

  return (
    <div className={readOnly ? 'container' : ''} style={{ paddingTop: readOnly ? 16 : 0 }}>
      {!bare && <div className="site-head">
        {onBack && <button className="btn small" onClick={onBack} aria-label="Back to all sites">←</button>}
        <h2>{domain}</h2>
        <button className="live" title="Visitors with activity in the last 5 minutes. Open the live view." onClick={() => setTab('live')}><span className="dot" /> {live ?? '–'} online now</button>
      </div>}

      {tab !== 'live' && <div className="toolbar">
        <div className="toolbar-group">
          <select aria-label="Date range" value={preset} onChange={(e) => setPreset(e.target.value)}>
            {Object.entries(PRESETS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {preset === 'custom' && meta && range && (
            <>
              <input type="date" aria-label="From date" max={meta.today} value={custom.from || range.from} onChange={(e) => setCustom((c) => ({ from: e.target.value, to: c.to || meta.today }))} />
              <span className="muted">to</span>
              <input type="date" aria-label="To date" max={meta.today} value={custom.to || range.to} onChange={(e) => setCustom((c) => ({ from: c.from || range.from, to: e.target.value }))} />
            </>
          )}
          <select aria-label="Chart interval" value={intervalSel} onChange={(e) => setIntervalSel(e.target.value as Interval | 'auto')}>
            <option value="auto">Interval: automatic</option>
            {days <= 31 && <option value="hour">Interval: hourly</option>}
            <option value="day">Interval: daily</option>
            <option value="month">Interval: monthly</option>
          </select>
          <button className="btn" onClick={() => setDialog({})}>＋ Add filter</button>
          {!readOnly && <Segments domain={domain} filters={filters} onApply={setFilters} />}
        </div>
        <div className="toolbar-group">
          {includesToday && <label className="check"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto-refresh</label>}
          {range && <a className="btn" href={exportUrl(domain, range, filters, token)} download title="Download every report as CSV files in one ZIP">Export CSV</a>}
        </div>
      </div>}

      {nFilters > 0 && (
        <div className="filter-bar" aria-label="Active filters">
          <span className="muted">Filtered by</span>
          {Object.entries(filters).map(([k, f]) => (
            <span className="chip" key={k}>
              <button className="chip-main" title="Edit this filter" onClick={() => setDialog({ editKey: k })}>
                <b>{filterLabel(k, keyed)}</b> {OP_LABELS[f.op].replace(' (* wildcard)', '')} {f.values.map((v) => (k === 'country' ? countryName(v) : v)).join(', ')}
              </button>
              <button aria-label={`Remove filter ${filterLabel(k, keyed)}`} onClick={() => setFilters(({ [k]: _, ...rest }) => rest)}>✕</button>
            </span>
          ))}
          {nFilters > 1 && <button className="btn small" onClick={() => setFilters({})}>Clear all</button>}
        </div>
      )}

      {dialog && range && (
        <FilterDialog domain={domain} token={token} range={range} filters={filters} editKey={dialog.editKey}
          onApply={(k, spec) => { setFilter(k, spec); setDialog(null) }} onClose={() => setDialog(null)} />
      )}

      <div className="tabs" role="tablist">
        {[['overview', 'Overview'], ['live', 'Live'], ['goals', 'Goals'], ...extraTabs.map((t) => [t.id, t.label]), ...(readOnly ? [] : [['settings', 'Settings']])].map(([id, label]) => (
          <button key={id} className="tab" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {error && <p className="error" role="alert">{error}</p>}
      {!common && !error && tab !== 'settings' && tab !== 'live' && <p className="muted">Loading…</p>}
      {tab === 'live' && <Realtime domain={domain} token={token} />}
      {common && tab === 'overview' && <Overview {...common} setFilter={setFilter} />}
      {common && tab === 'goals' && <Goals {...common} setFilter={setFilter} />}
      {common && extraTabs.map((t) => tab === t.id && <div key={t.id}>{t.render(common)}</div>)}
      {tab === 'settings' && !readOnly && <Settings domain={domain} onSiteChanged={() => setMetaKey((k) => k + 1)} />}
    </div>
  )
}

function Delta({ cur, prev, invert }: { cur: number; prev: number; invert?: boolean }) {
  if (!prev) return <span className="delta flat">no earlier data</span>
  const p = Math.round(((cur - prev) / prev) * 100)
  const good = invert ? p < 0 : p > 0
  return <span className={`delta ${p === 0 ? 'flat' : good ? 'up' : 'down'}`} title="Compared with the previous period of the same length">{p > 0 ? '▲' : p < 0 ? '▼' : '＝'} {Math.abs(p)}%</span>
}

function Overview(props: Common & { setFilter: SetFilter }) {
  const [metric, setMetric] = useState<Metric>('visitors')
  const [details, setDetails] = useState(false)
  const features = useFeatures()
  const agg = useReport<{ current: Agg; previous: Agg }>('aggregate', props)
  const series = useReport<Point[]>('timeseries', props)
  const notes = useReport<{ id: number; date: string; text: string }[]>('annotations', { ...props, filters: {} })
  const c = agg?.current
  const p = agg?.previous
  const m = METRICS.find((x) => x.key === metric)!
  const tickFmt = (d: string) => (props.range.interval === 'hour' ? d.slice(11, 13) + ':00' : props.range.interval === 'month' ? d.slice(0, 7) : d.slice(5))
  // annotations sit on the chart bucket that contains their date; several in one bucket share one line
  const bucket = (d: string) => (props.range.interval === 'month' ? `${d.slice(0, 7)}-01` : props.range.interval === 'hour' ? `${d}T00:00:00` : d)
  const marks = new Map<string, string[]>()
  for (const n of notes ?? []) if (series?.some((pt) => pt.date === bucket(n.date))) marks.set(bucket(n.date), [...(marks.get(bucket(n.date)) ?? []), n.text])
  return (
    <div className="stack-lg">
      <section aria-label="Key numbers">
        <div className="cards">
          {METRICS.map((x) => (
            <button key={x.key} className="stat" aria-pressed={metric === x.key} onClick={() => setMetric(x.key)} title={`${x.hint}. Click to show on the chart.`}>
              <span className="stat-label">{x.label}</span>
              <span className="stat-value">{c ? x.fmt(c[x.key]) : '–'}</span>
              {c && p && p[x.key] ? <Delta cur={c[x.key]} prev={p[x.key]} invert={x.invert} /> : <span className="delta flat">&nbsp;</span>}
            </button>
          ))}
          {c && c.time_on_page > 0 && <div className="stat static"><span className="stat-label">Time on page</span><span className="stat-value">{dur(c.time_on_page)}</span><span className="delta flat">average</span></div>}
          {c && c.scroll_depth > 0 && <div className="stat static"><span className="stat-label">Scroll depth</span><span className="stat-value">{Math.round(c.scroll_depth)}%</span><span className="delta flat">average</span></div>}
          {c && (ee.overviewStats ?? []).filter((x) => features.includes(x.id)).map((x) => <Fragment key={x.id}>{x.render(c)}</Fragment>)}
        </div>
      </section>

      <section className="card" aria-label={`${m.label} over time`}>
        <h3 className="section-title">{m.label} over time</h3>
        <div style={{ height: 260 }}>
          {series && (
            <ResponsiveContainer>
              <AreaChart data={series} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="date" tickFormatter={tickFmt} stroke="var(--muted)" fontSize={12} minTickGap={28} />
                <YAxis allowDecimals={metric === 'views_per_visit'} stroke="var(--muted)" fontSize={12} tickFormatter={(v) => m.fmt(Number(v))} width={52} />
                <Tooltip contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8 }} labelFormatter={(d) => tickFmt(String(d))} formatter={(v) => [m.fmt(Number(v)), m.label]} />
                {[...marks].map(([x, texts]) => <ReferenceLine key={x} x={x} stroke="var(--muted)" strokeDasharray="4 3" ifOverflow="hidden" />)}
                <Area type="monotone" dataKey={metric} name={m.label} stroke="var(--accent)" fill="var(--accent)" fillOpacity={0.2} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
        {marks.size > 0 && (
          <ul className="notes" aria-label="Annotations">
            {[...marks].map(([x, texts]) => <li key={x}><span className="muted">{tickFmt(x)}</span> {texts.join(' · ')}</li>)}
          </ul>
        )}
      </section>

      <div className="section-bar">
        <h3 className="section-title">Reports</h3>
        <label className="check"><input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} /> Show more columns (views, bounce rate, duration)</label>
      </div>
      <div className={`panels ${details ? 'wide' : ''}`}>
        <Panel title="Traffic sources" details={details} tabs={[['channel', 'Channels'], ['source', 'Sources'], ['referrer', 'Referrer URLs'], ['utm_source', 'UTM source'], ['utm_medium', 'UTM medium'], ['utm_campaign', 'UTM campaign'], ['utm_term', 'UTM term'], ['utm_content', 'UTM content']]} {...props} />
        <Panel title="Pages" details={details} tabs={[['page', 'Top pages'], ['entry_page', 'Entry pages'], ['exit_page', 'Exit pages'], ['hostname', 'Hostnames']]} {...props} />
        <Panel title="Locations" details={details} tabs={[['country', 'Countries'], ['region', 'Regions'], ['city', 'Cities']]} {...props} />
        <Panel title="Devices" details={details} tabs={[['browser', 'Browsers'], ['browser_version', 'Browser versions'], ['os', 'Operating systems'], ['os_version', 'OS versions'], ['device', 'Device types'], ['screen', 'Screen sizes']]} {...props} />
      </div>
      <EventsPanel {...props} />
    </div>
  )
}

/** Name cell with a proportional bar behind it; clicking the name filters the dashboard. */
function Panel(props: Common & { title: string; details: boolean; tabs: [string, string][]; setFilter: SetFilter }) {
  const [active, setActive] = useState(props.tabs[0][0])
  const rows = useReport<Row[]>('breakdown', props, { property: active })
  // The Locations map always shows every country, whichever view the table is on. It ignores the country filter
  // itself, otherwise one click would leave only that country on the map and no way to pick another.
  const isLocations = props.title === 'Locations'
  const { country: picked, ...otherFilters } = props.filters
  const mapRows = useReport<Row[]>('breakdown', { ...props, filters: otherFilters }, { property: 'country' }, isLocations)
  const max = Math.max(1, ...(rows ?? []).map((r) => r.visitors))
  const label = props.tabs.find((t) => t[0] === active)?.[1] ?? ''
  const hasEng = props.details && !!rows?.some((r) => r.time_on_page != null)
  const cols = 2 + (props.details ? 3 : 0) + (hasEng ? 2 : 0)
  return (
    <section className="card panel" aria-label={props.title}>
      <div className="panel-head">
        <h3>{props.title}</h3>
        <select aria-label={`${props.title}: choose a view`} value={active} onChange={(e) => setActive(e.target.value)}>
          {props.tabs.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      {isLocations && !!mapRows?.length && (
        <Suspense fallback={null}><WorldMap rows={mapRows} selected={picked?.op === 'is' ? picked.values : []} onPick={(c) => props.setFilter('country', c)} /></Suspense>
      )}
      {isLocations && active !== 'country' && !!mapRows?.length && <p className="muted small-text" style={{ margin: '0 0 8px' }}>The map shows visitors per country. Regions and cities are listed below.</p>}
      <div className={props.details ? 'table-scroll' : undefined}>
        <table className="rep" style={props.details ? { minWidth: 280 + cols * 76 } : undefined}>
          <thead>
            <tr>
              <th scope="col">{label}</th><th scope="col">Visitors</th><th scope="col" title="Share of all visitors">%</th>
              {props.details && <><th scope="col">Views</th><th scope="col">Bounce</th><th scope="col">Duration</th></>}
              {hasEng && <><th scope="col">Time</th><th scope="col">Scroll</th></>}
            </tr>
          </thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.value}>
                <NameCell text={active === 'country' ? countryName(r.value) : r.value} share={r.visitors / max}
                  title={`Show only ${r.value}`} onClick={() => props.setFilter(active, r.value === 'Direct / None' ? '(none)' : r.value)} />
                <td>{fmt(r.visitors)}</td><td className="muted">{pct(r.percentage ?? 0)}</td>
                {props.details && <><td>{fmt(r.pageviews ?? 0)}</td><td>{pct(r.bounce_rate ?? 0)}</td><td>{dur(r.visit_duration ?? 0)}</td></>}
                {hasEng && <><td>{r.time_on_page != null ? dur(r.time_on_page) : '–'}</td><td>{r.scroll_depth != null ? `${Math.round(r.scroll_depth)}%` : '–'}</td></>}
              </tr>
            ))}
            {!rows && <tr><td className="muted" colSpan={cols}>Loading…</td></tr>}
            {rows && rows.length === 0 && <tr><td className="muted" colSpan={cols}>No data for this period</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** Custom events (click to filter by goal), plus any optional panels. */
function EventsPanel(props: Common & { setFilter: SetFilter }) {
  const events = useReport<Row[]>('breakdown', props, { property: 'event' })
  const features = useFeatures()
  const max = Math.max(1, ...(events ?? []).map((r) => r.visitors))
  const extra = useExtraColumns('events', events)
  return (
    <div className="panels">
      <section className="card panel" aria-label="Custom events">
        <div className="panel-head"><h3>Custom events</h3></div>
        <div className="table-scroll"><table className="rep" style={{ minWidth: 150 + (3 + extra.length) * 76 }}>
          <thead><tr><th scope="col">Event</th><th scope="col">Visitors</th><th scope="col">Total</th><th scope="col" title="Visitors who triggered it ÷ all visitors">Conv.</th>{extra.map((x) => <th key={x.id} scope="col">{x.header}</th>)}</tr></thead>
          <tbody>
            {events?.map((r) => (
              <tr key={r.value}>
                <NameCell text={r.value} share={r.visitors / max} title={`Show only visitors who triggered ${r.value}`} onClick={() => props.setFilter('goal', `event:${r.value}`)} />
                <td>{fmt(r.visitors)}</td><td>{fmt(r.events ?? 0)}</td><td className="muted">{pct(r.conversion_rate ?? 0)}</td>{extra.map((x) => <td key={x.id}>{x.cell(r)}</td>)}
              </tr>
            ))}
            {!events && <tr><td className="muted" colSpan={4}>Loading…</td></tr>}
            {events && events.length === 0 && <tr><td className="muted" colSpan={4}>No custom events in this period</td></tr>}
          </tbody>
        </table></div>
      </section>

      {(ee.eventsPanelSections ?? []).filter((s) => features.includes(s.id)).map((s) => <Fragment key={s.id}>{s.render({ ...props, events })}</Fragment>)}
    </div>
  )
}

function Table({ children, cols }: { children: ReactNode; cols: number }) {
  return <div className="table-scroll"><table className="rep" style={{ minWidth: 150 + (cols - 1) * 76 }}>{children}</table></div>
}

function Goals(props: Common & { setFilter: SetFilter }) {
  const goals = useReport<Goal[]>('goals', props)
  const extra = useExtraColumns('goals', goals)
  const max = Math.max(1, ...(goals ?? []).map((g) => g.visitors))
  return (
    <section className="card panel">
      <div className="panel-head"><h3>Goal conversions</h3></div>
      {goals?.length === 0 && <p className="muted">No goals yet. Add some in Settings → Goals.</p>}
      {!!goals?.length && (
        <Table cols={4 + extra.length}>
          <thead><tr><th scope="col">Goal</th><th scope="col">Visitors</th><th scope="col">Total</th><th scope="col" title="Visitors who converted ÷ all visitors">Conv.</th>{extra.map((x) => <th key={x.id} scope="col">{x.header}</th>)}</tr></thead>
          <tbody>
            {goals.map((g) => (
              <tr key={g.id}>
                <NameCell text={`${g.type === 'page' ? 'Visit ' : ''}${g.value}${g.props ? ` (${Object.entries(g.props).map(([k, v]) => `${k}=${v}`).join(', ')})` : ''}`}
                  share={g.visitors / max} title="Show only visitors who completed this goal" onClick={() => props.setFilter('goal', `${g.type}:${g.value}`)} />
                <td>{fmt(g.visitors)}</td><td>{fmt(g.events)}</td><td className="muted">{g.conversion_rate}%</td>{extra.map((x) => <td key={x.id}>{x.cell(g)}</td>)}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  )
}

