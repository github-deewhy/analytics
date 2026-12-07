# Deployment

This guide covers a single-host Docker deployment.

## Requirements

- Docker with Compose v2
- A PostgreSQL server (developed and tested with PostgreSQL 17). The default setup expects an existing container named `postgres` that is attached to a Docker network the app can join
- For public access, a domain name with HTTPS (see [Public access](#public-access))

## Configuration

Settings are read from `.env` (copy `.env.example`; **never commit `.env`**) and passed to the container.

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | none (required) | `postgres://analytics:<password>@postgres:5432/analytics` |
| `DB_NETWORK` | `analytics_db` | Existing Docker network on which PostgreSQL is reachable |
| `APP_PORT` | `18741` | Host port, always bound to `127.0.0.1` |
| `ALLOW_REGISTRATION` | `false` | The first user can always register; further users only when `true` |
| `SECURE_COOKIES` | `true` | Set to `false` only for plain-HTTP local testing |
| `TRUST_PROXY` | `true` | Take the client IP from `X-Forwarded-For` |
| `TRACK_LOCALHOST` | `false` | Record events from localhost sites (testing) |
| `IGNORE_IPS` | _(empty)_ | Comma-separated IPs or CIDRs (IPv4/IPv6) whose events are never recorded |
| `KEY_ENCRYPTION_SECRET` | none (**required**, 16+ characters) | Encrypts API keys at rest; see [API key encryption](#api-key-encryption). The app does not start without it |
| `GEOIP_DB_PATH` | `/data/GeoLite2-Country.mmdb` | GeoIP country database (the `./data` folder is mounted at `/data`) |
| `GEOIP_CITY_DB_PATH` | `/data/GeoLite2-City.mmdb` | Optional city database: enables the region and city reports. Falls back to the country database when absent |
| `LOG_LEVEL` | `info` | `error`, `warn`, `info` or `debug`. At `info` only start-up messages, warnings and failures are logged; `debug` adds one line per request (shared-link tokens are masked) |

## Database and first start

The app reaches PostgreSQL as `postgres:5432` over an external Docker network, `analytics_db` by default. Create it once and attach your PostgreSQL container:

```bash
docker network create analytics_db
docker network connect analytics_db postgres
```

If that container is already on a network you want to use, set `DB_NETWORK=<name>` in `.env` instead.

Create the dedicated role and database, then start:

```bash
./scripts/provision-db.sh      # refuses to overwrite an existing .env
docker compose up -d --build
docker compose ps              # STATUS should become "healthy"
```

`provision-db.sh` creates the role `analytics` with a random password and the database `analytics` owned by it (idempotent for the role and database), and writes `.env` with mode `600`. It uses the superuser configured in the `postgres` container. To use a different PostgreSQL server, create the role and database yourself and set `DATABASE_URL`.

Migrations are applied automatically at start-up. Then open the dashboard and **register the admin account immediately**: until a first user exists, anyone who can reach the site can create it.

## Public access

The app listens on `127.0.0.1` only. To reach it from outside, serve it over HTTPS through a reverse proxy that:

- **overwrites** (never appends to) `X-Forwarded-For` with the client address, which the app trusts;
- rate limits `POST /api/auth/login` and `POST /api/auth/register`. The app does not limit these itself.

## API key encryption

API keys are stored twice: as a SHA-256 hash (used to authenticate requests) and AES-256-GCM encrypted with `KEY_ENCRYPTION_SECRET` (so the owner can show and copy a key again from *Settings → API keys*). Only the logged-in browser session can reveal a key; an API key can never read keys.

```bash
echo "KEY_ENCRYPTION_SECRET=$(openssl rand -base64 32)" >> .env
```

- Keep the secret with your backups. A database dump alone does not expose keys; the dump plus the secret does.
- Changing or losing the secret does not break authentication, but existing keys can no longer be revealed. Revoke and recreate them.
- Keys created before 2.0.0 have no encrypted copy and cannot be revealed; recreate them if you need to copy them.

## GeoIP country detection

Country detection is optional and needs a country database in MMDB format with the standard `country.iso_code` field. The app looks for it at `GEOIP_DB_PATH` and starts without it (countries stay empty).

A keyless option is **DB-IP Lite** (free, CC BY 4.0, attribution required). Replace `YYYY-MM` with the current month:

```bash
mkdir -p data
curl -fsSL "https://download.db-ip.com/free/dbip-country-lite-YYYY-MM.mmdb.gz" | gunzip > data/GeoLite2-Country.mmdb
docker compose restart app
```

The file name is kept as `GeoLite2-Country.mmdb` so the default path works. MaxMind GeoLite2 files also work but require a free MaxMind account and licence key. Only visits recorded after installation get a country. Refresh the file monthly. If Docker created `./data` as root, `sudo chown $USER data` first.

For the **region and city** reports also install a city database in MMDB format with the standard `subdivisions` and `city` fields (MaxMind GeoLite2-City or DB-IP City Lite) at `GEOIP_CITY_DB_PATH`. When present it is used for country as well.

## Backup and restore

Back up the database (the app is stateless):

```bash
docker exec postgres pg_dump -U analytics analytics | gzip > analytics-$(date +%F).sql.gz
```

Restore into an empty `analytics` database:

```bash
gunzip -c analytics-YYYY-MM-DD.sql.gz | docker exec -i postgres psql -U analytics analytics
```

Also keep a copy of `.env`. Store backups off the host; they contain account data and hashed credentials.

## Upgrading

1. Read [CHANGELOG.md](../CHANGELOG.md), especially **Breaking Changes**, before moving to a new major version.
2. Back up the database.
3. Update the source, then rebuild and restart:

   ```bash
   docker compose up -d --build
   ```

   Pending migrations run automatically at start-up.
4. **Upgrading to 2.0.0:** add `KEY_ENCRYPTION_SECRET` to `.env` first (see [API key encryption](#api-key-encryption)); the container exits at start-up without it. Re-embed nothing: the snippet on your sites is unchanged and they load the new `script.js` from your server by themselves within an hour (its cache lifetime). Only visits recorded after that carry time on page, scroll depth, outbound-link and download events; earlier visits show no values for them.

## Operations

| Task | Command |
|---|---|
| Status / health | `docker compose ps` |
| Logs | `docker logs -f analytics` (JSON; level set by `LOG_LEVEL`, request headers are never logged) |
| Restart | `docker compose restart app` |
| Stop | `docker compose down` (data stays in PostgreSQL) |
| Run tests | `docker compose --profile test run --rm --build test && docker compose --profile test rm -sfv test test-db` |

The tests drop the `public` schema, so they refuse to run unless `ALLOW_DESTRUCTIVE_TESTS=true`, which only the throwaway test database in the `test` profile sets. Never set it against a real database.

## Content Security Policy on tracked sites

Sites that send a CSP header must allow the analytics host in `script-src` and `connect-src`; see [Integration](INTEGRATION.md#6-content-security-policy).
