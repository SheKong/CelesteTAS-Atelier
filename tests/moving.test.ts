import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import handler from '../api/index.js'

test('the site has another address now: everything leads there, and nothing is read from a database', async () => {
  delete process.env.DATABASE_URL
  const res = handler.fetch()
  assert.deepEqual([res.status, res.headers.get('cache-control')], [503, 'no-store'])
  assert.doesNotMatch(readFileSync('api/index.ts', 'utf8'), /^import/m)

  const { redirects } = JSON.parse(readFileSync('vercel.json', 'utf8'))
  assert.equal(redirects.length, 1)
  const [{ source, missing, destination, permanent }] = redirects
  const HOST = 'celestetas-atelier.vercel.app'
  // Should this ever run at the new address, it must not lead to itself.
  assert.deepEqual(missing, [{ type: 'host', value: HOST }])
  assert.deepEqual([destination, permanent], [`https://${HOST}/$1`, false])
  for (const path of ['/', '/next', '/next/', '/join.txt', '/c/c_1', '/moving.html', '/api/next/index.json'])
    assert.equal(path.replace(new RegExp(`^${source}$`), destination), `https://${HOST}${path}`)
})
