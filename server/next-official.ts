// The official repository (VampireFlower/CelesteTAS): what each chapter looks like there today and
// how it got there. Kept in the database: commits, dates, names, frame counts and room fingerprints.
// Not kept: the files themselves. They are fetched from GitHub by commit when somebody needs them.
import type { Pool } from 'pg'
import {
  READ,
  fingerprints,
  flat,
  roomOf,
  rooms,
  signature,
  split,
  times,
  type Fingerprint,
  type History,
  type Kind,
  type Reads,
  type Update,
} from '../next/core.js'
import { Problem, check, hash } from './core.js'

export const REPOSITORY = 'VampireFlower/CelesteTAS'
export const CHAPTERS = '1A 1B 1C 2A 2B 2C 3A 3B 3C 4A 4B 4C 5A 5B 5C 6A 6B 6C 7A 7B 7C 8A 8B 8C 9'.split(' ')
const HOUR = 3600e3
const TIMEOUT = 8000

/** The day here, and in `Now`, is for reading the table. The exact time of a commit is in the history. */
export type Step = [day: string, who: string, frames: number, change: number, commit: string]
export type Now = {
  commit: string
  path: string
  reads: string[]
  /** Hash of the file, and of each file it reads. Tells whether two versions are the same text. */
  text: string
  date: string
  who: string
  kind: Kind
  frames: number
  time: string
  sig: string
  /** Room, fingerprint, and where it sits: file, first line after the label, number of lines. */
  rooms: [id: string, hash: string, file: string, line: number, length: number][]
}
export type Official = { now: Now; steps: Step[]; history: History }
export type Commit = { commit: string; path: string; date: string; who: string }
export type Text = { lines: string[]; reads: Reads }

/** Credit goes to the name in the title. The bot that updates files in bulk is nobody. */
export function credit(title: string, author: string) {
  return / from (.+)$/.exec(title)?.[1] ?? (/tracker/.test(author) ? '' : author)
}
/** The files a text asks for with `Read`. */
export const readNames = (lines: string[]) =>
  [...new Set(lines.map((l) => READ.exec(l)?.[1]).filter((n) => n !== undefined))].map((n) => n + '.tas')
/** A file with everything it reads. `get` returns null for a file that is not there. */
export async function gather(path: string, get: (path: string) => Promise<string | null>) {
  const main = await get(path)
  if (main === null) return null
  const folder = path.slice(0, path.lastIndexOf('/') + 1)
  const reads: Reads = {}
  let next = readNames(split(main))
  for (let depth = 0; next.length && depth < 4; depth++) {
    const found = await Promise.all(next.map(async (name) => [name, await get(folder + name)] as const))
    for (const [name, text] of found) if (text !== null) reads[name] = split(text)
    next = [...new Set(found.flatMap(([, text]) => (text ? readNames(split(text)) : [])))].filter(
      (name) => !(name in reads),
    )
  }
  return { lines: split(main), reads } satisfies Text
}
export const textKey = (t: Text) =>
  [
    t.lines,
    ...Object.keys(t.reads)
      .sort()
      .map((k) => t.reads[k]),
  ]
    .map((lines) => hash(lines.join('\n')).slice(0, 12))
    .join('-')

/** The record of a chapter with one more version. */
export function advance(before: Official | null, version: Commit, text: Text): Official {
  const lines = flat(text.lines, text.reads, version.path)
  const found = rooms(lines)
  const all = times(text.lines)
  const kind: Kind = all['文件计时']
    ? '文件计时'
    : all['章节计时']
      ? '章节计时'
      : (before?.now.kind ?? '章节计时')
  const timing = all[kind] ?? null
  // A file saved without its timing line keeps the time it had.
  const shown = timing ?? (before?.now.kind === kind ? before.now : null)
  const history: History = { h: [...(before?.history.h ?? [])], v: [...(before?.history.v ?? [])] }
  const index = new Map(history.h.map((k, i) => [k, i]))
  const list = found.map((r) => {
    const key = r.id + '|' + r.h
    if (!index.has(key)) index.set(key, history.h.push(key) - 1)
    return index.get(key)!
  })
  const key = textKey(text)
  history.v.push([version.date, version.who, timing?.frames ?? null, version.commit, version.path, list, key])
  const steps = before?.now.kind === kind ? [...before.steps] : []
  const previous = steps[steps.length - 1]
  if (timing && timing.frames !== previous?.[2])
    steps.push([
      version.date.slice(0, 10),
      version.who ||
        namesSince(history, previous?.[4]) ||
        (Object.keys(text.reads).length && previous?.[1]) ||
        '',
      timing.frames,
      previous ? timing.frames - previous[2] : 0,
      version.commit,
    ])
  const marks = fingerprints(found)
  return {
    now: {
      commit: version.commit,
      path: version.path,
      reads: Object.keys(text.reads).sort(),
      text: key,
      date: version.date.slice(0, 10),
      who: version.who,
      kind,
      frames: shown?.frames ?? 0,
      time: shown?.time ?? '',
      sig: signature(marks),
      rooms: found.map((r) => [r.id, r.h, r.file, r.line, r.raw.length]),
    },
    steps,
    history,
  }
}
/** A chapter that reads another file gets its timing from a later commit, by the bot: name the people in between. */
function namesSince(history: History, commit?: string) {
  const from = commit ? history.v.findIndex((v) => v[3] === commit) + 1 : history.v.length
  // Reformatting a file saves nothing: only versions that press something else count.
  const played = history.v.filter((v, i) => i >= from && v[5].join() !== history.v[i - 1]?.[5].join())
  return [...new Set(played.map((v) => v[1]))].filter(Boolean).join('、')
}
export const roomsNow = (now: Now): Fingerprint[] => now.rooms.map(([id, h]) => [id, h])
export const roomsAt = (o: Pick<Official, 'history'>, version: number): Fingerprint[] =>
  o.history.v[version][5].map((k) => roomOf(o.history.h[k]))
