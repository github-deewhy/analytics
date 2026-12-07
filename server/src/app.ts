import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import fastifyStatic from '@fastify/static'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { config } from './config.js'
import { pool } from './db.js'
import { loggingOptions, registerRequestLog } from './services/logging.js'
import { eventRoutes } from './routes/event.js'
import { manageRoutes } from './routes/manage.js'
import { statsRoutes } from './routes/stats.js'
import { features, featuresForOwner, frameRelaxers, loadExtensions } from './services/extensions.js'
import { currentUser, siteForRead } from './services/auth.js'

export async function buildApp() {
  const app = Fastify({ ...loggingOptions(), trustProxy: config.trustProxy, bodyLimit: 64 * 1024 })
  await app.register(cookie)
  registerRequestLog(app)

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'strict-origin-when-cross-origin')
    // HTML pages cannot be framed by other sites unless a registered relaxer allows this request.
    if (String(reply.getHeader('content-type') ?? '').startsWith('text/html')) {
      let ancestors: string | null = null
      for (const relax of frameRelaxers) if ((ancestors = await relax(req))) break
      reply.header('content-security-policy', `frame-ancestors ${ancestors ?? "'self'"}`)
      if (!ancestors) reply.header('x-frame-options', 'SAMEORIGIN')
    }
  })

  app.get('/api/health', async () => {
    await pool.query('SELECT 1')
    return { ok: true }
  })

  // The tracker script is served cross-origin and cached briefly.
  const trackerPath = path.resolve(config.trackerFile)
  app.get('/js/script.js', async (_req, reply) => {
    reply
      .header('content-type', 'application/javascript; charset=utf-8')
      .header('cache-control', 'public, max-age=3600')
      .header('access-control-allow-origin', '*')
      .send(readFileSync(trackerPath))
  })

  await app.register(eventRoutes)
  await app.register(manageRoutes)
  await app.register(statsRoutes)
  await loadExtensions(app)
  // Features available to the caller: for a site (?domain=, plus ?token= on shared links) the site owner's settings;
  // otherwise the signed-in user's settings; otherwise everything in the build.
  app.get('/api/features', async (req) => {
    const q = req.query as { domain?: string }
    let owner: number | null = null
    if (q.domain) owner = (await siteForRead(req, q.domain))?.owner_id ?? null
    else owner = (await currentUser(req))?.id ?? null
    const feats = owner === null ? features : await featuresForOwner(owner)
    return { features: [...feats] }
  })

  const dir = path.resolve(config.dashboardDir)
  if (existsSync(dir)) {
    await app.register(fastifyStatic, { root: dir, wildcard: false })
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' })
      return reply.sendFile('index.html')
    })
  }
  return app
}
