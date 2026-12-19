import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { local, migrate } from '../scripts/local.js'
import handler from '../api/index.js'
import { makeApp } from '../server/http.js'

test('AT28 production function: clean catalogue, trusted origin, rewrites, demo excluded', async (t) => {
  const env = await local(55676)
  t.after(() => env.stop())
  const connection = new URL(env.url)
  process.env.PGPASSWORD = decodeURIComponent(connection.password)
  connection.password = ''
  process.env.DATABASE_URL = connection.href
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

  await t.test('First and subsequent sign-ins require explicit, audited database role grants', async (t) => {
    const { db } = env
    process.env.DISCORD_CLIENT_ID = 'test-client'
    process.env.DISCORD_CLIENT_SECRET = 'test-only'
    const site = makeApp(db, 'https://atelier.example')
    let subject = '10001'
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url === 'https://discord.com/api/oauth2/token') return Response.json({ access_token: 'fixture' })
      assert.equal(url, 'https://discord.com/api/users/@me')
      return Response.json({ id: subject })
    })
    async function login(id: string) {
      subject = id
      const redirect = await site.request('https://atelier.example/api/auth/login')
      const state = new URL(redirect.headers.get('location')!).searchParams.get('state')
      const auth = await site.request(`https://atelier.example/api/auth/callback?code=demo&state=${state}`, {
        headers: { cookie: redirect.headers.get('set-cookie')!.split(';')[0] },
      })
      assert.equal(auth.status, 302)
      return auth.headers
        .getSetCookie()
        .find((x) => x.startsWith('atelier='))!
        .split(';')[0]
    }
    async function me(cookie: string) {
      const res = await site.request('/api/v1/me', { headers: { cookie } })
      assert.equal(res.status, 200)
      const data = (await res.json()) as any
      assert.equal(data.user.provider, undefined)
      return data.user
    }
    const first = await login('10001'),
      second = await login('10002')
    const ids = await Promise.all([me(first), me(second)])
    assert.ok(ids.every((u) => u.role === 'contributor' && !u.admitted))
    const initialize = (id: string) => db.pool.query('select atelier.bootstrap_admin($1)', [id])
    await assert.rejects(initialize('unregistered'), /ACTIVE_ACCOUNT_REQUIRED/)
    const race = await Promise.allSettled(ids.map((u) => initialize(u.id)))
    assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1)
    const winner = race.findIndex((x) => x.status === 'fulfilled')
    const [owner, member] = winner ? [second, first] : [first, second]
    const initial = await me(owner),
      other = await me(member)
    assert.equal(initial.role, 'admin')
    assert.equal(other.role, 'contributor')
    assert.equal(initial.admitted, true)
    await migrate(db)
    await assert.rejects(initialize(other.id), /ADMIN_ALREADY_INITIALIZED/)
    assert.equal((await me(await login(winner ? '10002' : '10001'))).role, 'admin')
    async function change(cookie: string, target: any, action: string, confirm = true) {
      return site.request('/api/v1/moderation', {
        method: 'POST',
        headers: {
          cookie,
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
          'If-Match': String(target.rev),
        },
        body: JSON.stringify({ action, target: target.id, reason: 'Role rotation', confirm }),
      })
    }
    assert.equal((await change(member, other, 'admin')).status, 403)
    assert.equal((await change(owner, initial, 'contributor')).status, 403)
    assert.equal((await change(owner, other, 'admin', false)).status, 422)
    assert.equal((await change(owner, other, 'admin')).status, 200)
    assert.equal((await me(member)).role, 'admin')
    assert.equal((await change(owner, other, 'contributor')).status, 412)
    assert.equal((await change(member, initial, 'contributor')).status, 200)
    assert.equal((await site.request('/api/v1/admin/stats', { headers: { cookie: owner } })).status, 403)
    assert.equal((await site.request('/api/v1/admin/stats', { headers: { cookie: member } })).status, 200)
    const events = await db.tx(false, (d) => d.rows('events').sort((a, b) => a.seq - b.seq))
    assert.deepEqual(
      events.map((e) => e.action),
      ['bootstrap_admin', 'admin', 'contributor'],
    )
    assert.equal(events[1].previous_role, 'contributor')
    assert.ok(events.every((e) => !e.public))
  })
  if (existsSync('dist/assets'))
    for (const f of readdirSync('dist/assets')) {
      const data = readFileSync('dist/assets/' + f, 'utf8')
      assert.doesNotMatch(
        data,
        /\/api\/auth\/local|DISCORD_CLIENT_SECRET|DATABASE_URL|PGPASSWORD|dev_users|[A-Z]:\\|embedded-postgres|base_demo_01/,
      )
    }
})
