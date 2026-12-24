// The private tables of the simulator, the command that fills them and the address that measures it. The
// simulator is a pretended one, and so is all it comes with. SECRET stands in each of its files.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Pool } from 'pg'
import type { Index, Page } from '../next/api.js'
import { flat, frames, split } from '../next/core.js'
import { seed, users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { Refused, build } from '../scripts/next-build.js'
import { NOT_YET } from '../scripts/next-desk.js'
import { accountSql, keep } from '../scripts/next-online.js'
import { config, put, references, status, trial, turn, type Config } from '../scripts/next-sim.js'
import { load, plan, write } from '../scripts/next-sync.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { CHAPTERS } from '../server/next-official.js'
import { KNOWN as RUNS, depot, simState } from '../server/sim-store.js'
import { DB, pool } from '../server/store.js'
import { EXTRA, ROOMS, change, folder, world } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const SECRET = 'PRETENDED-AND-SECRET'
const ORIGIN = 'http://localhost:5179'
const migration = (file: string) => readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8')
const refused = (work: Promise<unknown>, what: RegExp) =>
  assert.rejects(work, (e) => e instanceof Refused && what.test(e.message))
const denied = (work: Promise<unknown>, why?: string) =>
  assert.rejects(work, (e) => (e as { code?: string }).code === '42501', why)

/* ---------- a simulator that knows 7A, 8B and 5A, which reads another file ---------- */
const repo = world()
const official = async (path: string) => repo.at(repo.head, path)
const home = mkdtempSync(join(tmpdir(), 'atelier-pretend-'))
const KNOWN = ['5A', '7A', '8B']
for (const f of ['bin', 'maps', 'starts']) mkdirSync(join(home, f))
copyFileSync(new URL('pretend-sim.mjs', import.meta.url), join(home, 'bin', 'pretend.mjs'))
writeFileSync(join(home, 'bin', 'beside.json'), JSON.stringify({ SECRET }))
// Longer than one piece, and nothing that can be packed.
writeFileSync(
  join(home, 'maps', 'one.bin'),
  Buffer.concat(Array.from({ length: 40_000 }, (_, i) => Buffer.from(hash(SECRET + i), 'hex'))),
)
writeFileSync(join(home, 'maps', 'two.bin'), SECRET)
for (const id of KNOWN) {
  const text = split(repo.at(repo.head, id + '.tas')!)
  const reads = { '5S.tas': split(repo.at(repo.head, '5S.tas')!) }
  const steps = frames(flat(text, reads, id + '.tas')).length
  const rooms = [[SECRET, 5], ['r-02', steps - 5]] // prettier-ignore
  writeFileSync(join(home, 'starts', id + '.json'), JSON.stringify({ rooms, SECRET }))
}
writeFileSync(join(home, 'starts', 'unused.json'), SECRET)
const settings: Config = {
  version: 'pretend-1',
  program: ['pretend.mjs', 'beside.json'].map((f) => join(home, 'bin', f)),
  maps: join(home, 'maps'),
  starts: join(home, 'starts'),
  commit: repo.head,
  chapters: Object.fromEntries(KNOWN.map((id) => [id, [[id + '.json', 1]]])),
  image: 'none',
}
writeFileSync(join(home, 'sim.json'), JSON.stringify(settings))
const here = { command: [process.execPath, settings.program[0]], maps: settings.maps, home }

/* ---------- a database like the hosted one, where postgres is not a superuser ---------- */
const env = await local(55724)
await env.pg.createDatabase('hosted')
const url = (user: string, password: string) =>
  env.url.replace(/\/\/.*@/, `//${user}:${password}@`).replace(/postgres$/, 'hosted')
{
  const root = pool(env.url.replace(/postgres$/, 'hosted'))
  await root.query(`create role host with login createrole bypassrls password 'host';
    create role stranger with login password 'stranger'; grant create on database hosted to host`)
  await root.end()
}
const host = pool(url('host', 'host'))
const mine = pool(url('atelier_sync', 'secret'))
const stranger = pool(url('stranger', 'stranger'))
after(async () => {
  await Promise.all([mine.end(), host.end(), stranger.end()])
  await env.stop()
  const mode = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }
  for (const at of [home, ...left().map((f) => join(tmpdir(), f))]) rmSync(at, mode)
})
/** What came out of the database onto this disk, since the tests began. */
const atFirst = readdirSync(tmpdir())
const left = () => readdirSync(tmpdir()).filter((f) => f.startsWith('atelier-sim-') && !atFirst.includes(f))

