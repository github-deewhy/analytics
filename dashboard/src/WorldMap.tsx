import { useMemo } from 'react'
import { geoNaturalEarth1, geoPath } from 'd3-geo'
import { feature } from 'topojson-client'
import type { GeometryCollection, Topology } from 'topojson-specification'
import world from 'world-atlas/countries-110m.json'
import { NUMERIC_TO_ALPHA2 } from './countryCodes'
import { countryName, fmt } from './format'

const W = 960
const H = 480

/** Choropleth of visitors per country. Click a country to filter the dashboard by it. */
export default function WorldMap({ rows, selected = [], onPick }: { rows: { value: string; visitors: number }[]; selected?: string[]; onPick: (code: string) => void }) {
  const shapes = useMemo(() => {
    const topo = world as unknown as Topology
    const all = feature(topo, topo.objects.countries as GeometryCollection)
    // Antarctica (010) has no visitors and only wastes space; fit the projection to the rest of the world
    const fc = { ...all, features: all.features.filter((f) => String(f.id) !== '010') }
    const path = geoPath(geoNaturalEarth1().fitSize([W, H], fc))
    return fc.features.map((f) => ({ id: String(f.id ?? ''), d: path(f) ?? '', code: NUMERIC_TO_ALPHA2[String(f.id ?? '')] ?? '' }))
  }, [])
  const byCode = new Map(rows.map((r) => [r.value, r.visitors]))
  const max = Math.max(1, ...rows.map((r) => r.visitors))
  return (
    <svg className="worldmap" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Visitors by country">
      {shapes.map((s, i) => {
        const n = byCode.get(s.code) ?? 0
        // square-root scale so a few busy countries do not wash out the rest
        const fill = n ? `color-mix(in srgb, var(--accent) ${Math.round(18 + 82 * Math.sqrt(n / max))}%, var(--card))` : undefined
        return (
          <path key={`${s.id}-${i}`} d={s.d} className={`land${n ? ' hit' : ''}${selected.includes(s.code) ? ' picked' : ''}`} style={fill ? { fill } : undefined}
            onClick={n ? () => onPick(s.code) : undefined}>
            <title>{!s.code ? '' : n ? `${countryName(s.code)}: ${fmt(n)} visitors` : countryName(s.code)}</title>
          </path>
        )
      })}
    </svg>
  )
}
