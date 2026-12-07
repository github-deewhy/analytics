import { buildApp } from './app.js'
import { config } from './config.js'
import { migrate, pool } from './db.js'
import { assertKeySecret } from './services/keycrypt.js'

async function main() {
  assertKeySecret() // fail fast: API keys are stored encrypted
  // the database container may still be starting; retry a few times
  for (let i = 1; ; i++) {
    try {
      await migrate()
      break
    } catch (e) {
      if (i >= 15) throw e
      console.error(`database not ready (${(e as Error).message}); retry ${i}/15`)
      await new Promise((r) => setTimeout(r, 2000))
    }
  }
  const app = await buildApp()
  await app.listen({ port: config.port, host: '0.0.0.0' })
  const stop = async () => {
    await app.close()
    await pool.end()
    process.exit(0)
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