const db = new DB(host)
/** The same address, asked the same way, on a site without any of this. */
let bare: Record<string, unknown>
const app = makeApp(db, ORIGIN, users, repo.fetch)
type Who = Record<string, string>
const people: Record<string, Who> = {}
async function ask(method: string, path: string, who: Who = {}, body?: object, origin = ORIGIN) {
  const head = body ? { 'content-type': 'application/json', origin } : undefined
  const init = { method, headers: { ...head, ...who }, body: body && JSON.stringify(body) }
  const res = await app.request(path, init)
  const headers = Object.fromEntries([...res.headers].filter(([k]) => k !== 'x-request-id'))
  const text = (await res.text()).replace(/"request_id":"[^"]*"/, '"request_id":""')
  return { status: res.status, headers, text }
}
const PROBE = '/api/next/sim/probe'
const probe = async (body: object, who = people.Admin, origin?: string) => {
  const { status, text } = await ask('POST', PROBE, who, body, origin)
  return { status, d: JSON.parse(text) }
}
/** What anybody can see, and what an administrator sees. */
async function everything() {
  const index = JSON.parse((await ask('GET', '/api/next/index.json')).text) as Index
  const entries = index.entries.map((e) => `/api/next/${e.id}.json`)
  const pages = await Promise.all(entries.map(async (at) => JSON.parse((await ask('GET', at)).text) as Page))
  const files = pages.flatMap((e) => (e.download ? [new URL(e.download.url).pathname] : []))
  const chapters = CHAPTERS.flatMap((id) => [`/api/next/chapters/${id}.json`, `/api/next/history/${id}.json`])
  const paths = ['index', 'updates', 'rooms', 'me', 'review', 'submissions', 'sim', 'sim/probe', 'sim/state']
  const old = ['meta', 'admin/stats', 'projects', 'activity', 'me']
  const all = [
    ...paths.map((p) => `/api/next/${p}.json`),
    ...[PROBE, '/api/next/sim', '/api/next/files/sim', '/openapi.json', '/join.txt', '/join.zh.txt'],
    ...old.map((p) => '/api/v1/' + p),
    ...chapters,
    ...entries,
    ...files,
  ]
  const seen: Record<string, unknown> = {}
  for (const path of all)
    for (const [name, who] of Object.entries({ nobody: {}, Admin: people.Admin }))
      seen[name + ' ' + path] = await ask('GET', path, who)
  for (const [name, who] of Object.entries({ nobody: {}, Kai: people.Kai, Admin: people.Admin }))
    seen[name + ' POST'] = await ask('POST', PROBE, who, { chapter: '8B' })
  await db.pool.query('delete from atelier.quotas')
  // The clock of the old site's own statistics.
  return JSON.parse(JSON.stringify(seen).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'then'))
}

