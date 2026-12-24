// Read-only API of the new site (/next). It has its own tables and reads only the rows it needs;
// the old tables, and the store that loads all of them, are not involved.
import type { Context, Hono } from 'hono'
import type { Pool } from 'pg'
import { gunzipSync } from 'node:zlib'
import type { ChapterPage, HistoryPage, Index, TextPage, Updates } from '../next/api.js'
import { split, type Reads } from '../next/core.js'
import { check } from './core.js'
import {
  CHAPTERS,
  checkOfficial,
  moment,
  officialText,
  readNames,
  roomsNow,
  updatesSince,
  versionOf,
  type Fetch,
  type Official,
} from './next-official.js'
import type { Brief, Chapter, Detail, Log } from './next-data.js'
import { GITHUB, chapterView, head, page, type Times, type Today, type Track } from './next-view.js'

const DAY = 86400e3
const ABOUT =
  '《蔚蓝》TAS 优化点：做成的改动和线索。每条的完整内容在它的 json 网址。' +
  'status：verified 实机验过，unverified 做成但还没过实机，lead 线索。' +
  'official.state：unchanged 官方版这几间没变，base_changed 底稿变了，already_has_it 官方已有' +
  '（same_find：按键不同，但核过是同样的几帧）。' +
  'chapters 里 state：faster_than_official 收录版比官方版快，leads_only 只有线索，nothing_yet 都没有；' +
  'fastest 是目前最快的一份，from 是 official 时，date 和 by 是计时上一次变了的时间和人，' +
  '是 atelier 时，date 是传到这里的时间；' +
  'game_check 是实机验证结果：pass 从头跑到尾、计时对得上，fail 跑过没对上，unknown 还没跑或者判不了。' +
  '每条 json 的 compare 里，每个版本的原文在 text/<章>/<text>.json，这间房的逐帧路线在 routes/<route>.json。' +
  '每一批传了什么在 updates.json。时间都是 UTC。'

type State = { rev: number; checked: Date | null; head: string | null }
type Rows = { entries: Brief[]; chapters: Map<string, Chapter>; today: Map<string, Today>; at: Times }

