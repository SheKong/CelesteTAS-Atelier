import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import handler from '../api/index.js'

test('while the site moves, pages lead to one page and nothing is read from a database', async () => {
  delete process.env.DATABASE_URL
  const res = handler.fetch()
  assert.deepEqual([res.status, res.headers.get('cache-control')], [503, 'no-store'])
  assert.match((await res.json()).error.details.say, /数据都在/)
  assert.doesNotMatch(readFileSync('api/index.ts', 'utf8'), /^import/m)

  const { redirects, rewrites } = JSON.parse(readFileSync('vercel.json', 'utf8'))
  assert.equal(redirects.length + rewrites.length, 2)
  const [{ source, destination, permanent }] = redirects
  assert.deepEqual([destination, permanent], ['/moving.html', false])
  const leads = (path: string) => new RegExp(`^${source}$`).test(path)
  const pages = [
    '/',
    '/next',
    '/next/',
    '/next/x',
    '/index.html',
    '/join.txt',
    '/openapi.json',
    '/c/c_1',
    '/assets/a.js',
  ]
  for (const path of pages) assert.ok(leads(path), path)
  for (const path of ['/moving.html', '/peak.svg', '/api/next/index.json', '/api/auth/login', '/api/v1/meta'])
    assert.ok(!leads(path), path)
  assert.deepEqual(rewrites, [{ source: '/api/:path*', destination: '/api' }])
})
