// The database the public site uses. Its password stays with the site: this computer gets an account of
// its own, which can read the old tables and write only the new ones. What visitors sent in it can read
// and move along, no more. Before a write all of it is copied here and the copy is restored once, to know
// that it works.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import pg from 'pg'
import { DB, pool, tables, type Table } from '../server/store.js'
import { backup, restore } from './bundle.js'
import { Refused } from './next-build.js'
import { hasDesk } from './next-desk.js'
import { local, migrate } from './local.js'

const ACCOUNT = 'atelier_sync'
const beside = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
/** `host` is filled in once one has answered. */
type Online = { ref: string; region: string; password: string; host?: string }

/** What PostgreSQL keeps instead of a password. This is what gets pasted, never the password. */
export function verifier(password: string, salt = randomBytes(16), rounds = 4096) {
  const salted = pbkdf2Sync(password, salt, rounds, 32, 'sha256')
  const sign = (text: string) => createHmac('sha256', salted).update(text).digest()
  const stored = createHash('sha256').update(sign('Client Key')).digest('base64')
  const server = sign('Server Key').toString('base64')
  return `SCRAM-SHA-256$${rounds}:${salt.toString('base64')}$${stored}:${server}`
}

export const accountSql = (
  password: string,
) => `-- For Supabase: SQL Editor, paste, Run. Running it again does no harm.
-- 1. The new tables. Nothing in schema atelier is changed.
${beside('../migrations/002-next.sql').trim()}

-- 2. An account that reads the old tables and writes only the new ones. The old tables have row security
--    on and no policy, so without bypassrls it would see them empty.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='${ACCOUNT}') then create role ${ACCOUNT}; end if;
end $$;
alter role ${ACCOUNT} with login bypassrls connection limit 10 password '${verifier(password)}';
grant usage on schema atelier, atelier_next to ${ACCOUNT};
grant select on all tables in schema atelier to ${ACCOUNT};
grant select, insert, update, delete on all tables in schema atelier_next to ${ACCOUNT};

-- 3. What visitors send in. This comes after the account, because it also says what that may do here.
${beside('../migrations/003-desk.sql').trim()}

-- 4. The simulator, for the same reason.
${beside('../migrations/005-sim.sql').trim()}

-- 5. What came of it. old_tables is 16 and can_write_old is 0.
select count(*) filter (where schemaname='atelier') as old_tables,
  count(*) filter (where schemaname='atelier' and
    has_table_privilege('${ACCOUNT}', schemaname||'.'||tablename, 'insert,update,delete,truncate')) as can_write_old,
  count(*) filter (where schemaname='atelier_next') as new_tables
from pg_tables where schemaname in ('atelier','atelier_next');
`

/** Makes up a password, keeps it on this computer, and writes the SQL that lets it in. Asked again it
 *  keeps the password, unless `renew` says that the old one is no longer secret. */
export function account(folder: string, ref: string, region: string, renew = false) {
  if (!/^[a-z]{20}$/.test(ref) || !/^[a-z]+-[a-z]+-\d$/.test(region))
    throw new Refused('要写明 Supabase 的项目编号和地区，比如 account abcdefghijklmnopqrst eu-west-1')
  mkdirSync(folder, { recursive: true })
  const secret = join(folder, 'online.json')
  const had = existsSync(secret) ? (JSON.parse(readFileSync(secret, 'utf8')) as Online) : undefined
  const same = had?.ref === ref ? had : undefined
  const password = same && !renew ? same.password : randomBytes(24).toString('hex')
  writeFileSync(secret, JSON.stringify({ ...same, ref, region, password }), { mode: 0o600 })
  const file = join(folder, 'account.sql')
  const sql = accountSql(password)
  writeFileSync(file, sql)
  return { sql, file, secret }
}

/** Connects as that account. The project's own host has no IPv4 address, its poolers do. */
export async function online(folder: string) {
  if (process.env.DATABASE_URL) {
    const db = pool(process.env.DATABASE_URL)
    return { db, where: `线上库（${new URL(process.env.DATABASE_URL).hostname}）` }
  }
  const at = join(folder, 'online.json')
  if (!existsSync(at)) throw new Refused('这台电脑还没有线上库的账号。先跑 npm run next -- account')
  const to = JSON.parse(readFileSync(at, 'utf8')) as Online
  const hosts = to.host
    ? [to.host]
    : ['aws-1', 'aws-0'].map((cluster) => `${cluster}-${to.region}.pooler.supabase.com`)
  let last = ''
  for (const host of hosts) {
    const db = new pg.Pool({
      host,
      port: 5432,
      user: `${ACCOUNT}.${to.ref}`,
      password: to.password,
      database: 'postgres',
      ssl: { ca: beside('supabase-ca.crt') },
      max: 4,
      connectionTimeoutMillis: 10000,
      allowExitOnIdle: true,
    })
    db.on('error', () => {})
    try {
      await db.query('select 1')
      if (!to.host) writeFileSync(at, JSON.stringify({ ...to, host }), { mode: 0o600 })
      return { db, where: `线上库（${host}）` }
    } catch (e) {
      await db.end()
      last = e instanceof Error ? e.message : String(e)
      if (/password authentication/i.test(last)) break
    }
  }
  throw new Refused(`连不上线上库：${last}。account.sql 贴进 Supabase 跑过了吗？`)
}

