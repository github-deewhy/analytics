# Integrating the tracker

## 1. Register the site

In the dashboard choose **Add site** and enter the site's real domain, for example `example.com` (a leading `https://`, `www.` or a path is stripped). The domain you register must equal the `data-domain` value in the snippet: events for unregistered domains are silently dropped (the endpoint still answers `202`).

## 2. Add the snippet

Open the site, then **Settings → Tracking snippet → Copy**. Paste it into the `<head>` of every page:

```html
<script defer data-domain="example.com" src="https://YOUR-ANALYTICS-HOST/js/script.js"></script>
```

## Platforms

The same one-line script works everywhere you can add code to the `<head>`. In the dashboard the site's **Settings → Tracking snippet** has a platform picker with these steps and the WordPress plugin download.

- **WordPress**: download the plugin from `/api/integrations/wordpress.zip` on your server (the server address is pre-filled), upload it under Plugins → Add New → Upload Plugin, activate it and check Settings → Cookieless Analytics. Logged-in administrators are not counted by default; optimisation plugins cannot delay or combine the script. Without the plugin, paste the snippet into the theme header.
- **Shopify**: Online Store → Themes → Edit code → `layout/theme.liquid`, paste before `</head>`. Checkout pages are controlled by Shopify and are not covered.
- **Wix**: Settings → Custom code → add the snippet to Head on all pages (may need a Premium plan with a domain).
- **Squarespace**: Settings → Advanced → Code injection → Header (only on plans that include it).
- **Webflow**: Site settings → Custom code → Head code, then publish (paid site plan).
- **Ghost**: Settings → Advanced → Code injection → Site header.
- **Joomla / Drupal**: add the snippet to the template's `<head>` (`index.php`, `html.html.twig`) or use a module/extension that injects head code.
- **Google Tag Manager**: a Custom HTML tag on All Pages with this loader (the plain tag can lose `data-domain`):

```html
<script>
(function () {
  var s = document.createElement('script');
  s.defer = true;
  s.src = 'https://YOUR-ANALYTICS-HOST/js/script.js';
  s.setAttribute('data-domain', 'example.com');
  document.head.appendChild(s);
})();
</script>
```

### Already have the snippet on a site?

Keep it as it is. The snippet did not change in 2.0: same line, same URL, same attributes. The tracker is served by your analytics server, so every site picks up the new version by itself once its cached copy of `script.js` expires (at most one hour). Nothing needs to be re-embedded.

Time on page, scroll depth, outbound-link and download tracking only appear for visits recorded after a site has loaded the new tracker; earlier visits show no values for them. Add `data-no-engagement`, `data-no-outbound` or `data-no-downloads` to turn a feature off.

A pageview is recorded on load. No cookies are set and no consent banner is needed for the analytics itself (you remain responsible for your own legal assessment).

### Script attributes

| Attribute | Effect |
|---|---|
| `data-domain` (required) | The registered site domain |
| `data-local` | Also record when the page is served from `localhost`, `127.x`, `0.0.0.0` or `[::1]` (off by default; useful for testing) |
| `data-no-hash` | Do not treat `hashchange` as a navigation |
| `data-api` | Send events to this URL instead of the script's own host, for example your own reverse-proxy path (helps with ad blockers) |
| `data-exclude` | Comma-separated path patterns that are never tracked, `*` is a wildcard: `data-exclude="/admin*,/preview/*"` |
| `data-include` | Track only paths matching these patterns |
| `data-404` | Send a `404` event (prop `path`) on pages whose title contains "404" or "not found" |
| `data-no-engagement` | Do not send time-on-page / scroll-depth |
| `data-no-outbound` | Do not track outbound link clicks |
| `data-no-downloads` | Do not track file downloads |

Note: the server also drops local hosts unless `TRACK_LOCALHOST=true`. For local testing set both.

### Automatic events

Besides pageviews the tracker records, unless switched off with the attributes above:

| Event | When | Props |
|---|---|---|
| `Outbound Link: Click` | a click on a link to another host | `url` |
| `File Download` | a click on a link to a `.pdf`, `.zip`, `.xlsx`, `.csv`, ... file | `url` |
| engagement (internal) | when the visitor leaves a page or hides the tab: foreground time and scroll depth | n/a |

The engagement event is internal (the name `engagement` is reserved). It feeds *time on page* and *scroll depth*, never counts as a visit interaction, and is hidden from the custom events list. Outbound and download events **are** interactions: a visit that contains one is not a bounce.

## 3. Single-page apps

`history.pushState`, `replaceState`, `popstate` and `hashchange` navigations are recorded automatically as pageviews; repeated visits to the same path and query are not double counted. Only the initial page load carries the external referrer.

## 4. Custom events and goals

```js
track('Signup')
track('Purchase', { plan: 'pro', seats: 3 })
```

- Event names are limited to 120 characters.
- Properties: up to 30 keys; string values are truncated to 300 characters; only strings, numbers and booleans are kept.
- Custom events appear under **Custom events** in the dashboard.

**Tagged events** need no JavaScript. Add classes to any element; `+` stands for a space:

```html
<a class="analytics-event-name=Signup analytics-event-plan=pro" href="/signup">Sign up</a>
<button class="analytics-event-name=Buy">Buy</button>
```

To measure conversions, open **Settings → Goals** and add either a *Custom event* (the event name) or a *Page visit* (a path such as `/thank-you`; a trailing `*` matches a prefix, for example `/blog/*`). A custom-event goal can also require a property value (for example `plan = pro`). Results show under the **Goals** tab with unique conversions, total conversions and conversion rate.

## 5. Content Security Policy

If your site sends a CSP header, allow the analytics host in both directives; the tracker sends events with `navigator.sendBeacon`, which is governed by `connect-src`:

```
script-src  ... https://YOUR-ANALYTICS-HOST;
connect-src ... https://YOUR-ANALYTICS-HOST;
```

## 6. Excluding yourself

In the browser console of the device you want to exclude:

```js
localStorage.setItem('analytics_ignore', 'true')
```

Remove the key to track that device again.

To exclude an IP address or range for every device on it (an office, your home or a VPN) for one site, add it in the dashboard under the site's **Settings → Excluded IP addresses**. "Add my current IP" fills in your own. It applies to new visits only, and has no effect if the site sends events through your own proxy (`data-api`). The listed addresses are stored in the database.

To exclude addresses for every site on the server, list them in `IGNORE_IPS` in the server's `.env`, comma-separated, and restart the app:

```
IGNORE_IPS=203.0.113.7,198.51.100.0/24,2001:db8::1
```

Events from those IPs are dropped before anything is stored and the tracker still gets a normal `202` response. This applies to every site on the server and only works if the proxy passes the real client IP (`X-Forwarded-For`; see `TRUST_PROXY`).

Headless and automated browsers (`navigator.webdriver`, PhantomJS and similar) and known bot user agents are ignored automatically.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| No data appears | Domain in the snippet differs from the registered site; page served from localhost; CSP blocks the script or `connect-src`; an ad blocker blocks the script |
| Visitors show but no countries | No GeoIP database installed; see [Deployment](DEPLOYMENT.md#geoip-country-detection). Only visits after installing it get a country |
| Visit counts look low | Bots, your own `analytics_ignore` devices and `IGNORE_IPS` addresses are excluded by design |
| Browser console shows a CSP violation | Add the analytics host to `script-src` and `connect-src` (section 6) |