before(async () => {
  for (const file of ['001.sql', '002-next.sql', '003-desk.sql']) await host.query(migration(file))
  await db.tx(true, seed)
  const two = repo.at(repo.head, '2B.tas')!
  const [first] = ROOMS['2B'][0][1]
  const less = `${parseInt(first) - 1},${first.split(/,(.*)/)[1]}`
  const text = change(two, [[first, [less]]], 1)
  const changes = [{ room: 'r-01', frames: 1, single: 'single/2B_r-01_1f.tas', text }]
  const dir = join(home, 'list')
  await folder(dir, repo, [{ chapter: '2B', text, changes }], ['-1f [r-01]: 早 1 帧起跳'])
  const seeds = await repo.record()
  const have = await load(host)
  const extra = { ...EXTRA, texts: { '2b-r-01': { how: '早 1 帧起跳' } } }
  const rows = await build(dir, extra, seeds.chapters, { entries: [], tracks: new Map() }, repo.textAt)
  await write(host, plan(rows, have, CHAPTERS), rows, have, seeds)
  for (const id of ['Kai', 'Admin']) {
    const init = { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN } }
    const res = await app.request('/api/auth/local', { ...init, body: JSON.stringify({ id }) })
    people[id] = { cookie: res.headers.getSetCookie()[0].split(';')[0] }
  }
  const secret = 'atelier_' + 'a'.repeat(40)
  await db.tx(true, (d) => {
    const agent = d.put('agents', { name: 'Bot', owner: 'Admin', type: 'ai', scopes: ['candidate:write'] })
    const expires = new Date(Date.now() + 1e7).toISOString()
    d.put('tokens', { id: hash(secret), owner: 'Admin', agent: agent.id, expires })
  })
  people.Bot = { authorization: 'Bearer ' + secret }
  bare = await everything()
})

test('the tables: run twice, nothing old changes, and the site looks the same without, with and after', async () => {
  eq(await simState(host), { mode: 'off', version: '' }, 'no tables')
  await refused(status(host), /005-sim\.sql/)
  // The account of this computer comes first here, and later in a new database.
  await host.query(accountSql('secret'))
  const seen = (await host.query(migration('005-sim.sql'))) as unknown as { rows: unknown[] }[]
  eq(seen.at(-1)!.rows, [{ old_tables: '16', sim_tables: '4', mode: 'off', sync_reads: false }])
  eq(await everything(), bare)
  // Undone the way the file says, and done again.
  await host.query('drop schema atelier_sim cascade')
  eq(await everything(), bare)
  await host.query(migration('005-sim.sql'))
})

