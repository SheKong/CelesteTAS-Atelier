// The simulator that tries out files from visitors: makes the references a file is held against, and puts
// all of it into its private tables (migrations/005-sim.sql). Program, maps and states are not in this
// repository and are not copied here either. .local/next/sim.json says where they are.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants } from 'node:zlib'
import type { Pool, PoolClient } from 'pg'
import { times, type Kind } from '../next/core.js'
import { hash } from '../server/core.js'
import { CHAPTERS, gather } from '../server/next-official.js'
import { Simulator, judge, refer, type Program, type Verdict } from '../server/sim.js'
import { KNOWN, sumOf } from '../server/sim-store.js'
import { Refused } from './next-build.js'
import { NOT_YET } from './next-desk.js'

export type Config = {
  /** A new name for everything that is new, references too. */
  version: string
  /** The program, then the files that have to lie beside it. */
  program: string[]
  /** Folders. Of the states only those named below are used. */
  maps: string
  starts: string
  /** The official version, and for each part of a chapter its state and the line it starts on. */
  commit: string
  chapters: Record<string, [start: string, line: number][]>
  /** The Docker image it runs in on this computer. */
  image: string
}
const PIECE = 1_000_000
const pack = promisify(brotliCompress)
const MB = (n: number) => `${(n / 1e6).toFixed(1)} MB`

export function config(folder: string): Config {
  const at = join(folder, 'sim.json')
  if (!existsSync(at)) throw new Refused(`没有 ${at}，里面要写模拟器、地图和起点在哪`)
  return JSON.parse(readFileSync(at, 'utf8')) as Config
}
const referencesAt = (folder: string, c: Config) => join(folder, 'sim', c.version)

/* ---------- on this computer ---------- */
/** A container of its own, without network, that is gone afterwards. */
export function docker(c: Config): Program {
  const at = (from: string, to: string) => ['-v', `${resolve(from)}:/sim/${to}:ro`]
  const inside = ['-w', '/sim', '-e', 'CELESTE_SIM_MAPS=/sim/maps', '-e', 'HOME=/tmp', '-e', 'TMPDIR=/tmp']
  const folders = [...at(dirname(c.program[0]), 'bin'), ...at(c.maps, 'maps'), ...at(c.starts, 'starts')]
  const program = ['--entrypoint', '/sim/bin/' + basename(c.program[0]), c.image]
  return {
    command: ['docker', 'run', '-i', '--rm', '--network', 'none', ...folders, ...inside, ...program],
    maps: '',
    home: process.cwd(),
    env: process.env,
  }
}
/** Reads the official files of one version. */
type Official = (path: string) => Promise<string | null>
export const clone =
  (folder: string, commit: string): Official =>
  async (path) => {
    try {
      const args = ['-C', folder, 'show', `${commit}:${path}`]
      return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    } catch {
      return null
    }
  }
/** Makes the reference of every chapter, and lets the official file run against it once. */
export async function references(folder: string, c: Config, official: Official, program: Program) {
  const to = referencesAt(folder, c)
  mkdirSync(to, { recursive: true })
  const said: string[] = []
  const sim = new Simulator(program, { ms: 600_000, bytes: 4_000_000 })
  try {
    for (const [chapter, parts] of Object.entries(c.chapters)) {
      const file = await gather(chapter + '.tas', official)
      if (!file) throw new Refused(`提交 ${c.commit.slice(0, 7)} 里没有 ${chapter}.tas`)
      const kind: Kind = times(file.lines)['文件计时'] ? '文件计时' : '章节计时'
      const from = parts.map(([start, line]) => ({ start: 'starts/' + start, line }))
      const ref = await refer(sim, file, kind, from, c.commit)
      const v = await judge(sim, ref, file)
      if (v.is !== 'good') throw new Refused(`${chapter} 的官方版自己都没过：${told(v)}`)
      writeFileSync(join(to, chapter + '.json'), JSON.stringify(ref))
      said.push(`  ${chapter}：${ref.frames} 帧，分 ${ref.parts.length} 段，放得完`)
    }
  } finally {
    sim.close()
  }
  return [...said, `写好了 ${to}`]
}
export const told = (v: Verdict) =>
  v.is === 'good'
    ? `没死，放到结尾，${v.frames} 帧`
    : v.is === 'dead'
      ? `死在 ${v.room}，进房后第 ${v.frame} 帧`
      : v.is === 'off'
        ? `文件里写 ${v.written} 帧，放出来是 ${v.frames} 帧`
        : v.is === 'unfinished'
          ? `按键放完了，没到结尾，停在 ${v.room}`
          : `没核成：${v.why}${v.room ? '，' + v.room : ''}`
