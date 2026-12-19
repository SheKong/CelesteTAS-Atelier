// Default: public reads only. --preview performs a scoped, non-publishing check.
import { createHash, randomUUID } from 'node:crypto'
const origin = process.env.ATELIER_ORIGIN || 'http://127.0.0.1:5173'
const trusted = new URL(origin)
if (trusted.protocol !== 'https:' && trusted.hostname !== '127.0.0.1') throw Error('HTTPS required')
async function get(url, options = {}) {
  if (new URL(url).origin !== trusted.origin) throw Error('Unexpected site')
  const res = await fetch(url, { ...options, redirect: 'error' })
  if (!res.ok) throw Error(`${res.status} ${res.headers.get('Retry-After') || ''}`)
  return res
}
const api = origin + '/api/v1'
await get(origin + '/join.txt')
const meta = await (await get(api + '/meta')).json()
if (process.argv.includes('--preview')) {
  if (!process.env.ATELIER_TOKEN || !meta.demo)
    throw Error('Preview requires a local demo and a candidate:write token')
  const spec = await (await get(meta.docs)).json()
  const payload = spec.paths['/candidates/preview'].post.requestBody.content['application/json'].example
  const response = await get(api + '/candidates/preview', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + process.env.ATELIER_TOKEN,
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify(payload),
  })
  console.log(await response.json())
} else {
  const q = new URLSearchParams({
    map: process.env.MAP || '4A',
    room: process.env.ROOM || 'd-02',
    view: 'priority',
    limit: '5',
  })
  const list = await (await get(api + '/opportunities?' + q)).json()
  if (!list.items.length) console.log('Empty scope:', q.toString())
  else {
    const { candidate_id, baseline, variant, handoff } = await (await get(list.items[0].context_url)).json()
    for (const [url, expected] of [
      [baseline.baseline_url, baseline.sha256],
      [variant.tas_url, variant.result_sha256],
    ]) {
      const bytes = await (await get(url)).arrayBuffer()
      if (createHash('sha256').update(new Uint8Array(bytes)).digest('hex') !== expected)
        throw Error('HASH_MISMATCH')
    }
    console.log(JSON.stringify({ candidate_id, baseline, variant, untrusted_handoff: handoff }, null, 2))
  }
}