/** Everything the official file did after one of its versions. */
export function updatesSince(o: Pick<Official, 'history'>, version: number): Update[] {
  const out: Update[] = []
  for (let i = version + 1; i < o.history.v.length; i++) {
    const [date, who, frames, commit, , list] = o.history.v[i]
    const was = new Set(o.history.v[i - 1][5])
    out.push({
      date: moment(date),
      who,
      commit,
      d: frames !== null && o.history.v[i - 1][2] !== null ? frames - o.history.v[i - 1][2]! : 0,
      rooms: list.filter((k) => !was.has(k)).map((k) => roomOf(o.history.h[k])[0]),
    })
  }
  return out
}
/** Which version of the official file a text is, newest first. -1 when it is none of them. */
export const versionOf = (o: Pick<Official, 'history'>, text: string) =>
  o.history.v.findLastIndex((v) => v[6] === text)

/* ---------- GitHub ---------- */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>
const encode = (path: string) => path.split('/').map(encodeURIComponent).join('/')
async function get(fetcher: Fetch, url: string, init: RequestInit = {}) {
  const res = await fetcher(url, {
    ...init,
    headers: { 'User-Agent': 'CelesteTAS-Atelier', ...init.headers },
    signal: AbortSignal.timeout(TIMEOUT),
  })
  if (res.status === 404) return null
  if (!res.ok) throw Error(`GitHub answered ${res.status}`)
  return res
}
/** One official file at one commit. */
export async function officialFile(fetcher: Fetch, commit: string, path: string) {
  const res = await get(fetcher, `https://raw.githubusercontent.com/${REPOSITORY}/${commit}/${encode(path)}`)
  return res ? res.text() : null
}
/** The newest commit. This address has no hourly limit, unlike the API. */
async function head(fetcher: Fetch) {
  const url = `https://github.com/${REPOSITORY}.git/info/refs?service=git-upload-pack`
  const body = await (await get(fetcher, url))?.text()
  const sha = /([0-9a-f]{40}) HEAD/.exec(body ?? '')?.[1]
  if (!sha) throw Error('GitHub did not say what the newest commit is')
  return sha
}
/** GitHub answers in UTC, where an evening in America is already tomorrow. */
const eastern = (iso: string) =>
  new Date(iso).toLocaleString('sv-SE', { timeZone: 'America/New_York' }).replace(' ', 'T')
/** The time of a commit in UTC. Git writes an offset behind it. Without one it comes from `eastern`. */
export function moment(date: string) {
  const short = (at: number) => new Date(at).toISOString().slice(0, 19) + 'Z'
  if (/(Z|[+-]\d\d:\d\d)$/.test(date)) return short(Date.parse(date))
  const behind = (at: number) => at - Date.parse(eastern(short(at)) + 'Z')
  const wall = Date.parse(date + 'Z')
  // Twice, in case the clocks were changed in between.
  return short(wall + behind(wall + behind(wall)))
}
/** Commits that touched a file, newest first: from the API, or from the page feed when that is used up. */
async function commitsOf(fetcher: Fetch, path: string, at: string): Promise<Commit[]> {
  try {
    const url = `https://api.github.com/repos/${REPOSITORY}/commits?per_page=100&sha=${at}&path=${encodeURIComponent(path)}`
    const res = await get(fetcher, url, { headers: { Accept: 'application/vnd.github+json' } })
    const list = (await res!.json()) as {
      sha: string
      commit: { message: string; author: { name: string }; committer: { date: string } }
    }[]
    return list.map(({ sha, commit: { message, author, committer } }) => ({
      commit: sha,
      path,
      date: eastern(committer.date),
      who: credit(message.split('\n')[0], author.name),
    }))
  } catch {
    const res = await get(fetcher, `https://github.com/${REPOSITORY}/commits/${at}/${encode(path)}.atom`)
    const text = (s = '') =>
      s
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&')
        .trim()
    return [...((await res?.text()) ?? '').matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
      commit: /Commit\/([0-9a-f]{40})/.exec(e)?.[1] ?? '',
      path,
      date: eastern(/<updated>(.+?)<\/updated>/.exec(e)?.[1] ?? ''),
      who: credit(text(/<title>([\s\S]*?)<\/title>/.exec(e)?.[1]), text(/<name>(.*?)<\/name>/.exec(e)?.[1])),
    }))
  }
}

