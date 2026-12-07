import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, type Filters } from './api'

interface Segment { id: number; name: string; filters: Filters }

/** Saved segments: pick one to apply its filters, or save the current filter set under a name. Owner view only. */
export default function Segments({ domain, filters, onApply }: { domain: string; filters: Filters; onApply: (f: Filters) => void }) {
  const [siteId, setSiteId] = useState<number | null>(null)
  const [list, setList] = useState<Segment[]>([])
  const [selected, setSelected] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    api<{ id: number; domain: string }[]>('GET', '/api/sites').then((s) => setSiteId(s.find((x) => x.domain === domain)?.id ?? null), () => {})
  }, [domain])
  const load = useCallback(() => {
    if (siteId !== null) api<Segment[]>('GET', `/api/sites/${siteId}/segments`).then(setList, () => {})
  }, [siteId])
  useEffect(load, [load])

  if (siteId === null) return null
  const hasFilters = Object.keys(filters).length > 0
  const current = list.find((s) => String(s.id) === selected)

  const save = async () => {
    const name = prompt('Name for this segment', current?.name ?? '')?.trim()
    if (!name) return
    setErr('')
    try {
      const seg = await api<Segment>('POST', `/api/sites/${siteId}/segments`, { name, filters })
      setSelected(String(seg.id))
      load()
    } catch (e) { setErr((e as ApiError).message) }
  }
  const remove = async () => {
    if (!current || !confirm(`Delete the segment "${current.name}"?`)) return
    await api('DELETE', `/api/sites/${siteId}/segments/${current.id}`)
    setSelected('')
    load()
  }

  return (
    <>
      {list.length > 0 && (
        <select aria-label="Saved segments" value={selected} onChange={(e) => {
          setSelected(e.target.value)
          const seg = list.find((s) => String(s.id) === e.target.value)
          if (seg) onApply(seg.filters)
        }}>
          <option value="">Segments…</option>
          {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      )}
      {hasFilters && <button className="btn" onClick={save} title="Save the current filters as a named segment">Save segment</button>}
      {current && <button className="btn small danger" onClick={remove} aria-label={`Delete segment ${current.name}`}>✕</button>}
      {err && <span className="error" role="alert">{err}</span>}
    </>
  )
}
