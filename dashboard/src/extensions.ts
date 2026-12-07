import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, loadFeatures, statsUrl, type FilterSpec, type Filters, type Range } from './api'

/**
 * Extension points for optional dashboard features.
 *
 * The public (default) build contains only this file. Optional modules live in `src/ee/` (proprietary
 * licence); when that folder exists its `index.tsx` is bundled, otherwise these lists stay empty.
 * An optional module is shown only when the server also reports its id in `/api/features`.
 */

export type Common = { domain: string; token?: string; range: Range; filters: Filters; tick: number; onError: (e: string) => void }

export type SetFilter = (k: string, v: FilterSpec | string) => void

/** A optional filter dimension addressed as `<prefix><name>`; the dialog lets the user pick the name from `keysReport`. */
export interface KeyedDimension { id: string; label: string; group: string; prefix: string; keysReport: string; keyLabel: string; noKeys: string }

export interface EeModule {
  /** Extra dashboard tabs. `id` doubles as the server feature name. */
  tabs?: { id: string; label: string; render: (c: Common) => ReactNode }[]
  /** Extra sections in a site's Settings page. */
  /** Extra key-number cards on the Overview tab; `agg` is the current period's aggregate report. */
  overviewStats?: { id: string; render: (agg: Record<string, any>) => ReactNode }[]
  /** Extra table columns. `table` is 'events' (custom events) or 'goals'; shown only when `show(rows)` is true. */
  columns?: { id: string; table: 'events' | 'goals'; header: string; show: (rows: any[]) => boolean; cell: (row: any) => ReactNode }[]
  /** Extra filter dimensions for the filter dialog. */
  filterDimensions?: KeyedDimension[]
  /** Extra panels under the Custom events table; `events` are that table's rows. */
  eventsPanelSections?: { id: string; render: (p: Common & { setFilter: SetFilter; events: any[] | null }) => ReactNode }[]
  /** Extra inputs in the "add goal" form; call `onChange` with extra fields for the goal request body. */
  goalFormFields?: { id: string; render: (p: { type: 'page' | 'event'; onChange: (extra: Record<string, unknown>) => void }) => ReactNode }[]
  settingsSections?: { id: string; render: (p: { siteId: number }) => ReactNode }[]
}

const found = import.meta.glob<EeModule>('./ee/index.tsx', { eager: true })
export const ee: EeModule = Object.values(found)[0] ?? {}

/** Loads a stats report for the current site, range and filters, re-fetching on filter/range/tick changes. */
export function useReport<T>(report: string, { domain, token, range, filters, tick, onError }: Common, extra: Record<string, string> = {}, enabled = true) {
  const [data, setData] = useState<T | null>(null)
  const key = JSON.stringify([domain, report, range, filters, extra, token])
  const lastKey = useRef('')
  useEffect(() => {
    if (!enabled) return
    let live = true
    if (lastKey.current !== key) setData(null) // keep the old numbers on screen while an auto-refresh is in flight
    lastKey.current = key
    api<T>('GET', statsUrl(domain, report, range, filters, token, extra)).then(
      (d) => { if (live) { setData(d); onError('') } },
      (e) => live && onError(e.message),
    )
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick, enabled])
  return data
}

/** Optional features enabled on this server (empty on the this build). */
export function useFeatures(): string[] {
  const { domain, token } = useContext(SiteScopeContext)
  const [features, setFeatures] = useState<string[]>([])
  useEffect(() => { loadFeatures(domain, token).then(setFeatures) }, [domain, token])
  return features
}

/** Wrap a site's pages so `useFeatures` returns the features of that site's owner's settings. */
const SiteScopeContext = createContext<{ domain?: string; token?: string }>({})
export const SiteScope = SiteScopeContext.Provider

/** Extra columns that apply to this table, this server and these rows. */
export function useExtraColumns(table: 'events' | 'goals', rows: unknown[] | null | undefined) {
  const features = useFeatures()
  return (ee.columns ?? []).filter((c) => c.table === table && features.includes(c.id) && !!rows && c.show(rows))
}

/** Optional keyed filter dimensions enabled on this server. */
export function useKeyedDimensions(): KeyedDimension[] {
  const features = useFeatures()
  return (ee.filterDimensions ?? []).filter((d) => features.includes(d.id))
}
