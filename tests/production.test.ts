import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { local } from '../scripts/local.js'
import handler from '../api/index.js'
import { makeApp } from '../server/http.js'

test('AT28 production function: clean catalogue, trusted origin, rewrites, demo excluded', async (t) => {
  const env = await local(55676)
  t.after(() => env.stop())
  process.env.DATABASE_URL = env.url
  process.env.NODE_ENV = 'production'
  process.env.PUBLIC_ORIGIN = 'https://atelier.example'
  assert.throws(() => makeApp(env.db, 'http://localhost:5173', ['Lin']))
  const request = (path: string, init?: RequestInit) =>
    handler.fetch(new Request('https://alias.example/api?__route=' + path, init))
  const meta = await (await request('api/v1/meta')).json()
  assert.equal(meta.demo, false)
  assert.equal(meta.dev_users, undefined)
  assert.match(await (await request('join.txt')).text(), /https:\/\/atelier.example\/api\/v1\/meta/)
  assert.equal((await request('api/auth/local', { method: 'POST', body: '{}' })).status, 404)
  assert.equal(
    (
      await request('api/v1/candidates', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
    ).status,
    401,
  )
  assert.equal((await (await request('api/v1/opportunities')).json()).items.length, 0)
  assert.equal((await (await request('api/v1/projects&limit=100')).json()).items.length, 25)
  if (existsSync('dist/assets'))
    for (const f of readdirSync('dist/assets')) {
      const data = readFileSync('dist/assets/' + f, 'utf8')
      assert.doesNotMatch(
        data,
        /\/api\/auth\/local|DISCORD_CLIENT_SECRET|DATABASE_URL|dev_users|[A-Z]:\\|embedded-postgres|base_demo_01/,
      )
    }
})
