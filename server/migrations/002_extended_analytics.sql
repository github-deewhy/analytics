-- API keys: recoverable (encrypted) copy next to the hash used for lookup, plus display metadata
ALTER TABLE api_keys
  ADD COLUMN key_enc TEXT,
  ADD COLUMN key_prefix TEXT,
  ADD COLUMN last_used_at TIMESTAMPTZ;

-- per-site timezone for day/hour bucketing and date ranges
ALTER TABLE sites ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';

-- richer event data
ALTER TABLE events
  ADD COLUMN utm_term TEXT,
  ADD COLUMN utm_content TEXT,
  ADD COLUMN channel TEXT,
  ADD COLUMN screen_size TEXT,
  ADD COLUMN region TEXT,
  ADD COLUMN city TEXT,
  ADD COLUMN browser_version TEXT,
  ADD COLUMN os_version TEXT,
  ADD COLUMN revenue NUMERIC(14,2),
  ADD COLUMN currency TEXT,
  ADD COLUMN engagement_ms INT,
  ADD COLUMN scroll_depth SMALLINT;
CREATE INDEX events_site_session ON events (site_id, session_id);

-- goals may additionally require custom properties
ALTER TABLE goals ADD COLUMN props JSONB;
ALTER TABLE goals DROP CONSTRAINT goals_site_id_type_value_key;
CREATE UNIQUE INDEX goals_unique ON goals (site_id, type, value, (coalesce(props::text, '')));