/** What changed in one chapter up to a commit, or null when nothing did. */
export async function catchUp(fetcher: Fetch, chapter: string, before: Official, at: string) {
  const path = chapter + '.tas'
  const now = await gather(path, (p) => officialFile(fetcher, at, p))
  if (!now) throw Error(`${path} is gone from the official repository`)
  if (textKey(now) === before.now.text) return null
  const files = [...new Set([path, ...Object.keys(now.reads), ...before.now.reads])]
  const known = new Set(before.history.v.map((v) => v[3]))
  const fresh = new Map<string, Commit>()
  for (const list of await Promise.all(files.map((f) => commitsOf(fetcher, f, at))))
    for (const c of list) {
      if (known.has(c.commit)) break
      if (c.commit) fresh.set(c.commit, { ...c, path })
    }
  let record = before
  for (const c of [...fresh.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date))) {
    const text = await gather(path, (p) => officialFile(fetcher, c.commit, p))
    if (text) record = advance(record, c, text)
  }
  // Whatever the list of commits says, what the site calls the official version is the file of today.
  if (record.now.text !== textKey(now))
    record = advance(record, { commit: at, path, date: eastern(new Date().toISOString()), who: '' }, now)
  return record
}

/* ---------- once an hour, when somebody opens the site ---------- */
export type State = { rev: number; checked: string | null; head: string | null; error: string | null }
/** Looks at GitHub if the last look is an hour old. Returns whether anything on the site changed. */
export async function checkOfficial(pool: Pool, fetcher: Fetch = fetch) {
  const turn = (
    await pool.query(
      `update atelier_next.state set tried=now()
       where (checked is null or checked<now()-$1*interval '1 ms') and (tried is null or tried<now()-interval '5 minutes')
       returning head`,
      [HOUR],
    )
  ).rows[0] as { head: string | null } | undefined
  if (!turn) return false
  try {
    const at = await head(fetcher)
    const changed: [string, Official][] = []
    let failed: unknown
    if (at !== turn.head) {
      const rows = (await pool.query('select chapter,now,steps,history from atelier_next.official')).rows
      await Promise.all(
        (rows as (Official & { chapter: string })[]).map(async ({ chapter, ...before }) => {
          try {
            const after = await catchUp(fetcher, chapter, before, at)
            if (after) changed.push([chapter, after])
          } catch (e) {
            failed = e // One chapter that cannot be read does not hold up the others.
          }
        }),
      )
    }
    const db = await pool.connect()
    try {
      await db.query('begin')
      for (const [chapter, o] of changed) await saveOfficial(db, chapter, o)
      await db.query('update atelier_next.state set rev=rev+$1', [changed.length ? 1 : 0])
      if (!failed) await db.query('update atelier_next.state set checked=now(),head=$1,error=null', [at])
      await db.query('commit')
    } catch (e) {
      await db.query('rollback')
      throw e
    } finally {
      db.release()
    }
    if (failed) throw failed
    return changed.length > 0
  } catch (e) {
    // The page keeps saying when the last good look was. The next visitor tries again.
    await pool.query('update atelier_next.state set error=$1', [
      String((e as Error).message ?? e).slice(0, 300),
    ])
    return false
  }
}
export async function saveOfficial(
  db: { query: (sql: string, values: unknown[]) => Promise<unknown> },
  chapter: string,
  o: Official,
) {
  check(CHAPTERS.includes(chapter), 'UNKNOWN_CHAPTER')
  await db.query(
    `insert into atelier_next.official(chapter,now,steps,history) values ($1,$2,$3,$4)
     on conflict(chapter) do update set now=excluded.now,steps=excluded.steps,history=excluded.history`,
    [chapter, JSON.stringify(o.now), JSON.stringify(o.steps), JSON.stringify(o.history)],
  )
}
/** A chapter's official text at a commit the site knows. Any other address is refused. */
export async function officialText(fetcher: Fetch, o: Pick<Official, 'history'>, commit: string) {
  const version = o.history.v.find((v) => v[3] === commit)
  check(version, 'NOT_FOUND', 404)
  const text = await gather(version[4], (p) => officialFile(fetcher, commit, p)).catch(() => {
    throw new Problem('GITHUB_UNAVAILABLE', 502)
  })
  check(text, 'NOT_FOUND', 404)
  return { path: version[4], ...text }
}