/** A new database by its connection string. On the way to one that is not on this computer all of it is
 *  encrypted: a backup has real accounts in it. */
export function byUrl(url = '') {
  if (!URL.canParse(url)) throw new Refused('先把新库的连接串放进环境变量 DATABASE_URL')
  const { username, host, hostname } = new URL(url)
  const db = new pg.Pool({
    connectionString: url,
    ssl: !['127.0.0.1', 'localhost'].includes(hostname) && { ca: beside('supabase-ca.crt') },
    max: 4,
    connectionTimeoutMillis: 10000,
    allowExitOnIdle: true,
  })
  db.on('error', () => {})
  return { db, where: `${username}@${host}` }
}

const NAMES: Partial<Record<Table, string>> = {
  candidates: '改法',
  opportunities: '机会',
  baselines: '底稿',
  projects: '章节',
  reviews: '评价',
  activities: '动态',
  imports: '导入记录',
  events: '操作记录',
  accounts: '账号',
  agents: '代理',
  blobs: '底稿原文',
}
/** Every row of a backup, in an order of its own. */
const lines = (dir: string) =>
  Object.fromEntries(
    readdirSync(dir)
      .filter((f) => f.endsWith('.jsonl.gz'))
      .map((f) => [
        f,
        gunzipSync(readFileSync(join(dir, f)))
          .toString()
          .split('\n')
          .filter(Boolean)
          .sort(),
      ]),
  )

/** The tables of the new site, each before the ones that point to it, and those with what visitors sent in.
 *  Each part has a folder in the backup, and its schema is called after it. */
const NEW = {
  next: {
    state: '状态',
    official: '官方历史',
    chapters: '各章',
    entries: '优化点',
    files: '.tas 文件',
    tracks: '路线',
    track_rooms: '路线，按房间',
    maps: '房间图',
    syncs: '同步记录',
  } as Record<string, string>,
  desk: { state: '总开关', submissions: '交来的东西' } as Record<string, string>,
}
type Part = keyof typeof NEW
const fileOf = (dir: string, part: Part, table: string) => join(dir, part, table + '.jsonl.gz')
/** Every row of a new table, the way the database writes it as JSON. */
async function rowsOf(sql: pg.PoolClient, part: Part, table: string): Promise<string[]> {
  await sql.query("set local timezone='UTC'")
  const { rows } = await sql.query(`select row_to_json(t)::text as line from atelier_${part}.${table} t`)
  return rows.map((r) => r.line).sort()
}
const saved = (dir: string, part: Part, table: string) =>
  gunzipSync(readFileSync(fileOf(dir, part, table)))
    .toString()
    .split('\n')
    .filter(Boolean)

/** Makes the tables of one part what they were in that backup. The other part is not touched. */
export async function putBack(db: pg.Pool, dir: string, part: Part = 'next', isNew = false) {
  const all = Object.keys(NEW[part]).map((table) => ({ table, rows: saved(dir, part, table) }))
  const sql = await db.connect()
  try {
    await sql.query('begin')
    const { rev } = (await sql.query('select rev from atelier_next.state for update')).rows[0]
    for (const { table } of [...all].reverse()) await sql.query(`delete from atelier_${part}.${table}`)
    for (const { table, rows } of all)
      for (let i = 0; i < rows.length; i += 500)
        await sql.query(
          `insert into atelier_${part}.${table} overriding system value
           select * from json_populate_recordset(null::atelier_${part}.${table},$1::json)`,
          [`[${rows.slice(i, i + 500).join(',')}]`],
        )
    // The records of the syncs are numbered by a counter, and a new database starts again at 1. The public
    // one gave out these numbers itself, so its counter is ahead, and the account may not move it.
    if (part === 'next')
      await sql.query(`select setval(c::regclass,(select coalesce(max(id),0)+1 from atelier_next.syncs),false)
        from pg_get_serial_sequence('atelier_next.syncs','id') c where has_sequence_privilege(c,'update')`)
    // The number of a state is never used twice: pages are kept under it.
    if (!isNew && (rev || part === 'desk'))
      await sql.query('update atelier_next.state set rev=greatest(rev,$1::int)+1', [rev])
    await sql.query('commit')
  } catch (e) {
    await sql.query('rollback')
    throw e
  } finally {
    sql.release()
  }
  return all.map(({ table, rows }) => `  ${NEW[part][table]}：${rows.length}`)
}

