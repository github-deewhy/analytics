import type { ReactNode } from 'react'

/** Shared table pieces used by the public dashboard and the optional extensions. */
export interface Row {
  value: string; visitors: number; pageviews?: number; visits?: number; events?: number; percentage?: number
  bounce_rate?: number; visit_duration?: number; time_on_page?: number | null; scroll_depth?: number | null
  conversion_rate?: number
}

export function NameCell({ text, share, onClick, title }: { text: string; share: number; onClick?: () => void; title?: string }) {
  return (
    <td className="name">
      <div className="barwrap">
        <div className="barfill" style={{ width: `${Math.max(2, share * 100)}%` }} />
        {onClick ? <button className="label" title={title ?? text} onClick={onClick}>{text}</button> : <span className="label" title={text}>{text}</span>}
      </div>
    </td>
  )
}