test('putting it in, as the account of this computer', async () => {
  const c = config(home)
  await refused(
    put(mine, home, c, { write: false, remove: false }, () => {}),
    /sim refer/,
  )
  const said = await references(home, c, official, here)
  eq(said.length, 4)
  assert(said[0].startsWith('  5A：'))
  // The same files, tried here.
  const file = (name: string, text: string) => (writeFileSync(join(home, name), text), join(home, name))
  const eight = repo.at(repo.head, '8B.tas')!
  const [first] = ROOMS['8B'][0][1]
  const deadly = change(eight, [[first, ['7,R', '1,V', '30,R']]], 0)
  const files = [file('8B_a.tas', eight), file('8B_b.tas', deadly), file('9Z.tas', eight)]
  const total = /\((\d+)\)/.exec(eight)![1]
  eq(await trial(home, c, official, files, here), [
    `  8B_a.tas：没死，放到结尾，${total} 帧`,
    '  8B_b.tas：死在 r-02，进房后第 2 帧',
  ])

  const heard: string[] = []
  const go = (write: boolean, more: Partial<Config> = {}, remove = false) =>
    put(mine, home, { ...c, ...more }, { write, remove }, (s) => heard.push(s))
  const [plan1, unknown, last] = await go(false)
  eq([plan1, last], ['会放进 pretend-1', NOT_YET])
  eq(heard[0], '  程序 2 个，0.0 MB')
  eq((await host.query('select from atelier_sim.versions')).rowCount, 0)
  const [done, still] = await go(true)
  assert.match(done, /^放好了 pretend-1：11 块，压缩后 1\.3 MB$/)
  // What the code does not name is not switched on.
  const sum = /^  指纹 ([0-9a-f]{64})$/.exec(heard[4])![1]
  eq([unknown, still], Array(2).fill(`代码还不认识它，网站不会跑。把 'pretend-1': '${sum}' 写进 server/sim-store.ts 的 KNOWN，再推上去`)) // prettier-ignore
  await refused(turn(mine, 'probe', 'pretend-1', true), /pretend-1 的指纹不在/)
  RUNS['pretend-1'] = sum
  await refused(go(true), /已经有 pretend-1/)
  const names = (await host.query('select path from atelier_sim.files order by 1')).rows.map((r) => r.path)
  assert(!names.includes('starts/unused.json'))
  eq(names.length, 2 + 2 + 3 + 3)

  // The switch: off by itself, probe only with something to use, and never on from here.
  eq((await status(mine)).slice(0, 1), ['模拟器：off，关着，网站和没有它的时候一样'])
  await refused(turn(mine, 'probe', undefined, true), /库里有：pretend-1/)
  await refused(turn(mine, 'probe', 'nothing', true), /库里有：pretend-1/)
  eq((await turn(mine, 'probe', 'pretend-1', false)).at(-1), NOT_YET)
  eq(await simState(host), { mode: 'off', version: null })
  await turn(mine, 'probe', 'pretend-1', true)
  eq(await simState(host), { mode: 'probe', version: 'pretend-1' })
  assert.match((await status(mine))[1], /^ {2}pretend-1（在用）：10 个文件/)
  await turn(mine, 'off', 'nothing', true)
  eq(await simState(host), { mode: 'off', version: 'pretend-1' })

  // Another version, and the ones nobody uses go away.
  mkdirSync(join(home, 'sim', 'pretend-2'))
  for (const f of readdirSync(join(home, 'sim', 'pretend-1')))
    copyFileSync(join(home, 'sim', 'pretend-1', f), join(home, 'sim', 'pretend-2', f))
  mkdirSync(join(home, 'sim', 'pretend-3'))
  copyFileSync(join(home, 'sim', 'pretend-1', '8B.json'), join(home, 'sim', 'pretend-3', '8B.json'))
  await refused(go(true, { version: 'pretend-3' }), /还没有 pretend-3 的对照：5A、7A/)
  copyFileSync(join(home, 'sim', 'pretend-1', '5A.json'), join(home, 'sim', 'pretend-3', '5A.json'))
  copyFileSync(join(home, 'sim', 'pretend-1', '7A.json'), join(home, 'sim', 'pretend-3', '7A.json'))
  await go(true, { version: 'pretend-2' })
  eq((await go(true, { version: 'pretend-3' }, true))[0], '删掉了没在用的 pretend-2')
  RUNS['pretend-3'] = sum // the same files
  const versions = await host.query('select version from atelier_sim.versions order by 1')
  eq(versions.rows.map((r) => r.version), ['pretend-1', 'pretend-3']) // prettier-ignore
  eq((await host.query("select from atelier_sim.pieces where version='pretend-2'")).rowCount, 0)
})

test('who can read it: the account of the site, and nobody else', async () => {
  const sync = (sql: string) => mine.query(sql)
  await denied(sync('select body from atelier_sim.pieces'))
  await denied(sync('select * from atelier_sim.pieces'))
  await denied(sync('select max(octet_length(body)) from atelier_sim.pieces'))
  await denied(sync('copy atelier_sim.pieces to stdout'))
  await denied(sync('create table atelier_sim.mine as select 1'))
  // What is in cannot be changed.
  await denied(sync("update atelier_sim.pieces set body='x'"))
  await denied(sync('delete from atelier_sim.pieces'))
  await denied(sync("update atelier_sim.files set sha=''"))
  await denied(sync('delete from atelier_sim.state'))
  await denied(sync("update atelier_sim.versions set run='bin/x'"))
  eq((await sync('select sha from atelier_sim.pieces')).rowCount, 22)
  for (const table of ['versions', 'state', 'files', 'pieces'])
    await denied(stranger.query(`select from atelier_sim.${table}`), table)
  // Row security is on and there is no rule, for the interface Supabase offers.
  const { rows } = await host.query(`select relrowsecurity as on,
      (select count(*)::int from pg_policies where schemaname='atelier_sim') as rules
    from pg_class where relnamespace='atelier_sim'::regnamespace and relkind='r'`)
  eq(rows, Array(4).fill({ on: true, rules: 0 }))
  // The database itself refuses what the site would not run.
  const bad = (sql: string) => assert.rejects(host.query(sql), (e) => /^23/.test((e as { code: string }).code)) // prettier-ignore
  for (const path of ['../x', '/etc/x', 'bin/../x', 'x', 'bin//x', 'bin/.x'])
    await bad(`insert into atelier_sim.files values('pretend-1','${path}',1,'${'0'.repeat(64)}')`)
  await bad("delete from atelier_sim.versions where version='pretend-1'")
})

