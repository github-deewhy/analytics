CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE sites (
  id SERIAL PRIMARY KEY,
  domain TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  owner_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_token TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE api_keys (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- daily rotating salts for cookieless visitor hashing
CREATE TABLE salts (
  day DATE PRIMARY KEY,
  salt TEXT NOT NULL
);

CREATE TABLE events (
  id BIGSERIAL PRIMARY KEY,
  site_id INT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  ts TIMESTAMPTZ NOT NULL DEFAULT now(),
  name TEXT NOT NULL,
  hostname TEXT,
  pathname TEXT NOT NULL,
  referrer TEXT,
  referrer_source TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  browser TEXT,
  os TEXT,
  device TEXT,
  country TEXT,
  visitor_id TEXT NOT NULL,
  session_id BIGINT NOT NULL,
  props JSONB
);
CREATE INDEX events_site_ts ON events (site_id, ts);
CREATE INDEX events_site_name_ts ON events (site_id, name, ts);
CREATE INDEX events_session ON events (session_id, ts);

CREATE TABLE sessions (
  id BIGSERIAL PRIMARY KEY,
  site_id INT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  visitor_id TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  last_seen TIMESTAMPTZ NOT NULL,
  entry_page TEXT,
  exit_page TEXT,
  pageviews INT NOT NULL DEFAULT 0,
  events INT NOT NULL DEFAULT 0
);
CREATE INDEX sessions_lookup ON sessions (site_id, visitor_id, last_seen DESC);
CREATE INDEX sessions_site_start ON sessions (site_id, started_at);

CREATE TABLE goals (
  id SERIAL PRIMARY KEY,
  site_id INT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('event', 'page')),
  value TEXT NOT NULL,
  UNIQUE (site_id, type, value)
);

CREATE TABLE funnels (
  id SERIAL PRIMARY KEY,
  site_id INT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  steps JSONB NOT NULL
);
