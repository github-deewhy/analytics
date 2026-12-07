#!/usr/bin/env bash
# One-time setup: creates a dedicated `analytics` role + database in the existing `postgres`
# container and writes ./.env. Safe to re-run: it refuses to overwrite an existing .env.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -e .env ] && { echo ".env already exists; remove it first if you really want to re-provision." >&2; exit 1; }
docker inspect postgres >/dev/null 2>&1 || { echo "container 'postgres' not found" >&2; exit 1; }

PASS=$(openssl rand -hex 24)
SU=$(docker exec postgres printenv POSTGRES_USER)

# the password is passed via a psql variable, never interpolated into a shell string
docker exec -i postgres psql -v ON_ERROR_STOP=1 -U "$SU" -d postgres -v pw="$PASS" <<'SQL'
SELECT format('CREATE ROLE analytics LOGIN PASSWORD %L', :'pw') WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'analytics') \gexec
SELECT 'CREATE DATABASE analytics OWNER analytics' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'analytics') \gexec
SQL

umask 077
sed "s#^DATABASE_URL=.*#DATABASE_URL=postgres://analytics:${PASS}@postgres:5432/analytics#" .env.example > .env
echo "Created role/database 'analytics' and wrote .env (mode 600)."
