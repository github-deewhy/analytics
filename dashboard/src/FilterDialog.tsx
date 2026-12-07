import { useEffect, useMemo, useRef, useState } from 'react'
import { api, OP_LABELS, statsUrl, type FilterSpec, type Filters, type Op, type Range } from './api'
import { countryName, DIM_GROUPS, DIM_LABELS, fmt } from './format'
import { useKeyedDimensions } from './extensions'

interface Suggestion { value: string; visitors: number }
interface GoalRow { id: number; type: string; value: string }

interface Props {
  domain: string
  token?: string
  range: Range
  filters: Filters
  /** filter key being edited (opens at step 2), or undefined to add a new one */
  editKey?: string
  onApply: (key: string, spec: FilterSpec) => void
  onClose: () => void
}

const TEXT_OPS: Op[] = ['contains', 'not_contains', 'matches', 'not_matches']

/** Two-step filter dialog: 1. pick what to filter by, 2. pick an operator and values (with suggestions from your data). */
export default function FilterDialog({ domain, token, range, filters, editKey, onApply, onClose }: Props) {
  const keyedDims = useKeyedDimensions()
  const editKeyed = editKey ? keyedDims.find((d) => editKey.startsWith(d.prefix)) : undefined
  const startDim = editKey ? editKeyed?.id ?? editKey : ''
  const prev = editKey ? filters[editKey] : undefined
  const [dim, setDim] = useState(startDim)
  const [propKey, setPropKey] = useState(editKeyed && editKey ? editKey.slice(editKeyed.prefix.length) : '')
  const [op, setOp] = useState<Op>(prev?.op ?? 'is')
  const [values, setValues] = useState<string[]>(prev?.values ?? [])
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null)
  const [goals, setGoals] = useState<GoalRow[] | null>(null)
  const [propKeys, setPropKeys] = useState<string[] | null>(null)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)

  const isGoal = dim === 'goal'
  const keyed = keyedDims.find((d) => d.id === dim)
  const isProp = !!keyed
  const key = keyed ? (propKey ? `${keyed.prefix}${propKey}` : '') : dim
  const textMode = TEXT_OPS.includes(op)
  const others = useMemo(() => Object.fromEntries(Object.entries(filters).filter(([k]) => k !== key)), [filters, key])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  // load what the second step needs
  useEffect(() => {
    if (!dim) return
    let live = true
    setError('')
    if (isGoal) {
      api<GoalRow[]>('GET', statsUrl(domain, 'goals', range, {}, token)).then((g) => live && setGoals(g), (e) => live && setError(e.message))
    } else if (keyed && propKeys === null) {
      api<{ key: string }[]>('GET', statsUrl(domain, keyed.keysReport, range, {}, token)).then((k) => live && setPropKeys(k.map((x) => x.key)), (e) => live && setError(e.message))
    } else if (key) {
      setSuggestions(null)
      api<Suggestion[]>('GET', statsUrl(domain, 'breakdown', range, others, token, { property: key, limit: '200' })).then(
        (r) => live && setSuggestions(r), (e) => live && setError(e.message),
      )
    }
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dim, key])

  const label = (v: string) => (dim === 'country' ? `${countryName(v)} (${v})` : v)
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (suggestions ?? []).filter((s) => !q || s.value.toLowerCase().includes(q) || label(s.value).toLowerCase().includes(q))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestions, query, dim])
  const toggle = (v: string) => setValues((cur) => (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]))
  const typed = query.trim()
  const canAddTyped = !!typed && !textMode && !(suggestions ?? []).some((s) => s.value === typed) && !values.includes(typed)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    let vals = values
    if (textMode) vals = query.split(',').map((v) => v.trim()).filter(Boolean)
    if (!key || !vals.length) return
    onApply(key, { op: isGoal ? (op === 'is_not' ? 'is_not' : 'is') : op, values: vals })
  }

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="fd-title" ref={box}>
        <div className="dialog-head">
          <h3 id="fd-title">{!dim ? 'Filter by…' : `Filter by ${DIM_LABELS[dim] ?? keyed?.label ?? dim}`}</h3>
          <button className="btn small" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {!dim ? (
          <div className="dialog-body">
            {DIM_GROUPS.map(([group, dims]) => (
              <section key={group}>
                <h4>{group}</h4>
                <div className="pick-grid">
                  {dims.map((d) => <button key={d} className="pick" onClick={() => { setDim(d); setOp('is'); setValues([]) }}>{DIM_LABELS[d]}</button>)}
                  {keyedDims.filter((k) => k.group === group).map((k) => <button key={k.id} className="pick" onClick={() => { setDim(k.id); setOp('is'); setValues([]) }}>{k.label}</button>)}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <form onSubmit={submit} className="dialog-body">
            {isProp && (
              <label className="field">{keyed?.keyLabel}
                <select value={propKey} onChange={(e) => { setPropKey(e.target.value); setValues([]) }} autoFocus>
                  <option value="">{propKeys === null ? 'Loading…' : propKeys.length ? `Choose ${keyed?.keyLabel.toLowerCase()}…` : keyed?.noKeys}</option>
                  {propKeys?.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
              </label>
            )}

            {isGoal ? (
              <fieldset className="field">
                <legend>Visitors who completed</legend>
                {goals?.length === 0 && <p className="muted">No goals yet. Add one in Settings → Goals.</p>}
                {goals?.map((g) => {
                  const v = `${g.type}:${g.value}`
                  return <label className="choice" key={g.id}><input type="radio" name="goal" checked={values[0] === v} onChange={() => setValues([v])} /> {g.type === 'page' ? 'Visit ' : ''}{g.value}</label>
                })}
                <label className="choice"><input type="checkbox" checked={op === 'is_not'} onChange={(e) => setOp(e.target.checked ? 'is_not' : 'is')} /> Invert: visitors who did <b>not</b> complete it</label>
              </fieldset>
            ) : (!isProp || key) && (
              <>
                <label className="field">Condition
                  <select value={op} onChange={(e) => { setOp(e.target.value as Op); setQuery('') }}>
                    {(Object.keys(OP_LABELS) as Op[]).map((o) => <option key={o} value={o}>{OP_LABELS[o]}</option>)}
                  </select>
                </label>

                {textMode ? (
                  <label className="field">Value
                    <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={op.endsWith('matches') ? '/blog/*' : 'text to look for'} />
                    <span className="muted small-text">{op.endsWith('matches') ? 'Use * as a wildcard. ' : ''}Separate several values with commas; any match counts.</span>
                  </label>
                ) : (
                  <div className="field">
                    <label htmlFor="fd-search">Value</label>
                    <input id="fd-search" autoFocus={!isProp} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search, or type a value and press Enter"
                      onKeyDown={(e) => { if (e.key === 'Enter' && canAddTyped) { e.preventDefault(); toggle(typed); setQuery('') } }} />
                    {values.length > 0 && (
                      <div className="chips" style={{ marginTop: 6 }}>
                        {values.map((v) => <span className="chip" key={v}>{label(v)}<button type="button" aria-label={`Remove ${v}`} onClick={() => toggle(v)}>✕</button></span>)}
                      </div>
                    )}
                    <div className="suggest" role="listbox" aria-label="Values from your data">
                      {canAddTyped && <button type="button" className="suggest-row" onClick={() => { toggle(typed); setQuery('') }}>Use “{typed}”</button>}
                      {suggestions === null && !error && <span className="muted pad">Loading…</span>}
                      {suggestions && shown.length === 0 && !canAddTyped && <span className="muted pad">No matching values in this date range</span>}
                      {shown.map((s) => (
                        <label className="suggest-row" key={s.value}>
                          <input type="checkbox" checked={values.includes(s.value)} onChange={() => toggle(s.value)} />
                          <span className="grow">{label(s.value)}</span><span className="muted">{fmt(s.visitors)}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {error && <p className="error" role="alert">{error}</p>}
            <div className="dialog-foot">
              {!editKey && <button type="button" className="btn" onClick={() => { setDim(''); setValues([]); setQuery('') }}>← Back</button>}
              <span className="grow" />
              <button type="button" className="btn" onClick={onClose}>Cancel</button>
              <button className="btn primary" type="submit" disabled={!key || (!values.length && !(textMode && query.trim()))}>Apply filter</button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
