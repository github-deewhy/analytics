/* Cookieless analytics tracker. MIT licensed (see tracker/LICENSE). Usage:
 *   <script defer data-domain="example.com" src="https://YOUR-HOST/js/script.js"></script>
 * Custom events:   window.track('Signup', { plan: 'pro' })
 * With revenue:    window.track('Purchase', { plan: 'pro' }, { revenue: { amount: 29.9, currency: 'EUR' } })
 * Tagged events:   <button class="analytics-event-name=Signup analytics-event-plan=pro">  (use + for spaces)
 * Attributes:      data-api="https://proxy/api/event"   send events through your own proxy
 *                  data-exclude="/admin*,/preview/*"    do not track matching paths (* = wildcard)
 *                  data-include="/blog/*"               track only matching paths
 *                  data-no-hash, data-local, data-404, data-no-engagement, data-no-outbound, data-no-downloads
 * Disable on a device: localStorage.setItem('analytics_ignore', 'true')
 */
;(function () {
  var s = document.currentScript
  var domain = s && s.getAttribute('data-domain')
  if (!domain) return
  var endpoint = s.getAttribute('data-api') || new URL(s.src).origin + '/api/event'
  var opt = function (n) { return s.hasAttribute('data-' + n) }
  var last, cur, first = true
  var engaged = 0, since = 0, maxScroll = 0

  function match(list) {
    return (list || '').split(',').some(function (p) {
      p = p.trim()
      if (!p) return false
      var re = new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$')
      return re.test(location.pathname)
    })
  }
  function blocked() {
    if (/^localhost$|^127\.|^0\.0\.0\.0$|^\[::1\]$/.test(location.hostname) && !opt('local')) return true
    if (window.phantom || window._phantom || window.callPhantom || window.__nightmare || navigator.webdriver) return true
    try { if (localStorage.getItem('analytics_ignore') === 'true') return true } catch (e) {}
    var inc = s.getAttribute('data-include'), exc = s.getAttribute('data-exclude')
    if (inc && !match(inc)) return true
    if (exc && match(exc)) return true
    return false
  }

  function send(name, props, extra) {
    if (blocked()) return
    extra = extra || {}
    var body = {
      n: name,
      u: extra.u || location.href,
      d: domain,
      r: first ? document.referrer || null : null,
      p: props || null,
      w: window.innerWidth || null,
    }
    if (extra.revenue) body.v = extra.revenue
    if (extra.e != null) { body.e = extra.e; body.sd = extra.sd }
    body = JSON.stringify(body)
    if (navigator.sendBeacon && navigator.sendBeacon(endpoint, new Blob([body], { type: 'text/plain' }))) return
    var x = new XMLHttpRequest()
    x.open('POST', endpoint, true)
    x.setRequestHeader('Content-Type', 'text/plain')
    x.send(body)
  }

  // ---- engagement: foreground time and max scroll depth of the page being left ----
  function scrolled() {
    var d = document.documentElement, h = Math.max(d.scrollHeight, document.body ? document.body.scrollHeight : 0)
    if (!h) return 0
    return Math.min(100, Math.round(((window.pageYOffset || d.scrollTop || 0) + window.innerHeight) / h * 100))
  }
  function tick() { if (since) { engaged += Date.now() - since; since = 0 } }
  function flush() {
    if (opt('no-engagement') || !cur) return
    tick()
    var ms = engaged
    if (ms >= 500) send('engagement', null, { u: cur, e: Math.round(ms), sd: Math.max(maxScroll, scrolled()) })
    engaged = 0
  }
  if (!opt('no-engagement')) {
    window.addEventListener('scroll', function () { var v = scrolled(); if (v > maxScroll) maxScroll = v }, { passive: true })
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flush()
      else if (cur) since = Date.now()
    })
    window.addEventListener('pagehide', flush)
  }

  function pageview() {
    var key = location.pathname + location.search
    if (last === key) return
    flush()
    last = key
    cur = location.href
    engaged = 0; maxScroll = 0; since = document.visibilityState === 'visible' ? Date.now() : 0
    send('pageview')
    first = false
    if (opt('404') && /(^|\W)404(\W|$)|not found/i.test(document.title)) send('404', { path: location.pathname })
  }

  // SPA support
  ;['pushState', 'replaceState'].forEach(function (m) {
    var orig = history[m]
    if (!orig) return
    history[m] = function () {
      var r = orig.apply(this, arguments)
      pageview()
      return r
    }
  })
  window.addEventListener('popstate', pageview)
  if (!opt('no-hash')) window.addEventListener('hashchange', pageview)

  // ---- outbound links and file downloads ----
  var FILE = /\.(pdf|xlsx?|docx?|pptx?|csv|txt|zip|rar|7z|gz|tgz|dmg|exe|msi|iso|apk|epub|mp3|mp4|mov|avi|wav)$/i
  function onLink(e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null
    if (!a || !/^https?:$/.test(a.protocol)) return
    if (e.type === 'auxclick' && e.button !== 1) return
    if (!opt('no-downloads') && FILE.test(a.pathname)) send('File Download', { url: a.href.split('#')[0] })
    else if (!opt('no-outbound') && a.host !== location.host) send('Outbound Link: Click', { url: a.href })
  }
  document.addEventListener('click', onLink)
  document.addEventListener('auxclick', onLink)

  // ---- tagged events: <el class="analytics-event-name=Signup analytics-event-plan=pro"> ----
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[class*="analytics-event-name="]') : null
    if (!el) return
    var name, props = {}, rev, cur2
    String(el.getAttribute('class')).split(/\s+/).forEach(function (c) {
      var m = c.match(/^analytics-event-([^=]+)=(.*)$/)
      if (!m) return
      var v = m[2].replace(/\+/g, ' ')
      if (m[1] === 'name') name = v
      else if (m[1] === 'revenue') rev = v
      else if (m[1] === 'currency') cur2 = v
      else props[m[1]] = v
    })
    if (name) send(name, props, rev ? { revenue: { amount: rev, currency: cur2 || null } } : null)
  })

  window.track = function (name, props, extra) {
    name = String(name)
    if (name === 'engagement') return
    send(name, props, extra && extra.revenue ? { revenue: extra.revenue } : null)
  }

  if (document.visibilityState === 'prerender') {
    document.addEventListener('visibilitychange', function () { if (!last && document.visibilityState === 'visible') pageview() })
  } else pageview()
})()
