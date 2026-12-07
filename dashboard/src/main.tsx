import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

// Links that leave the app (other sites, email) open in a new tab, wherever they come from (pages, docs, chat).
const external = (a: HTMLAnchorElement) => a.protocol === 'mailto:' || ((a.protocol === 'http:' || a.protocol === 'https:') && a.host !== location.host)
const mark = (root: ParentNode) => root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
  if (!a.hasAttribute('download') && external(a)) { a.target = '_blank'; a.rel = 'noopener noreferrer' }
})
new MutationObserver(() => mark(document)).observe(document.body, { childList: true, subtree: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
