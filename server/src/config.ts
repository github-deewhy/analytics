export const config = {
  port: Number(process.env.PORT ?? 18741),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://analytics:analytics@postgres:5432/analytics',
  allowRegistration: process.env.ALLOW_REGISTRATION === 'true',
  geoipPath: process.env.GEOIP_DB_PATH ?? '/data/GeoLite2-Country.mmdb',
  // optional GeoLite2-City database: adds region and city (falls back to the country database)
  geoipCityPath: process.env.GEOIP_CITY_DB_PATH ?? '/data/GeoLite2-City.mmdb',
  // secret that encrypts API keys at rest so they can be shown and copied again (required)
  get keyEncryptionSecret() { return process.env.KEY_ENCRYPTION_SECRET ?? '' },
  secureCookies: process.env.SECURE_COOKIES !== 'false',
  trustProxy: process.env.TRUST_PROXY !== 'false',
  // record events from localhost / private hosts (useful when testing)
  trackLocalhost: process.env.TRACK_LOCALHOST === 'true',
  // comma-separated IPs or CIDRs whose events are never recorded (your own IPs)
  ignoreIps: (process.env.IGNORE_IPS ?? '').split(',').map((x) => x.trim()).filter(Boolean),
  dashboardDir: process.env.DASHBOARD_DIR ?? 'public',
  integrationsDir: process.env.INTEGRATIONS_DIR ?? 'integrations',
  trackerFile: process.env.TRACKER_FILE ?? 'tracker/script.js',
}