/** Makes a new, empty database what the public one was: the old tables, the new ones, and what visitors
 *  sent in. Every backup is tried with this. */
export async function fill(db: pg.Pool, dir: string) {
  // The migrations fill these two by themselves.
  const { rows: there } = await db.query(`select schemaname||'.'||tablename as t from pg_tables
    where schemaname in ('atelier','atelier_next','atelier_desk') and tablename not in ('state','projects')`)
  for (const { t } of there)
    if ((await db.query(`select from ${t} limit 1`)).rowCount)
      throw new Refused('这个库里已经有东西，没有动它。要换成一个全新的空库')
  const all = new DB(db)
  await migrate(all)
  await all.tx(true, (d) => restore(d, dir))
  const said: string[] = []
  // A backup from before visitors could send anything has no folder for that.
  for (const part of ['next', 'desk'] as const)
    if (existsSync(join(dir, part))) said.push(...(await putBack(db, dir, part, true)))
  return said
}

/** Copies the tables to a new folder here, restores the copy into an empty database and compares. */
export async function keep(db: pg.Pool, folder: string, say: (s: string) => void, port = 55683) {
  mkdirSync(folder, { recursive: true })
  const dir = join(folder, new Date().toLocaleString('sv-SE').replace(/[-:]/g, '').replace(' ', '-'))
  const count = async (sql: pg.PoolClient, schema: string, names: string[]) => {
    const each = names.map((t) => `select '${t}' as t,count(*)::int as n from ${schema}.${t}`)
    return (await sql.query(each.join(' union all '))).rows
  }
  const [there, fresh] = await new DB(db).tx(false, async (d, sql) => {
    backup(d, dir)
    const fresh: [part: Part, tables: { t: string; n: number }[]][] = []
    for (const part of ['next', ...((await hasDesk(sql)) ? ['desk'] : [])] as Part[]) {
      const names = Object.keys(NEW[part])
      mkdirSync(join(dir, part))
      for (const table of names) {
        const rows = await rowsOf(sql, part, table)
        writeFileSync(fileOf(dir, part, table), gzipSync(rows.join('\n')), { mode: 0o600 })
      }
      fresh.push([part, await count(sql, 'atelier_' + part, names)])
    }
    return [(await count(sql, 'atelier', [...tables])) as { t: Table; n: number }[], fresh] as const
  })
  say(`备份好了：${dir}`)
  const again = dir + '-restored'
  const env = await local(port)
  try {
    await fill(env.db.pool, dir)
    // Read it back from the database, not from what restore had in memory.
    await new DB(env.db.pool).tx(false, (d) => backup(d, again))
    const [kept, back] = [lines(dir), lines(again)]
    const wrong: string[] = []
    for (const { t, n } of there) {
      if (t === 'tokens') continue
      const [a, b] = [kept[t + '.jsonl.gz'], back[t + '.jsonl.gz']]
      const same = a.length === n && a.join('\n') === b.join('\n')
      if (!same) wrong.push(t)
      say(`  ${same ? '✓' : '✗'} ${NAMES[t] ?? t}：线上 ${n}，备份 ${a.length}，恢复后 ${b.length}`)
    }
    say('新表：')
    for (const [part, names] of fresh) {
      await env.db.tx(false, async (_, sql) => {
        for (const { t, n } of names) {
          const [a, b] = [saved(dir, part, t), await rowsOf(sql, part, t)]
          const same = a.length === n && a.join('\n') === b.join('\n')
          if (!same) wrong.push(`atelier_${part}.${t}`)
          say(`  ${same ? '✓' : '✗'} ${NEW[part][t]}：线上 ${n}，备份 ${a.length}，恢复后 ${b.length}`)
        }
      })
    }
    if (fresh.length < 2) say('  线上还没有交稿的表，跳过。')
    if (wrong.length) throw new Refused(`恢复出来的和线上的对不上：${wrong.join('、')}`)
  } finally {
    await env.stop()
    rmSync(again, { recursive: true, force: true })
  }
  say('在这台电脑的空库里恢复过一次，逐行都一样。')
  say('登录凭证、限流计数、请求和报错记录不在里面，它们会自己过期。')
  say('备份里有真实用户的编号和没公开的稿件，别发给别人，也别放进仓库。')
  return dir
}
