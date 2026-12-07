import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, ApiError } from './api'
import SiteView from './SiteView'
import { AppShell } from './Shell'
import { Home } from './Home'
import { SiteScope } from './extensions'

interface User { id: number; email: string }

function useRoute() {
  const [path, setPath] = useState(location.pathname + location.search)
  useEffect(() => {
    const on = () => setPath(location.pathname + location.search)
    window.addEventListener('popstate', on)
    return () => window.removeEventListener('popstate', on)
  }, [])
  const go = useCallback((to: string) => {
    history.pushState(null, '', to)
    setPath(to)
  }, [])
  return { path, go }
}

export default function App() {
  const { path, go } = useRoute()
  const [user, setUser] = useState<User | null | undefined>(undefined)

  useEffect(() => {
    api<User>('GET', '/api/auth/me').then(setUser, () => setUser(null))
  }, [])

  const url = new URL(path, location.origin)
  const share = url.pathname.match(/^\/share\/([^/]+)$/)
  if (share) {
    const d = decodeURIComponent(share[1]), t = url.searchParams.get('token') ?? ''
    return <SiteScope value={{ domain: d, token: t }}><SiteView domain={d} token={t} bare={url.searchParams.get('bare') === '1'} /></SiteScope>
  }

  if (user === undefined) return <p className="muted" style={{ padding: 24 }}>Loading…</p>
  if (!user) return <Auth onDone={(u) => { setUser(u); go('/') }} />

  const site = url.pathname.match(/^\/site\/([^/]+)$/)
  const logout = async () => {
    await api('POST', '/api/auth/logout')
    setUser(null)
    go('/')
  }
  const content = site
    ? <SiteScope value={{ domain: decodeURIComponent(site[1]) }}><SiteView key={site[1]} domain={decodeURIComponent(site[1])} /></SiteScope>
    : <Home go={go} home="/" docsUrl={DOCS} />
  return <AppShell email={user.email} path={url.pathname} go={go} logout={logout} home="/" help={HELP}>{content}</AppShell>
}

const DOCS = 'https://github.com/github-deewhy/analytics/tree/main/docs'
const HELP = [{ href: DOCS, label: 'Documentation' }, { href: 'https://github.com/github-deewhy/analytics/issues', label: 'Report a problem' }]

function Auth({ onDone }: { onDone: (u: User) => void }) {
  const [status, setStatus] = useState<{ has_users: boolean; registration_open: boolean } | null>(null)
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => {
    api('GET', '/api/auth/status').then((s) => {
      setStatus(s)
      if (!s.has_users) setMode('register')
    })
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    try {
      onDone(await api<User>('POST', `/api/auth/${mode}`, { email, password }))
    } catch (e) {
      setErr((e as ApiError).message)
    }
  }
  return (
    <form className="card stack auth-box" onSubmit={submit}>
      <h2>{mode === 'register' ? (status?.has_users ? 'Create account' : 'Create the admin account') : 'Log in'}</h2>
      <div><label htmlFor="email">Email</label><input id="email" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} style={{ width: '100%' }} /></div>
      <div><label htmlFor="pw">Password {mode === 'register' && '(min 8 characters)'}</label><input id="pw" type="password" required minLength={8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} style={{ width: '100%' }} /></div>
      {err && <div className="error" role="alert">{err}</div>}
      <button className="btn primary" type="submit">{mode === 'register' ? 'Create account' : 'Log in'}</button>
      {status?.has_users && status.registration_open && (
        <button type="button" className="btn small" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'Need an account?' : 'Have an account?'}
        </button>
      )}
    </form>
  )
}
