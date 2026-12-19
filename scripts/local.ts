import EmbeddedPostgres from 'embedded-postgres'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { DB, pool, catalogue } from '../server/store.js'

export async function migrate(db: DB) {
  await db.pool.query(readFileSync(new URL('../migrations/001.sql', import.meta.url), 'utf8'))
  await db.tx(true, catalogue)
}
export async function local(port = 55671, persistent = false) {
  if (process.env.VERCEL || process.env.NODE_ENV === 'production')
    throw Error('Local fixtures are disabled in production')
  mkdirSync('.local', { recursive: true })
  const secret = '.local/postgres.local'
  const generated = randomBytes(24).toString('hex')
  if (persistent && !existsSync(secret)) writeFileSync(secret, generated, { mode: 0o600, flag: 'wx' })
  const password = persistent ? readFileSync(secret, 'utf8') : generated
  const databaseDir = resolve('.local', persistent ? 'dev' : `test-${port}-${Date.now()}`)
  const pg = new EmbeddedPostgres({
    port,
    databaseDir,
    persistent,
    user: 'postgres',
    password,
    authMethod: 'scram-sha-256',
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-h', '127.0.0.1'],
    onLog: () => {},
  })
  if (!existsSync(resolve(databaseDir, 'PG_VERSION'))) await pg.initialise()
  await pg.start()
  const url = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`
  const db = new DB(pool(url))
  await migrate(db)
  return {
    db,
    pg,
    url,
    async stop() {
      await db.pool.end()
      await pg.stop()
    },
  }
}
