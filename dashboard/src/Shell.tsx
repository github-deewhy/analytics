import { useEffect, useState, type ReactNode } from 'react'
import { api } from './api'
import './app.css'

export interface SiteRow { id: number; domain: string; visitors_24h: number }
type Go = (to: string) => void

/** Coloured initial standing in for a site's icon. */
export const Tile = ({ domain, big }: { domain: string; big?: boolean }) => {
  const hue = [...domain].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
  return <span className={big ? 'x-tile big' : 'x-tile'} style={{ background: `hsl(${hue} 70% 94%)`, color: `hsl(${hue} 55% 38%)` }} aria-hidden="true">{domain[0].toUpperCase()}</span>
}

export interface ShellProps {
  email: string
  path: string
  go: Go
  logout: () => void
  /** Path of the list of sites. */
  home: string
  /** Extra entries in the account menu. */
  menu?: { href: string; label: string }[]
  /** Links at the bottom of the sidebar. */
  help: { href: string; label: string }[]
  /** Shown in the sidebar above the help links. */
  extra?: ReactNode
  /** Shown above every page. */
  banner?: ReactNode
  children: ReactNode
}

/** Layout of every signed-in page: sidebar with your sites and account menu, page on the right. */
export function AppShell({ email, path, go, logout, home, menu = [], help, extra, banner, children }: ShellProps) {
  const [sites, setSites] = useState<SiteRow[]>([])
  const [open, setOpen] = useState(false)
  const [userMenu, setUserMenu] = useState(false)
  useEffect(() => { api<SiteRow[]>('GET', '/api/sites').then(setSites, () => {}) }, [path])
  useEffect(() => { setOpen(false); setUserMenu(false) }, [path])
  useEffect(() => {
    if (!userMenu) return
    const close = () => setUserMenu(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [userMenu])
  const link = (to: string, body: ReactNode, current = path === to, role?: string) => (
    <a href={to} role={role} aria-current={current ? 'page' : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(to) }}>{body}</a>
  )
  const brand = link(home, <><span className="x-mark" aria-hidden="true" /> Analytics</>, false)
  return (
    <div className={open ? 'x x-open' : 'x'}>
      <header className="x-top">
        <button className="x-burger" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}><span /><span /><span /></button>
        {brand}
      </header>
      <aside className="x-side">
        <div className="x-brand">{brand}</div>
        <nav className="x-nav" aria-label="Sites">
          {link(home, <><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3h6v6H3zM11 3h6v6h-6zM3 11h6v6H3zM11 11h6v6h-6z" /></svg> All sites</>)}
          <div className="x-label">Your sites</div>
          {sites.map((s) => link(`/site/${encodeURIComponent(s.domain)}`, <><Tile domain={s.domain} /><span className="x-name">{s.domain}</span>{s.visitors_24h > 0 && <span className="x-live" title="Visitors in the last 24 hours">{s.visitors_24h}</span>}</>, decodeURIComponent(path) === `/site/${s.domain}`))}
          {link(`${home}?new=1`, <><span className="x-plus" aria-hidden="true">+</span> Add a site</>, false)}
        </nav>
        {extra}
        <nav className="x-nav x-foot" aria-label="Help">
          {help.map((h) => <a key={h.href} href={h.href}>{h.label}</a>)}
        </nav>
        <div className="x-user">
          <button aria-haspopup="menu" aria-expanded={userMenu} onClick={(e) => { e.stopPropagation(); setUserMenu(!userMenu) }}>
            <span className="x-avatar" aria-hidden="true">{email[0].toUpperCase()}</span><span className="x-name">{email}</span><span aria-hidden="true">⋯</span>
          </button>
          {userMenu && (
            <div className="x-menu" role="menu">
              {menu.map((m) => <span key={m.href}>{link(m.href, m.label, path === m.href, 'menuitem')}</span>)}
              <button role="menuitem" onClick={logout}>Log out</button>
            </div>
          )}
        </div>
      </aside>
      <div className="x-scrim" onClick={() => setOpen(false)} />
      <main className="x-main">{banner}{children}</main>
    </div>
  )
}
