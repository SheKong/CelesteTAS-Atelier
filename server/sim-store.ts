// The simulator comes out of the database (migrations/005-sim.sql) onto the disk of this server. That
// happens once, when it is first needed, and it stays for as long as the server runs. This is the only
// file that reads those tables, and nothing it reads goes into an answer.
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { brotliDecompress } from 'node:zlib'
import pg from 'pg'
import { Problem, check, hash } from './core.js'
import type { Program, Reference } from './sim.js'

export type SimMode = 'off' | 'probe' | 'on'
/** How long the database may take to hand it over. */
const WAIT = 60_000
const unpack = promisify(brotliDecompress)

/** Without these tables it is off. */
export async function simState(db: pg.Pool): Promise<{ mode: SimMode; version: string }> {
  try {
    const { rows } = await db.query('select mode,version from atelier_sim.state')
    return rows[0]
  } catch (e) {
    if (!/^(42P01|3F000)$/.test((e as { code?: string }).code ?? '')) throw e
    return { mode: 'off', version: '' }
  }
}

/** Runs a COPY and collects its bytes as they are. An ordinary query returns binary columns as text: twice
 *  as long, and what leaves the database is counted. */
class Copy {
  private got: Buffer[] = []
  constructor(
    private sql: string,
    private done: (e: Error | null, all: Buffer) => void,
  ) {}
  submit(to: { query(sql: string): void }) {
    to.query(this.sql)
  }
  handleCopyData({ chunk }: { chunk: Buffer }) {
    this.got.push(Buffer.from(chunk)) // the client uses its memory again
  }
  handleRowDescription() {}
  handleCommandComplete() {}
  handleReadyForQuery() {
    this.done(null, Buffer.concat(this.got))
  }
  handleError(e: Error) {
    this.done(e, Buffer.alloc(0))
  }
}
/** What PostgreSQL calls the binary format: a head, then for each row its columns with their lengths. */
function* columns(all: Buffer) {
  let at = 19 + all.readInt32BE(15)
  for (;;) {
    const n = all.readInt16BE(at)
    at += 2
    if (n < 0) return
    yield Array.from({ length: n }, () => {
      const from = at + 4
      at = from + all.readInt32BE(at)
      return all.subarray(from, at)
    })
  }
}
type File = { path: string; size: number; sha: string }
/** The versions this site runs, each with the sum of everything that belongs to it. The database says which
 *  one is in use and holds the bytes, and that is all it decides: whoever can write to it cannot make this
 *  server run something of theirs. A new version has to come through this file (`sim put` says its sum). */
export const KNOWN: Record<string, string> = {
  '6755476-1': '906d0fad2ee9cc66d6b1f87845ad63e0c6a8fdc44f87066c0564c8c8ba4026f0',
}
export const sumOf = (run: string, files: File[]) =>
  hash([run, ...files.map((f) => `${f.path} ${f.size} ${f.sha}`).sort()].join('\n'))
async function read(url: string, version: string) {
  check(/^[a-z0-9.-]{1,40}$/.test(version)) // COPY takes no parameters
  // Not from the pool: that has one connection here, and other visitors are waiting for it.
  const db = new pg.Client({ connectionString: url, connectionTimeoutMillis: 8000 })
  db.on('error', () => {})
  const late = setTimeout(() => void db.end().catch(() => {}), WAIT)
  try {
    await db.connect()
    const { rows } = await db.query<{ run: string; files: File[] | null }>(
      `select run,(select json_agg(json_build_object('path',path,'size',size,'sha',sha))
         from atelier_sim.files f where f.version=v.version) as files
       from atelier_sim.versions v where version=$1`,
      [version],
    )
    if (KNOWN[version] !== sumOf(rows[0].run, rows[0].files ?? []))
      throw new Problem('SIM_UNKNOWN', 503, { say: '代码里没有这一版模拟器的指纹，或者对不上，不跑。' })
    const sql = `copy (select path,body from atelier_sim.pieces where version='${version}' order by path,part)
      to stdout (format binary)`
    const all = await new Promise<Buffer>((done, failed) => {
      db.once('end', () => failed(Error('the connection has ended')))
      db.query(new Copy(sql, (e, bytes) => (e ? failed(e) : done(bytes))) as unknown as pg.Submittable)
    })
    const pieces = new Map<string, Buffer[]>()
    for (const [path, body] of columns(all)) {
      const name = path.toString()
      pieces.set(name, [...(pieces.get(name) ?? []), body])
    }
    return { run: rows[0].run, files: rows[0].files!, pieces, bytes: all.length }
  } finally {
    clearTimeout(late)
    await db.end().catch(() => {})
  }
}

export type Kept = {
  version: string
  /** Where everything is: the program is run from there, and a reference names its states from there. */
  dir: string
  program: Program
  references: Record<string, Reference>
  bytes: number
  ms: { get: number; unpack: number }
}
const FOLDERS = /^(?:bin|maps|starts|reference)(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*){1,3}$/
const since = (from: number) => Math.round(performance.now() - from)
async function bring(url: string, version: string): Promise<Kept> {
  const from = performance.now()
  const { run, files, pieces, bytes } = await read(url, version)
  const get = since(from)
  const then = performance.now()
  const dir = await mkdtemp(join(tmpdir(), 'atelier-sim-'))
  const references: Kept['references'] = {}
  try {
    for (const { path, size, sha } of files) {
      const whole = await unpack(Buffer.concat(pieces.get(path) ?? []), { maxOutputLength: size })
      if (!FOLDERS.test(path) || whole.length !== size || hash(whole) !== sha) throw Error(path)
      if (path.startsWith('reference/')) references[path.slice(10, -5)] = JSON.parse(whole.toString())
      await mkdir(dirname(join(dir, path)), { recursive: true })
      await writeFile(join(dir, path), whole, { mode: 0o700 })
    }
    if (!files.some((f) => f.path === run)) throw Error(run)
  } catch {
    await rm(dir, { recursive: true, force: true })
    throw new Problem('SIM_DAMAGED', 503, { say: '库里的模拟器和它的清单对不上，要重新放一次。' })
  }
  // The tests bring a script.
  const command = [...(run.endsWith('.mjs') ? [process.execPath] : []), join(dir, run)]
  const program = { command, maps: join(dir, 'maps'), home: dir }
  return { version, dir, program, references, bytes, ms: { get, unpack: since(then) } }
}

let here: { version: string; kept: Promise<Kept> } | undefined
/** Everything of one version, from the database if this server does not have it yet. `again`: throws away
 *  what is here first. */
export async function depot(url: string, version: string, again = false) {
  const old = here
  if (old?.version === version && !again) return { ...(await old.kept), cold: false }
  const kept = bring(url, version)
  const mine = { version, kept }
  here = mine
  kept.catch(() => {
    if (here === mine) here = undefined
  })
  void old?.kept.then(({ dir }) => rm(dir, { recursive: true, force: true })).catch(() => {})
  return { ...(await kept), cold: true }
}