export function nextRoutes(app: Hono, pool: Pool, origin: string, github: Fetch = fetch) {
  const rows = async <T>(sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows as T[]

  /* ---------- what every answer needs, kept in memory until something changes ---------- */
  let kept: { rev: number; rows: Promise<Rows>; history: Map<string, Promise<Official>> } | undefined
  async function load(): Promise<Rows> {
    const [entries, chapters, official, commits, uploads] = await Promise.all([
      rows<{ brief: Brief }>('select brief from atelier_next.entries'),
      rows<{ d: Chapter }>('select d from atelier_next.chapters'),
      rows<{ chapter: string; now: Omit<Today, 'last'>; last: Today['last'] }>(
        'select chapter,now,steps->-1 as last from atelier_next.official',
      ),
      rows<{ sha: string; date: string }>(
        "select v->>3 as sha,v->>0 as date from atelier_next.official,jsonb_array_elements(history->'v') v",
      ),
      rows<{ what: string; time: Date }>(
        `select what,max(time) as time from atelier_next.syncs,
           jsonb_array_elements_text((d->'entries'->'add')||(d->'files')) what
         group by what`,
      ),
    ])
    const order = (e: Brief) => CHAPTERS.indexOf(e.chapter) * 1e6 + e.order
    const made = new Map(commits.map((r) => [r.sha, r.date]))
    const came = new Map(uploads.map((r) => [r.what, r.time]))
    return {
      entries: entries.map((r) => r.brief).sort((a, b) => order(a) - order(b)),
      chapters: new Map(chapters.map((r) => [r.d.id, r.d])),
      today: new Map(official.map((r) => [r.chapter, { ...r.now, last: r.last }])),
      at: {
        commit: (sha) => moment(made.get(sha)!),
        upload: (what) => moment(came.get(what)!.toISOString()),
      },
    }
  }
  async function site() {
    const [state] = await rows<State>('select rev,checked,head from atelier_next.state')
    if (kept?.rev !== state.rev) kept = { rev: state.rev, rows: load(), history: new Map() }
    const mine = kept!
    const all = await mine.rows.catch((e) => {
      if (kept === mine) kept = undefined
      throw e
    })
    check(state.checked && all.chapters.size, 'NOT_READY', 503)
    const history = (chapter: string) => {
      let found = mine.history.get(chapter)
      if (!found) {
        const sql = 'select now,steps,history from atelier_next.official where chapter=$1'
        found = rows<Official>(sql, [chapter]).then((r) => r[0])
        found.catch(() => mine.history.delete(chapter))
        mine.history.set(chapter, found)
      }
      return found
    }
    const view = (id: string) =>
      chapterView(
        origin,
        all.chapters.get(id)!,
        all.today.get(id)!,
        all.entries.filter((e) => e.chapter === id),
        all.at,
      )
    return { ...all, rev: state.rev, checked: state.checked, head: state.head, history, view }
  }
  const tracksOf = async (chapter: string): Promise<Track[]> =>
    (
      await rows<{ sha: string; d: Omit<Track, 'sha'> }>(
        'select sha,d from atelier_next.tracks where chapter=$1',
        [chapter],
      )
    ).map((r) => ({ sha: r.sha, ...r.d }))

  /** With `rev` in the address the page knows what it asks for, so the answer may be kept. */
  function keep(c: Context, rev: number) {
    const asked = c.req.query('rev')
    const fresh = asked ? 'no-store' : 'public, max-age=0, s-maxage=30'
    c.header('Cache-Control', asked === String(rev) ? 'public, max-age=300, s-maxage=86400' : fresh)
  }
  /** For addresses that hold a hash or a commit: what they lead to never changes. */
  const forever = (c: Context) =>
    c.header('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable')
  const chapterId = (s: string) => {
    const id = s.replace(/\.json$/, '').toUpperCase()
    check(CHAPTERS.includes(id), 'NOT_FOUND', 404)
    return id
  }

  app.use('/api/next/*', async (c, next) => {
    c.header('Link', undefined) // the one other pages send leads to the instructions of the old site
    c.header('X-Robots-Tag', 'noindex')
    await next()
  })
  app.get('/api/next/index.json', async (c) => {
    // The page takes what is here and looks at GitHub afterwards. Anyone else gets a fresh answer.
    if (!c.req.query('quick')) await checkOfficial(pool, github)
    const s = await site()
    const routed = new Set(
      (await rows<{ chapter: string }>('select distinct chapter from atelier_next.tracks')).map(
        (r) => r.chapter,
      ),
    )
    keep(c, s.rev)
    return c.json({
      about: ABOUT,
      rev: s.rev,
      official_repo: GITHUB,
      official_checked: s.checked.toISOString(),
      official_commit: s.head ?? '',
      maybe_outdated: Date.now() - s.checked.getTime() > DAY,
      chapters: Object.fromEntries(CHAPTERS.map((id) => [id, s.view(id)])),
      count: s.entries.length,
      entries: await Promise.all(
        s.entries.map((e) =>
          head(origin, e, s.today.get(e.chapter)!, () => s.history(e.chapter), routed.has(e.chapter), s.at),
        ),
      ),
    } satisfies Index)
  })
  app.post('/api/next/check', async (c) => {
    const changed = await checkOfficial(pool, github)
    const { rev, checked } = await site()
    return c.json({ changed, rev, checked: checked.toISOString() })
  })
  app.get('/api/next/chapters/:chapter', async (c) => {
    const id = chapterId(c.req.param('chapter'))
    const s = await site()
    const [o, tracks] = await Promise.all([s.history(id), tracksOf(id)])
    const view = s.view(id)
    const base = view.behind ? versionOf(o, s.chapters.get(id)!.ours[0].base.text) : -1
    const drawn = tracks.find((t) => t.sha === o.now.text.split('-')[0])
    keep(c, s.rev)
    return c.json({
      id,
      ...view,
      updates: base < 0 ? [] : updatesSince(o, base).filter((u) => u.d || u.rooms.length),
      steps: o.steps.map(([, by, frames, change, commit]) => ({
        date: s.at.commit(commit),
        by,
        frames,
        change,
        commit,
      })),
      rooms_without_route: drawn?.without ?? null,
    } satisfies ChapterPage)
  })
  /** For comparing a file: every version it could have been made from, and what is already here. */
  app.get('/api/next/history/:chapter', async (c) => {
    const id = chapterId(c.req.param('chapter'))
    const s = await site()
    const { now, history } = await s.history(id)
    keep(c, s.rev)
    return c.json({
      id,
      now: {
        commit: now.commit,
        date: s.at.commit(now.commit),
        kind: now.kind,
        frames: now.frames,
        time: now.time,
      },
      history: { h: history.h, v: history.v.map(([date, ...rest]) => [moment(date), ...rest]) },
      commands: [...new Set([...s.chapters.values()].flatMap((x) => x.commands))].sort(),
      ours: s.chapters.get(id)!.ours[0]?.rooms ?? [],
      entries: s.entries
        .filter((e) => e.chapter === id && e.after)
        .map((e) => ({ id: e.id, before: e.before, after: e.after! })),
    } satisfies HistoryPage)
  })
  /** What was uploaded, batch by batch, the newest first. */
  app.get('/api/next/updates.json', async (c) => {
    const { rev } = await site()
    const told = await rows<{ time: Date; log: Log }>(
      "select time,d->'log' as log from atelier_next.syncs where d ? 'log' order by id desc",
    )
    keep(c, rev)
    return c.json({
      rev,
      batches: told.map(({ time, log }) => ({ at: moment(time.toISOString()), ...log })),
    } satisfies Updates)
  })
  app.get('/api/next/rooms.json', async (c) => {
    const { rev, today } = await site()
    keep(c, rev)
    return c.json({ chapters: CHAPTERS.map((id) => ({ id, rooms: roomsNow(today.get(id)!) })) })
  })
  /** A chapter file as lines: the official one by commit, from GitHub, or ours by its SHA-256. */
  app.get('/api/next/text/:chapter/:version{[0-9a-f]+\\.json}', async (c) => {
    const id = chapterId(c.req.param('chapter'))
    const version = c.req.param('version').slice(0, -5)
    const { chapters, history } = await site()
    if (version.length === 40) {
      const text = await officialText(github, await history(id), version)
      forever(c)
      return c.json(text satisfies TextPage)
    }
    const [file] = await rows<{ name: string; body: Buffer }>(
      'select name,body from atelier_next.files where left(sha,12)=$1 and chapter=$2',
      [version, id],
    )
    check(file, 'NOT_FOUND', 404)
    const lines = split(file.body.toString())
    let reads: Reads = {}
    if (readNames(lines).length) {
      // What it still reads is the official file, as it was in the version this one was made on.
      const [entry] = await rows<{ commit: string }>(
        `select brief->'base'->>'commit' as commit from atelier_next.entries
         where chapter=$1 and left(d->'download'->>'sha',12)=$2 limit 1`,
        [id, version],
      )
      const ours = chapters.get(id)!.ours.find((v) => v.sha.startsWith(version))
      const commit = ours?.base.commit ?? entry?.commit
      check(commit, 'NOT_FOUND', 404)
      reads = (await officialText(github, await history(id), commit)).reads
    }
    forever(c)
    return c.json({ path: file.name, lines, reads } satisfies TextPage)
  })
  app.get('/api/next/files/:sha{[0-9a-f]{12}}/:name', async (c) => {
    const [file] = await rows<{ sha: string; name: string; body: Buffer }>(
      'select sha,name,body from atelier_next.files where left(sha,12)=$1',
      [c.req.param('sha')],
    )
    check(file, 'NOT_FOUND', 404)
    forever(c)
    c.header('Content-Type', 'text/plain; charset=utf-8')
    c.header('Content-Disposition', `attachment; filename="${file.name.replace(/[^\w .-]/g, '_')}"`)
    c.header('X-SHA256', file.sha)
    return c.body(new Uint8Array(file.body))
  })
  const piece = async (c: Context, sql: string, values: unknown[]) => {
    const [found] = await rows<{ body: Buffer }>(sql, values)
    check(found, 'NOT_FOUND', 404)
    forever(c)
    c.header('Content-Type', 'application/json; charset=utf-8')
    return c.body(gunzipSync(found.body).toString())
  }
  app.get('/api/next/routes/:sha{[0-9a-f]{12}}/:n{[0-9]{1,4}\\.json}', (c) =>
    piece(c, 'select body from atelier_next.track_rooms where sha=$1 and n=$2', [
      c.req.param('sha'),
      parseInt(c.req.param('n')),
    ]),
  )
  app.get('/api/next/maps/:sha{[0-9a-f]{12}\\.json}', (c) =>
    piece(c, 'select body from atelier_next.maps where sha=$1 limit 1', [c.req.param('sha').slice(0, 12)]),
  )
  app.get('/api/next/:id{[0-9][a-z0-9-]*\\.json}', async (c) => {
    const id = c.req.param('id').slice(0, -5)
    const s = await site()
    const [row] = await rows<{ brief: Brief; d: Detail }>(
      'select brief,d from atelier_next.entries where id=$1',
      [id],
    )
    check(row, 'NOT_FOUND', 404)
    const e = { ...row.brief, ...row.d }
    const [o, tracks, maps] = await Promise.all([
      s.history(e.chapter),
      tracksOf(e.chapter),
      rows<{ room: string; sha: string }>('select room,sha from atelier_next.maps where chapter=$1', [
        e.chapter,
      ]),
    ])
    const top = await head(origin, e, o.now, async () => o, tracks.length > 0, s.at)
    const others =
      e.status === 'lead'
        ? []
        : s.entries.filter((x) => x.id !== id && x.chapter === e.chapter && x.status !== 'lead')
    const [ours] = s.chapters.get(e.chapter)!.ours
    keep(c, s.rev)
    return c.json(page(origin, top, e, o, ours, tracks, new Map(maps.map((m) => [m.room, m.sha])), others))
  })
}
