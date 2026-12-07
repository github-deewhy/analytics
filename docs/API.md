# API reference

All endpoints are served by the app under `/api`. Responses are JSON unless noted.

## Quick start: using an API key

1. **Create a key**: dashboard → *Settings → API keys* → enter a name → *Create*. The key (prefix `ak_`) appears in the list masked: click the **eye** to show it and **Copy** to copy it, at any time. Or via the API (needs a logged-in session or an existing key):
   ```bash
   curl -X POST -H "Authorization: Bearer $KEY" -H "content-type: application/json" \
     -d '{"name":"my-script"}' https://analytics.example.com/api/keys
   ```
2. **Store it safely**: keep it in an environment variable, not in code, git or chat.
   ```bash
   export KEY=ak_xxxxxxxx
   export BASE=https://analytics.example.com
   ```
3. **Send it** on every request as `Authorization: Bearer $KEY`.

A key acts as its owner: it can read **all** your sites and also call the management endpoints (including deleting sites). Revoke a key with `DELETE /api/keys/{id}` or *Revoke* in Settings.

### Command cheat sheet

Replace `example.com` with a site domain; dates are `YYYY-MM-DD` in the site's timezone (UTC by default).

```bash
H="Authorization: Bearer $KEY"

# Sites
curl -s -H "$H" $BASE/api/sites                                   # list sites
curl -s -H "$H" -H "content-type: application/json" -d '{"domain":"example.com"}' $BASE/api/sites   # add site

# Stats
curl -s -H "$H" "$BASE/api/stats/example.com/aggregate?from=2026-12-01&to=2026-12-07"
curl -s -H "$H" "$BASE/api/stats/example.com/timeseries?from=2026-12-01&to=2026-12-07&interval=day"
curl -s -H "$H" "$BASE/api/stats/example.com/breakdown?from=2026-12-01&to=2026-12-07&property=source"
curl -s -H "$H" "$BASE/api/stats/example.com/goals?from=2026-12-01&to=2026-12-07"
curl -s -H "$H" "$BASE/api/stats/example.com/realtime"
curl -s -H "$H" "$BASE/api/stats/example.com/meta"                 # timezone, today, first day with data
curl -s -H "$H" "$BASE/api/stats/example.com/breakdown?from=2026-12-01&to=2026-12-07&property=entry_page"

# CSV export: one report, or a ZIP of all of them
curl -s -H "$H" -o pages.csv "$BASE/api/stats/example.com/export?from=2026-12-01&to=2026-12-07&name=pages"
curl -s -H "$H" -o export.zip "$BASE/api/stats/example.com/export?from=2026-12-01&to=2026-12-07"

# Filtered (URL-encoded JSON): country=DE
curl -s -H "$H" -G "$BASE/api/stats/example.com/aggregate" \
  --data-urlencode "from=2026-12-01" --data-urlencode "to=2026-12-07" \
  --data-urlencode 'filters={"country":"DE"}'

# Operators, several values, goals: page contains "blog", not from Germany or France, converted on Signup
curl -s -H "$H" -G "$BASE/api/stats/example.com/aggregate" \
  --data-urlencode "from=2026-12-01" --data-urlencode "to=2026-12-07" \
  --data-urlencode 'filters={"page":{"op":"contains","values":["blog"]},"country":{"op":"is_not","values":["DE","FR"]},"goal":"event:Signup"}'

# Keys
curl -s -H "$H" $BASE/api/keys                                     # list (never shows key values)
curl -s -b cookies.txt $BASE/api/keys/<id>/reveal                  # show a key (browser session only, not with a key)
curl -s -X DELETE -H "$H" $BASE/api/keys/<id>                      # revoke
```

All sites at once:

```bash
for d in $(curl -s -H "$H" $BASE/api/sites | python3 -c 'import sys,json;print(*[s["domain"] for s in json.load(sys.stdin)])'); do
  echo "== $d"; curl -s -H "$H" "$BASE/api/stats/$d/aggregate?from=2026-12-01&to=2026-12-07"; echo
done
```

Full details of each endpoint follow.

## Authentication

| Method | Used for |
|---|---|
| Session cookie `sid` | Dashboard users (set by `login` / `register`; `HttpOnly`, `SameSite=Lax`, `Secure` unless `SECURE_COOKIES=false`) |
| `Authorization: Bearer <api key>` | Scripts and integrations; create keys under *Settings → API keys*. A key grants access to **all sites of its owner** |
| `?token=<shared link token>` | Read-only access to the Stats API of one site |

Requests with a non-`GET` method that are authenticated by cookie must be same-origin; a mismatching `Origin` header is rejected with `403`.

Errors use `{ "error": "message" }` with an appropriate status code (`400` invalid input, `401` unauthenticated, `403` forbidden, `404` not found or no access, `409` conflict, `429` rate limited).

