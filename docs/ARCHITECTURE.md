# Architecture

## Overview

```
 browser ──► tracker (script.js) ──POST /api/event──► Fastify API ──► PostgreSQL
                                                         ▲   ▲
 dashboard (React SPA) ──── /api/* (cookie) ─────────────┘   └── Stats API (API key / shared link)
```

A single Node.js process serves the API, the tracker script and the compiled dashboard. PostgreSQL stores everything. HTTPS is terminated in front of the app.

| Component | Location | Notes |
|---|---|---|
| API and static serving | `server/src` | Fastify 5, `pg`, `zod` validation |
| Migrations | `server/migrations/*.sql` | Applied automatically at start, in filename order, under a PostgreSQL advisory lock; applied names are recorded in `schema_migrations` |
| Tracker | `tracker/script.js` | Served at `/js/script.js`, cached for one hour |
| Dashboard | `dashboard/src` | Vite + React + Recharts, built into `public/` in the image |

## Privacy model

- **No cookies and no local identifiers** are set by the tracker.
- A visitor is identified by `sha256(daily_salt | domain | ip | user_agent)` (first 32 hex characters). The raw IP address is used only in memory to compute this hash and (optionally) to look up a country; it is never written to the database or the application log.
- The salt is random, stored per UTC day in the `salts` table, and older salts are deleted when a new day's salt is created, so past visitors cannot be re-identified afterwards.
- Because the salt changes daily, **the same person returning on another day is counted as a new visitor**. This is a deliberate trade-off of the cookieless design.
- Different people sharing the same IP address and user agent on the same day are counted as one visitor.
- The tracker sends the page URL (including query string, from which UTM parameters are read) and the referrer. Do not put personal data in URLs.
- A proxy in front of the app may log client IP addresses, outside the application. Apply your own log retention policy.

## Ingest pipeline

1. Validate the payload; drop bots (user agent heuristics), events from IPs listed in `IGNORE_IPS` or in the site's excluded addresses (IPs or CIDR ranges, the latter stored with the site), local hosts (unless `TRACK_LOCALHOST=true`) and unknown sites. All of these still return `202`.
2. Compute the visitor hash for the event's UTC day.
3. Parse user agent (browser and OS with major versions, device class), viewport width (screen size class), referrer (self-referrals are discarded; common hosts are normalised, for example `t.co` to Twitter), the traffic channel (Direct, Organic Search, Organic Social, Paid Search/Social/Other, Email, Referral), UTM parameters including term and content, and country, region and city (optional GeoIP databases).
4. Engagement events (time on page, scroll depth) only extend the end time of the visitor's open session. They never create a session, never count as a pageview or interaction, and are dropped if the visitor has no open session.
5. In one transaction, take an advisory lock for `(site, visitor)`, extend the visitor's open session (last activity within 30 minutes) or create a new one, and insert the event.

## Data model

| Table | Purpose |
|---|---|
| `users`, `auth_sessions` | Accounts and login sessions (stored as SHA-256 of the cookie token) |
| `sites` | Registered domains; `public_token` enables the shared link; `timezone` (IANA name) for ranges and buckets |
| `api_keys` | SHA-256 hash for lookup, AES-256-GCM encrypted copy (`key_enc`) so the owner can reveal and copy the key, display prefix, last-used time |
| `events` | One row per pageview, custom event or engagement ping: path, referrer, channel, UTM (source, medium, campaign, term, content), browser/OS and versions, device, screen size, country, region, city, visitor hash, session id, JSON props, engagement time and scroll depth |
| `sessions` | One row per visit: start, last activity, entry/exit page, pageview and event counts |
| `salts` | Daily visitor-hash salts |
| `goals` | Per-site conversion definitions (a goal may require property values) |

Indexes on `events (site_id, ts)`, `(site_id, name, ts)` and `(session_id, ts)` serve the dashboard queries.

### Metric definitions

- **Visitors / pageviews**: distinct visitor hashes / rows among `pageview` events in the range.
- **Visits**: distinct sessions containing a pageview in the range. **Views per visit** = pageviews / visits.
- **Bounce rate**: share of those sessions with exactly one event. Engagement pings are not events in this sense; custom, outbound-link and download events are, so interacting with the page prevents a bounce.
- **Visit duration**: mean of `last_activity - started_at` over those sessions. Engagement pings extend `last_activity`, so single-page visits have a real duration when the tracker reports engagement.
- **Time on page**: total foreground seconds reported by engagement events divided by pageviews. **Scroll depth**: mean of the maximum scroll percentage reported.
- **Conversion rate** (goals, events): unique converting visitors divided by unique visitors in the range.
- **Time zone**: each site has a timezone (default UTC). Date ranges (`from`/`to`), day and hour buckets and "today" follow it. Bucket labels are local times without an offset.
- **Percentage column** in breakdowns: the row's visitors divided by total visitors in the range.
- **Visitors over several days**: the daily-rotating hash means one person on two days counts twice. This is the deliberate cookieless trade-off, so unique-visitor totals over long ranges are an upper bound.

## Security design

- Passwords are hashed with scrypt (random 16-byte salt) and compared in constant time.
- Login sessions last 30 days; the cookie holds a random token whose hash is stored server-side.
- Cookie-authenticated mutating requests must be same-origin (CSRF defence).
- Stats filters and breakdown properties are checked against a whitelist of column expressions (custom property names must match `[\w .:-]{1,100}`); all values are bound parameters.
- API keys are encrypted with AES-256-GCM (`KEY_ENCRYPTION_SECRET`); reveal is limited to the owner's browser session and responses are `no-store`. CSV exports neutralise spreadsheet formulas (`=`, `+`, `-`, `@`).
- `X-Forwarded-For` is trusted for the client IP (`TRUST_PROXY=true`), so the reverse proxy **must overwrite it** rather than append to it.
- The app does not rate limit login or registration; do that in front of it (see [Deployment](DEPLOYMENT.md#public-access)).
- The container runs as a non-root user and listens only on `127.0.0.1` on the host.

## Known limitations (2.0.0)

- No teams or roles: a site belongs to one user, and an API key grants access to all of its owner's sites.
- No password reset, e-mail, or two-factor authentication. No scheduled e-mail reports and no importers from other analytics tools.
- `events` is a single un-partitioned table and dashboard queries run on demand (no pre-aggregated rollups). This suits small and medium traffic; at high volume consider monthly partitioning, rollup tables or ClickHouse.
- Region and city need a separately installed city database; country needs a country database. Neither is bundled.
- API keys created before 2.0.0 cannot be revealed.
