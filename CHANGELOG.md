# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.4.0] - 2026-12-07

### Added
- **Excluded IP addresses per site**: add IPs or ranges under Settings, with "Add my current IP". Visits from them are not recorded. Migration `009_site_ignore_ips.sql`. `IGNORE_IPS` still works server-wide.
- **Live tab**: visitors per minute for the last 30 minutes, active pages, sources, countries, devices and a feed of recent activity, refreshed every 5 seconds. The "online now" label opens it.
- **WordPress plugin** (`/api/integrations/wordpress.zip`, server address pre-filled; admins not tracked by default) and install guides for Shopify, Wix, Squarespace, Webflow, Ghost, Joomla, Drupal and Google Tag Manager, in the dashboard and docs.

## [3.3.2] - 2026-12-07

### Changed
- The database network is now `analytics_db`, or the name in `DB_NETWORK`. **When upgrading, set `DB_NETWORK` in `.env` to the network your PostgreSQL container is already on**.

## [3.3.1] - 2026-12-06

### Fixed
- Visitor IP addresses are no longer written to the application log, at any log level.

## [3.3.0] - 2026-12-06

### Changed
- **Quieter logs.** At the default level only start-up messages, warnings and failures are written; requests and health checks are no longer logged. Set `LOG_LEVEL=debug` in `.env` to see one line per request.
- Shared-link tokens are masked in logged addresses.

## [3.2.0] - 2026-12-06

### Changed
- **New dashboard design.** A sidebar lists your sites (with visitors in the last 24 hours), links to the documentation and an account menu; on phones it folds into a menu button.
- **New sites page**: a card per site with a 14-day visitors chart and a live badge.
- **Guided setup** when you add a site: enter the domain, copy the tracking script, open the dashboard.
- Links to other websites and email addresses open in a new tab.

## [3.1.0] - 2026-12-06

### Added
- **Saved segments**: save the current filter set under a name and reopen it from the dashboard toolbar (`/api/sites/{id}/segments`).
- **Annotations**: notes pinned to a date on the visitors chart, also shown on shared dashboards (`/api/sites/{id}/annotations`).
- **World map** on the Locations panel: countries shaded by visitors, click to filter.
- Every HTML page now sends `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`.

### Changed
- Cleaner navigation: sticky header, segmented tab bar and a single toolbar card.
- The dashboard page no longer contains a hardcoded tracking snippet, so a self-hosted dashboard never sends visits to another server.

## [3.0.0] - 2026-12-06

### Added
- Extension registries so optional modules can add reports, filters and fields.
- Load-test harness results and licence files (AGPL-3.0, MIT tracker, trademark policy, CLA).

For earlier releases (1.x and 2.x: tracker, Stats API, API keys with encrypted storage, CSV export, goals, shared links, multi-site) see the repository history.