## Event ingest

### `POST /api/event`

Public, cross-origin (`access-control-allow-origin: *`). Accepts `application/json` or `text/plain` (used by `sendBeacon`).

| Field | Type | Required | Description |
|---|---|---|---|
| `n` | string (1-120) | yes | Event name; `pageview` for pageviews |
| `u` | string | yes | Full page URL |
| `d` | string | yes | Registered site domain |
| `r` | string \| null | no | Referrer |
| `p` | object \| null | no | Custom properties (see [Integration](INTEGRATION.md#4-custom-events-and-goals)) |
| `w` | integer \| null | no | Viewport width in px; stored as a screen size class (Mobile < 576, Tablet < 992, Laptop < 1440, Desktop) |
| `v` | `{ amount, currency }` \| null | no | Revenue for the event; `amount` is a number or numeric string, `currency` a 3-letter code |
| `e`, `sd` | number | no | Only with `n = "engagement"` (reserved): foreground milliseconds and maximum scroll depth in percent for the page `u`. Dropped unless the visitor has an open session; never counts as a pageview or interaction |

Returns `202 ok` when accepted **and** when the event is intentionally dropped (bot, localhost, unknown site), so nothing about the configuration leaks. `400` is returned for a malformed payload or URL.

Body size limit: 64 KB.

## Stats API

### `GET /api/stats/{domain}/{report}`

Common query parameters:

| Parameter | Description |
|---|---|
| `from`, `to` | `YYYY-MM-DD`, inclusive, **in the site's timezone**. Required except for `realtime` and `meta`. `from` must be `<= to`; maximum range about 10 years |
| `filters` | Optional JSON object of filters, URL-encoded; see below |
| `token` | Shared-link token (alternative to cookie / API key) |

### Filters

`filters` is an object whose keys are dimensions. A value is either a string (`is`), an array of strings (`is` any of), or `{ "op": ..., "values": [...] }`.

| Operator | Meaning |
|---|---|
| `is` / `is_not` | equals any / equals none of the values. `(none)` matches missing values |
| `contains` / `not_contains` | case-insensitive substring of any value |
| `matches` / `not_matches` | case-insensitive pattern with `*` as wildcard, for example `/blog/*` |

Dimensions: `page`, `entry_page`, `exit_page`, `hostname`, `source`, `referrer`, `channel`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`, `country`, `region`, `city`, `browser`, `browser_version`, `os`, `os_version`, `device`, `screen`, plus:

- `goal`: visitors who completed a goal in the range. Value `event:<name>` or `page:<path>` (`*` suffix allowed); operators `is` / `is_not` only.

Unknown dimensions or operators, and malformed values, return `400`. At most 20 filters and 20 values per filter.

Example:

```bash
curl -H "Authorization: Bearer $KEY" \
  "https://analytics.example.com/api/stats/example.com/aggregate?from=2026-12-01&to=2026-12-07"
```

### Reports

| `report` | Extra parameters | Response |
|---|---|---|
| `aggregate` | | `{ "current": M, "previous": M }` where `M = { visitors, pageviews, visits, views_per_visit, bounce_rate, visit_duration, time_on_page, scroll_depth }`. `previous` covers the immediately preceding period of equal length. `bounce_rate` and `scroll_depth` are percentages; `visit_duration` and `time_on_page` are seconds |
| `timeseries` | `interval=hour\|day\|month` (default `hour` for ranges of 2 days or less, `day` up to 180 days, else `month`; `hour` is limited to 31 days) | Zero-filled array of `{ date, visitors, visits, pageviews, views_per_visit, bounce_rate, visit_duration }`. `date` is a local time in the site timezone (`2026-12-01T13:00:00` for hours, `2026-12-01` for days, `2026-12-01` = first of month for months) |
| `breakdown` | `property=` any dimension above except `goal`, or `event`. Optional `limit` (max 500, default 100) | Dimensions: `{ value, visitors, pageviews, visits, bounce_rate, visit_duration, percentage }`, plus `time_on_page` and `scroll_depth` for `page`. `entry_page` / `exit_page`: the same fields, grouped per visit. `event` and `prop:<key>`: `{ value, visitors, events, conversion_rate, revenue, currency }`. Missing values appear as `(none)`; for `source` as `Direct / None` |
| `goals` | | `[{ id, type, value, props, visitors, events, conversion_rate }]` |
| `realtime` | | `{ "visitors": n }`, unique visitors in the last 5 minutes. No date parameters |
| `live` | | Last 30 minutes: `visitors` (last 5 minutes), `minutes[]`, `pages`, `sources`, `countries`, `devices` (last 5 minutes) and `recent[]` events. No date parameters |
| `meta` | | `{ timezone, today, first_date }`: the site timezone, today's date in it, and the day of the first event. Use `first_date` to `today` for "all time". No date parameters |
| `export` | optional `name=` | CSV export; see below |

### CSV export

`GET /api/stats/{domain}/export?from=&to=&filters=` returns a ZIP (`application/zip`) with one CSV per report: `summary`, `visitors` (a day series; add `interval=hour` for a range of up to 31 days or `interval=month`), `pages`, `entry_pages`, `exit_pages`, `hostnames`, `sources`, `channels`, `referrers`, `utm_*`, `countries`, `regions`, `cities`, `browsers`, `browser_versions`, `operating_systems`, `os_versions`, `devices`, `screen_sizes`, `custom_events` and `goals`. With `name=<report>` it returns just that CSV (`text/csv`); an unknown name returns `400`. The active filters apply. Text cells that start with `=`, `+`, `-` or `@` are prefixed with `'` so spreadsheets do not run them as formulas. Reports use at most 500 rows.

Definitions: *visitors* and *pageviews* count `pageview` events only; *visits* are sessions containing a pageview; a *bounce* is a visit with exactly one event (engagement pings do not count as events; custom, outbound-link and download events do).

## Management API

Cookie or API key authentication; all resources are scoped to the authenticated user.

### Authentication

| Endpoint | Body | Notes |
|---|---|---|
| `GET /api/auth/status` | | Public. `{ has_users, registration_open }` |
| `POST /api/auth/register` | `{ email, password }` (password 8-200 chars) | The first user can always register; later users only if `ALLOW_REGISTRATION=true`, otherwise `403` |
| `POST /api/auth/login` | `{ email, password }` | `401` on failure |
| `POST /api/auth/logout` | | Invalidates the session |
| `GET /api/auth/me` | | Current user |

Rate limit `login` and `register` in front of the app; see [Deployment](DEPLOYMENT.md#public-access).

### Sites

| Endpoint | Body | Notes |
|---|---|---|
| `GET /api/sites` | | `[{ id, domain, name, timezone, shared, created_at, visitors_24h }]` |
| `POST /api/sites` | `{ domain, name? }` | `409` if the domain exists |
| `PUT /api/sites/{id}` | `{ timezone }` | IANA name such as `Europe/Berlin`; `400` if unknown. Changes how ranges and buckets are computed, not stored data |
| `DELETE /api/sites/{id}` | | Deletes the site and **all its data** |
| `GET /api/sites/{id}/share` | | `{ token }` or `{ token: null }` |
| `POST /api/sites/{id}/share` | | Enables (or returns) the shared-link token |
| `DELETE /api/sites/{id}/share` | | Disables the shared link |

Shared dashboards are viewed at `/share/{domain}?token={token}`.

### Goals

| Endpoint | Body |
|---|---|
| `GET /api/sites/{id}/goals` | |
| `POST /api/sites/{id}/goals` | `{ type: "event" \| "page", value, props? }`; `props` is an object of up to 5 string properties the event must carry, for example `{ "plan": "pro" }` |
| `DELETE /api/sites/{id}/goals/{goalId}` | |

### Saved segments

A segment is a named filter set for one site. Session login only; the filters use the same format as the Stats API [filters](#filters) and are validated against the owner's plan.

| Endpoint | Body |
|---|---|
| `GET /api/sites/{id}/segments` | |
| `POST /api/sites/{id}/segments` | `{ name, filters }`; at least one filter; an existing name is replaced; at most 100 per site |
| `DELETE /api/sites/{id}/segments/{segmentId}` | |

### Annotations

Short notes pinned to a date on the visitors chart. Writes need a session login. Reading goes through the Stats API, so API keys and shared links see them too: `GET /api/stats/{domain}/annotations?from=&to=` returns `[{ id, date, text }]`.

| Endpoint | Body |
|---|---|
| `GET /api/sites/{id}/annotations` | |
| `POST /api/sites/{id}/annotations` | `{ date: "YYYY-MM-DD", text }`; text up to 200 characters; at most 500 per site |
| `DELETE /api/sites/{id}/annotations/{annotationId}` | |

### API keys

| Endpoint | Body | Notes |
|---|---|---|
| `GET /api/keys` | | Lists `{ id, name, created_at, key_prefix, last_used_at, revealable }` (never the key itself) |
| `POST /api/keys` | `{ name }` | Returns `{ id, name, key_prefix, key }`, the key prefixed `ak_`. It is stored as a hash plus an encrypted copy |
| `GET /api/keys/{id}/reveal` | | `{ key }`. **Browser session only**: calling it with an `Authorization` header returns `403`, so a leaked key cannot read other keys. `410` for keys created before 2.0.0; `no-store` |
| `DELETE /api/keys/{id}` | | Revokes |

### Health

`GET /api/health` returns `{ "ok": true }` when the database is reachable.
