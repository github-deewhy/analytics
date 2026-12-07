# Analytics

**Version:** 3.4.0

Self-hosted, privacy-first web analytics. Cookieless, stores no personal data, runs entirely in Docker on top of PostgreSQL.

Stack: Node.js 22 + TypeScript (Fastify), PostgreSQL 17, React + Vite dashboard, a cookieless tracker script (about 2.5 KB gzipped).

> This project follows [Semantic Versioning](https://semver.org/). Release history is in [CHANGELOG.md](CHANGELOG.md). Breaking changes only ship in major releases and are always listed under **Breaking Changes** in the changelog.

## Features

- **Privacy by design**: no cookies, no raw IP addresses stored, visitor identity is a daily-rotating salted hash. See [Architecture](docs/ARCHITECTURE.md#privacy-model).
- **Metrics**: unique visitors, visits, pageviews, views per visit, bounce rate, visit duration, time on page, scroll depth, each with comparison to the previous period; click a metric to chart it. Realtime visitor count and a **Live** tab with the last 30 minutes (visitors per minute, active pages, sources, countries, devices, recent activity).
- **Breakdowns** with visitors, %, views, bounce rate and duration per row: top / entry / exit pages, hostnames, channels, sources, referrer URLs, UTM source/medium/campaign/term/content, countries, regions and cities (optional city database), browsers and OS (with versions), devices, screen sizes, and custom events.
- **Filters** with *is / is not / contains / does not contain / matches*, multiple values and filtering by goal. Click any row to filter the whole dashboard.
- **Date ranges**: today, yesterday, 7/30 days, month to date, last month, 6/12 months, all time, custom range; hour/day/month intervals; auto-refresh; per-site **timezone**.
- **Goals** (custom events or page visits, `*` wildcards, optional property match).
- **Saved segments** (name a filter set and reopen it in one click), **annotations** (notes pinned to dates on the chart) and a **country map** on the Locations panel.
- **CSV export** of every report (one ZIP, or a single CSV) from the dashboard or the API.
- **Multi-site** with login, read-only **shared links**, and **API keys** for the Stats API. Keys can be shown with an eye icon and copied at any time (stored encrypted, see [Deployment](docs/DEPLOYMENT.md#api-key-encryption)).
- **Tracker extras**: outbound link, file download and 404 tracking, tagged events (CSS classes), engagement time and scroll depth, path include/exclude, proxy support.
- **WordPress plugin** and install guides for Shopify, Wix, Squarespace, Webflow, Ghost, Joomla, Drupal and Google Tag Manager; see [Integration](docs/INTEGRATION.md#platforms).
- **Exclude yourself** by IP or CIDR range (per site in the dashboard, or server-wide with `IGNORE_IPS`) or per device; see [Integration](docs/INTEGRATION.md#6-excluding-yourself).
- **Single-page-app support** in the tracker (`pushState`, `popstate`, `hashchange`) and custom events via `track()`.

## Quick start

Prerequisites: Docker with Compose v2, and a running PostgreSQL container named `postgres` (see [Deployment](docs/DEPLOYMENT.md) if yours is different).

```bash
docker network create analytics_db && docker network connect analytics_db postgres   # once
```

```bash
./scripts/provision-db.sh      # once: creates role + database "analytics", writes .env
# 2.0.0+: add a key-encryption secret to .env (the app refuses to start without it)
echo "KEY_ENCRYPTION_SECRET=$(openssl rand -base64 32)" >> .env
docker compose up -d --build   # app on http://127.0.0.1:18741, migrations run on start
```

Open the dashboard and create the admin account. **The first visitor to register becomes the admin**, so do this immediately after the first start. Then add a site and paste the snippet from *Settings → Tracking snippet* into your pages:

```html
<script defer data-domain="example.com" src="https://YOUR-ANALYTICS-HOST/js/script.js"></script>
```

For public access the app needs HTTPS in front of it. See [Deployment](docs/DEPLOYMENT.md#public-access).

## Documentation

| Document | Contents |
|---|---|
| [docs/INTEGRATION.md](docs/INTEGRATION.md) | Adding the tracker to a site, custom events, CSP, ad blockers |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Docker, configuration, public access, GeoIP, backups, upgrades |
| [docs/API.md](docs/API.md) | **API keys quick start and command cheat sheet**, event ingest API, Stats API, management API |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Privacy model, data model, sessions, security design, limitations |
| [CHANGELOG.md](CHANGELOG.md) | Release history |

## Repository layout

```
server/       Fastify API, SQL migrations, tests
dashboard/    Vite + React single-page dashboard
tracker/      script.js, the cookieless tracker
scripts/      provision-db.sh (one-time database setup)
docs/         Documentation
```

## Tests

Unit and end-to-end tests run in Docker against a throwaway PostgreSQL, never your real database:

```bash
docker compose --profile test run --rm test
docker compose --profile test rm -sfv test test-db
```

## Licensing notes

Country detection uses a GeoIP database that is **not** bundled. The default recommendation is [DB-IP Lite](https://db-ip.com/db/download/ip-to-country-lite), licensed CC BY 4.0, which requires attribution (for example a footer link reading "IP geolocation by DB-IP"). See [Deployment](docs/DEPLOYMENT.md#geoip-country-detection).