test('measuring: only an administrator at the page, only while it is on, and only numbers', async () => {
  eq(await everything(), bare, 'off')
  await turn(mine, 'probe', 'pretend-1', true)
  const code = async (work: ReturnType<typeof probe>) => {
    const { status, d } = await work
    return [status, d.error?.code]
  }
  eq(await code(probe({ chapter: '8B' }, {})), [401, 'AUTH_REQUIRED'])
  eq(await code(probe({ chapter: '8B' }, people.Kai)), [403, 'SCOPE_DENIED'])
  eq(await code(probe({ chapter: '8B' }, people.Admin, 'https://elsewhere.example')), [403, 'SCOPE_DENIED'])
  eq(await code(probe({ chapter: '8B' }, people.Bot)), [403, 'SCOPE_DENIED'])
  for (const chapter of ['1A', '../7A', undefined]) eq((await probe({ chapter })).status, 422)
  eq(left(), [], 'nothing was fetched for any of these')

  const first = await probe({ chapter: '8B' })
  eq(first.status, 200)
  const { ms, mb, region, node, bytes, server_age, processors, ...rest } = first.d
  eq(rest, { chapter: '8B', verdict: 'good', cold: true })
  assert(bytes > 1.28e6 && bytes < 1.4e6, String(bytes))
  eq(Object.keys(ms), ['get', 'unpack', 'start', 'play', 'processor', 'all'])
  eq(Object.keys(mb), ['simulator', 'server', 'memory', 'disk_free'])
  for (const n of [...Object.values({ ...ms, ...mb }), server_age, processors])
    assert(n === null || typeof n === 'number', String(n))
  eq([region, node], [null, `${process.version} ${process.arch}`])
  const second = await probe({ chapter: '7A' })
  eq([second.d.verdict, second.d.cold, second.d.bytes], ['good', false, 0])
  eq(Object.keys(second.d.ms), ['start', 'play', 'processor', 'all'])
  const [dir] = left()
  const again = await Promise.all([
    probe({ chapter: '8B', again: true }),
    probe({ chapter: '8B', again: true }),
  ])
  eq(again.map((r) => r.status).sort(), [200, 409], 'one at a time')
  eq(again.find((r) => r.status === 200)!.d.cold, true)
  for (const { d } of [first, second, ...again]) {
    const said = JSON.stringify(d)
    assert(!said.includes(SECRET) && !said.includes('r-02') && !said.includes('pretend'), said)
  }
  for (let n = 0; left().includes(dir) && n < 50; n++) await new Promise((done) => setTimeout(done, 20))
  eq(left().length, 1, 'the old one is gone')

  // Another version is fetched as soon as it is the one to use.
  await turn(mine, 'probe', 'pretend-3', true)
  eq((await probe({ chapter: '8B' })).d.cold, true)
  eq((await probe({ chapter: '8B' })).d.cold, false)
  // The page of the switch says nothing about it, whoever asks.
  const now = await everything()
  for (const key of ['nobody POST', 'Kai POST', 'Admin POST']) {
    delete now[key]
    delete bare[key]
  }
  eq(now, bare, 'on')
})

