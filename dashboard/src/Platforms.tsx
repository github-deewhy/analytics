import { useState } from 'react'

interface Platform { id: string; name: string; steps: string[]; note?: string; plugin?: boolean; gtm?: boolean }

/** Install steps for the common platforms. They stay generic on purpose: menu names change, the snippet does not. */
const PLATFORMS: Platform[] = [
  { id: 'wordpress', name: 'WordPress', plugin: true, steps: [
    'Download the plugin below.',
    'In WordPress open Plugins → Add New → Upload Plugin, choose the zip and activate it.',
    'Open Settings → Cookieless Analytics. The server address is filled in; check the domain matches your site here.',
  ], note: 'Prefer not to install a plugin? Paste the script into your theme\'s header, or use a "header and footer scripts" plugin. Logged-in administrators are not counted by default.' },
  { id: 'shopify', name: 'Shopify', steps: [
    'Online Store → Themes → ⋯ → Edit code.',
    'Open layout/theme.liquid and paste the script just before </head>. Save.',
  ], note: 'A theme script covers your storefront pages. Checkout pages are controlled by Shopify and are not included.' },
  { id: 'wix', name: 'Wix', steps: [
    'Settings → Custom code (under Advanced) → Add custom code.',
    'Paste the script, apply it to All pages and place it in Head.',
  ], note: 'Wix may require a Premium plan with a connected domain for custom code.' },
  { id: 'squarespace', name: 'Squarespace', steps: [
    'Settings → Advanced → Code injection.',
    'Paste the script into the Header box and save.',
  ], note: 'Code injection is only available on some Squarespace plans.' },
  { id: 'webflow', name: 'Webflow', steps: [
    'Site settings → Custom code → Head code.',
    'Paste the script, save, then publish the site.',
  ], note: 'Custom code needs a paid Webflow site plan.' },
  { id: 'ghost', name: 'Ghost', steps: [
    'Settings → Advanced → Code injection.',
    'Paste the script into Site header and save.',
  ] },
  { id: 'joomla', name: 'Joomla', steps: [
    'System → Site Templates → your template → index.php (or use an extension that adds code to the head).',
    'Paste the script before </head> and save.',
  ] },
  { id: 'drupal', name: 'Drupal', steps: [
    'Add the script to the <head> of your theme\'s html.html.twig, or use a module such as Asset Injector.',
    'Clear the cache.',
  ] },
  { id: 'gtm', name: 'Google Tag Manager', gtm: true, steps: [
    'Tags → New → Custom HTML, paste the loader below.',
    'Trigger: All Pages (page view). Save and publish the container.',
  ], note: 'Use the loader below, not the plain script tag: Tag Manager can drop attributes such as data-domain from pasted script tags. Your cookie banner decides whether this tag may fire.' },
]

/** Pick a platform and see how to install the snippet there. */
export default function Platforms({ domain, className }: { domain: string; className?: string }) {
  const [id, setId] = useState('wordpress')
  const p = PLATFORMS.find((x) => x.id === id)!
  const src = `${location.origin}/js/script.js`
  const loader = `<script>\n(function () {\n  var s = document.createElement('script');\n  s.defer = true;\n  s.src = '${src}';\n  s.setAttribute('data-domain', '${domain}');\n  document.head.appendChild(s);\n})();\n</script>`
  return (
    <div className={className}>
      <label>
        Installing on{' '}
        <select value={id} onChange={(e) => setId(e.target.value)} aria-label="Platform">
          {PLATFORMS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      <ol style={{ margin: '8px 0', paddingLeft: 20 }}>{p.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      {p.plugin && <p><a className="btn small" href="/api/integrations/wordpress.zip" download>Download the WordPress plugin</a></p>}
      {p.gtm && <pre className="code">{loader}</pre>}
      {p.note && <p className="muted" style={{ margin: 0 }}>{p.note}</p>}
    </div>
  )
}