/** Tries files here, the way the site would. */
export async function trial(
  folder: string,
  c: Config,
  official: Official,
  files: string[],
  program: Program,
) {
  const said: string[] = []
  const all = files.flatMap((f) =>
    statSync(f).isDirectory() ? readdirSync(f).map((name) => join(f, name)) : [f],
  )
  for (const path of all.filter((f) => f.endsWith('.tas'))) {
    const chapter = /^(\d[ABC]?)(?=[_.])/i.exec(basename(path))?.[1].toUpperCase()
    const at = chapter && join(referencesAt(folder, c), chapter + '.json')
    if (!at || !existsSync(at)) continue
    const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
    const file = await gather(path, async (p) => (p === path ? text : official(p)))
    const sim = new Simulator(program)
    const v = await judge(sim, JSON.parse(readFileSync(at, 'utf8')), file!)
    sim.close()
    said.push(`  ${basename(path)}：${told(v)}`)
  }
  return said
}

/* ---------- the tables ---------- */
async function run<T>(db: Pool, write: boolean, work: (sql: PoolClient) => Promise<T>) {
  const there = "select to_regclass('atelier_sim.pieces') is not null as ok"
  if (!(await db.query(there)).rows[0].ok)
    throw new Refused('库里还没有放模拟器的表。先跑 migrations/005-sim.sql')
  const sql = await db.connect()
  try {
    await sql.query(write ? 'begin' : 'begin read only')
    const out = await work(sql)
    await sql.query('commit')
    return out
  } catch (e) {
    await sql.query('rollback')
    throw e
  } finally {
    sql.release()
  }
}
type State = { mode: string; version: string | null }
const MODES: Record<string, string> = {
  off: '关着，网站和没有它的时候一样',
  probe: '只有管理员能量它跑得动跑不动',
  on: '交来的文件自动跑',
}
const stateOf = async (sql: PoolClient): Promise<State> =>
  (await sql.query('select mode,version from atelier_sim.state')).rows[0]

export const status = (db: Pool) =>
  run(db, false, async (sql) => {
    const { mode, version } = await stateOf(sql)
    const { rows } = await sql.query(`select v.version,v.put,count(*)::int as n,sum(size)::float8 as size
      from atelier_sim.versions v join atelier_sim.files using(version) group by 1,2 order by 2`)
    const { size } = (await sql.query("select pg_total_relation_size('atelier_sim.pieces')::float8 as size"))
      .rows[0]
    return [
      `模拟器：${mode}，${MODES[mode]}`,
      ...rows.map(
        (r) =>
          `  ${r.version}${r.version === version ? '（在用）' : ''}：${r.n} 个文件，展开 ${MB(r.size)}，${r.put.toLocaleString('zh-CN')} 放的`,
      ),
      `库里一共占 ${MB(size)}`,
    ]
  })

