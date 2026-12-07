/**
 * Server logging, set by LOG_LEVEL (fatal, error, warn, info, debug, trace, silent; default info).
 * At info only start-up messages, warnings and failures are written. Every request is one line at debug.
 */
import { LogController, type FastifyInstance, type FastifyServerOptions } from 'fastify'

const LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']

export function logLevel(value = process.env.LOG_LEVEL): string {
  const level = (value ?? '').trim().toLowerCase()
  return LEVELS.includes(level) ? level : 'info'
}

/** Shared-link tokens and sign-in codes travel in the query string; they never belong in a log. */
export const safeUrl = (url: string) => url.replace(/([?&](?:token|code)=)[^&]*/g, '$1***')

export const loggingOptions = (): FastifyServerOptions => ({
  logger: { level: logLevel(), base: undefined, timestamp: () => `,"time":"${new Date().toISOString()}"` },
  logController: new LogController({ disableRequestLogging: true }),
})

export function registerRequestLog(app: FastifyInstance): void {
  app.addHook('onError', async (req, _reply, error) => {
    if ((error.statusCode ?? 500) >= 500) req.log.error({ err: error }, 'request error')
  })
  app.addHook('onResponse', async (req, reply) => {
    const status = reply.statusCode
    if (status < 500 && req.url === '/api/health') return // the container's own health check, every 30 seconds
    req.log[status >= 500 ? 'error' : 'debug']({ method: req.method, url: safeUrl(req.url), status, ms: Math.round(reply.elapsedTime) }, 'request')
  })
}