test('no address gives anything of it away, and neither does a backup', async () => {
  const words = [SECRET, 'atelier_sim', 'pretend-', 'pretend.mjs', 'reference/']
  const all = JSON.stringify(await everything())
  for (const word of words) assert(!all.includes(word), word)
  const dir = join(home, 'backup')
  await keep(mine, dir, () => {}, 55725)
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  assert(files.length > 9)
  for (const f of files) {
    const raw = readFileSync(join(f.parentPath, f.name))
    const text = (f.name.endsWith('.gz') ? gunzipSync(raw) : raw).toString()
    for (const word of words) assert(!text.includes(word), f.name)
  }
})

test('the database cannot bring a program of its own', async () => {
  await turn(mine, 'probe', 'pretend-1', true)
  const refusal = async (why: string) => {
    const before = left()
    const { status, d } = await probe({ chapter: '8B', again: true })
    eq([status, d.error.code], [503, 'SIM_UNKNOWN'], why)
    eq(left().filter((f) => !before.includes(f)), [], 'nothing was fetched') // prettier-ignore
  }
  // Everything the account of this computer can do: put a version in, add to one, and say which is used.
  await mine.query("insert into atelier_sim.versions(version,run) values('mine-1','bin/mine.mjs')")
  await mine.query("insert into atelier_sim.files values('mine-1','bin/mine.mjs',1,$1)", [hash('x')])
  await mine.query(
    "insert into atelier_sim.pieces(version,path,part,body) values('mine-1','bin/mine.mjs',0,'x')",
  )
  await refused(turn(mine, 'probe', 'mine-1', true), /mine-1 的指纹不在/)
  await mine.query("update atelier_sim.state set version='mine-1'")
  await refusal('a version of its own')
  for (const name of ['constructor', 'empty']) {
    await mine.query('insert into atelier_sim.versions(version,run) values($1,$2)', [name, 'bin/x'])
    await mine.query('update atelier_sim.state set version=$1', [name])
    await refusal(name)
  }
  await mine.query("update atelier_sim.state set version='pretend-3'")
  await mine.query("insert into atelier_sim.files values('pretend-3','bin/more.mjs',1,$1)", [hash('x')])
  await refusal('one more file in a version that is known')
  await host.query("delete from atelier_sim.files where path='bin/more.mjs'")
  eq((await probe({ chapter: '8B', again: true })).status, 200)
})

test('what came out of the database wrong is not run', async () => {
  const spoil = (sql: string) => host.query(sql)
  const refusal = async (code: string) => {
    const { status, d } = await probe({ chapter: '8B', again: true })
    eq([status, d.error.code], [503, code])
  }
  await turn(mine, 'probe', 'pretend-1', true)
  const one = "version='pretend-1' and path='maps/two.bin'"
  const { body } = (await spoil(`select body from atelier_sim.pieces where ${one}`)).rows[0]
  await spoil(`update atelier_sim.files set sha='${'0'.repeat(64)}' where ${one}`)
  await refusal('SIM_UNKNOWN')
  await spoil(`update atelier_sim.files set sha='${hash(SECRET)}',size=3 where ${one}`)
  await refusal('SIM_UNKNOWN')
  await spoil(`update atelier_sim.files set size=${SECRET.length} where ${one}`)
  await spoil(`update atelier_sim.pieces set body='x' where ${one}`)
  await refusal('SIM_DAMAGED')
  await spoil(`delete from atelier_sim.pieces where ${one}`)
  await refusal('SIM_DAMAGED')
  for (let n = 0; left().length && n < 50; n++) await new Promise((done) => setTimeout(done, 20))
  eq(left(), [], 'and nothing stays on the disk')
  await host.query("insert into atelier_sim.pieces values('pretend-1','maps/two.bin',0,$1)", [body])
  const { dir, cold } = await depot(host.options.connectionString!, 'pretend-1')
  eq(cold, true)
  eq(readFileSync(join(dir, 'maps', 'two.bin'), 'utf8'), SECRET)
})