/** Where each file goes, and where it is here. */
function gathered(folder: string, c: Config) {
  const starts = [...new Set(Object.values(c.chapters).flatMap((parts) => parts.map(([start]) => start)))]
  const at = referencesAt(folder, c)
  const made = existsSync(at) ? readdirSync(at) : []
  const lacks = CHAPTERS.filter((id) => !made.includes(id + '.json') && c.chapters[id])
  if (lacks.length || !made.length)
    throw new Refused(
      `还没有 ${c.version} 的对照${lacks.length ? '：' + lacks.join('、') : ''}。先跑 sim refer`,
    )
  const files = {
    bin: c.program,
    maps: readdirSync(c.maps).map((f) => join(c.maps, f)),
    starts: starts.map((f) => join(c.starts, f)),
    reference: made.map((f) => join(at, f)),
  }
  return Object.entries(files).map(([to, from]) => ({
    to,
    files: from.map((path) => ({ path: `${to}/${basename(path)}`, whole: readFileSync(path) })),
  }))
}
const NAMES: Record<string, string> = { bin: '程序', maps: '地图', starts: '起点', reference: '对照' }
/** Puts a version in, all of it or nothing. The switch stays where it is. */
export async function put(
  db: Pool,
  folder: string,
  c: Config,
  { write, remove }: { write: boolean; remove: boolean },
  say: (s: string) => void,
) {
  const all = gathered(folder, c)
  /** Versions that nobody uses. */
  const others = async (sql: PoolClient) => {
    const { version: used } = await stateOf(sql)
    const { rows } = await sql.query<{ version: string }>(
      'select version from atelier_sim.versions order by 1',
    )
    if (rows.some((r) => r.version === c.version))
      throw new Refused(`库里已经有 ${c.version}。放进去的不会再改，有新的就换个版本名`)
    return remove ? rows.map((r) => r.version).filter((v) => v !== used) : []
  }
  const old = await run(db, false, others)
  for (const { to, files } of all)
    say(`  ${NAMES[to]} ${files.length} 个，${MB(files.reduce((n, f) => n + f.whole.length, 0))}`)
  const start = 'bin/' + basename(c.program[0])
  const sum = sumOf(
    start,
    all.flatMap((x) => x.files).map((f) => ({ path: f.path, size: f.whole.length, sha: hash(f.whole) })),
  )
  say(`  指纹 ${sum}`)
  const unknown =
    KNOWN[c.version] === sum
      ? []
      : [
          `代码还不认识它，网站不会跑。把 '${c.version}': '${sum}' 写进 server/sim-store.ts 的 KNOWN，再推上去`,
        ]
  if (!write)
    return [
      `会放进 ${c.version}`,
      ...(old.length ? [`会删掉没在用的 ${old.join('、')}`] : []),
      ...unknown,
      NOT_YET,
    ]
  say('正在压缩，要几分钟。')
  const packed: { path: string; whole: Buffer; parts: Buffer[] }[] = []
  for (const { path, whole } of all.flatMap((x) => x.files)) {
    const small = await pack(whole, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: whole.length } })
    const parts = Array.from({ length: Math.ceil(small.length / PIECE) }, (_, i) =>
      small.subarray(i * PIECE, (i + 1) * PIECE),
    )
    packed.push({ path, whole, parts })
  }
  return run(db, true, async (sql) => {
    const gone = await others(sql)
    await sql.query('delete from atelier_sim.versions where version=any($1)', [gone])
    await sql.query('insert into atelier_sim.versions(version,run) values($1,$2)', [c.version, start])
    const sums = new Map<string, string>()
    for (const { path, whole, parts } of packed) {
      await sql.query('insert into atelier_sim.files(version,path,size,sha) values($1,$2,$3,$4)', [
        c.version,
        path,
        whole.length,
        hash(whole),
      ])
      for (const [part, body] of parts.entries()) {
        sums.set(`${path} ${part}`, hash(body))
        await sql.query('insert into atelier_sim.pieces(version,path,part,body) values($1,$2,$3,$4)', [
          c.version,
          path,
          part,
          body,
        ])
      }
    }
    // What was put in cannot be read again from here, but the database says what it adds up to.
    const { rows } = await sql.query('select path,part,sha from atelier_sim.pieces where version=$1', [
      c.version,
    ])
    if (rows.length !== sums.size || rows.some((r) => sums.get(`${r.path} ${r.part}`) !== r.sha))
      throw new Refused('放进去的和这里的对不上')
    const bytes = packed.flatMap((f) => f.parts).reduce((n, p) => n + p.length, 0)
    return [
      ...(gone.length ? [`删掉了没在用的 ${gone.join('、')}`] : []),
      `放好了 ${c.version}：${sums.size} 块，压缩后 ${MB(bytes)}`,
      ...unknown,
    ]
  })
}
/** off, or probe with the version to use. */
export const turn = (db: Pool, mode: 'off' | 'probe', version: string | undefined, write: boolean) =>
  run(db, write, async (sql) => {
    const was = await stateOf(sql)
    const to = mode === 'off' ? was.version : (version ?? was.version)
    if (mode !== 'off') {
      const { rows } = await sql.query<{ version: string }>('select version from atelier_sim.versions')
      const have = rows.map((r) => r.version)
      if (!to || !have.includes(to))
        throw new Refused(`要写明用哪一版，库里有：${have.join('、') || '还没有，先跑 sim put'}`)
      const list = `select run,(select json_agg(json_build_object('path',path,'size',size,'sha',sha))
        from atelier_sim.files f where f.version=v.version) as files from atelier_sim.versions v where version=$1`
      const { run, files } = (await sql.query(list, [to])).rows[0]
      if (KNOWN[to] !== sumOf(run, files ?? []))
        throw new Refused(`${to} 的指纹不在 server/sim-store.ts 的 KNOWN 里，或者对不上，网站不会跑它`)
    }
    if (write) await sql.query('update atelier_sim.state set mode=$1,version=$2', [mode, to])
    return [
      `模拟器：${was.mode}${was.version ? ' ' + was.version : ''} -> ${mode}${to ? ' ' + to : ''}，${MODES[mode]}`,
      write ? '拨好了。' : NOT_YET,
    ]
  })
