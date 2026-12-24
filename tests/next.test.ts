import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChapterPage, HistoryPage, Index, Page, Piece, RoomMap, TextPage } from '../next/api.js'
import { flat, frames, split } from '../next/core.js'
import { fromText } from '../next/keys.js'
import { unpack } from '../next/route.js'
import { Refused, build, type Extra } from '../scripts/next-build.js'
import { describe, load, plan, total, write } from '../scripts/next-sync.js'
import { seed, users } from '../scripts/fixtures.js'
import { local, migrate } from '../scripts/local.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { CHAPTERS, checkOfficial } from '../server/next-official.js'
import { EXTRA, ROOMS, at, change, folder, world, type Mine } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const firstLine = (chapter: string, room: number) => ROOMS[chapter][room][1][0]
const keys = (line: string) => line.split(/,(.*)/)[1]
/** The same keys, some frames shorter. */
const shorter = (line: string, by: number) => [`${parseInt(line) - by},${keys(line)}`]

test('the new site: sync, pages and the official repository', async (t) => {
  const repo = world()
  const env = await local(55691)
  t.after(() => env.stop())
  const db = env.db.pool
  await env.db.tx(true, seed)
  const origin = 'http://localhost:5175'
  const app = makeApp(env.db, origin, users, repo.fetch)
  const call = (path: string, init?: RequestInit) => app.request('/api/next/' + path, init)
  const get = async <T>(path: string) => {
    const res = await call(path)
    eq(res.status, 200, path)
    return (await res.json()) as T
  }
  /** Everything in the old tables, as one number. */
  const oldTables = async () => {
    const names = await db.query("select tablename as t from pg_tables where schemaname='atelier' order by 1")
    eq(names.rows.length, 16)
    const sums = await Promise.all(
      names.rows.map(({ t }) =>
        db.query(
          `select coalesce(md5(string_agg(x::text,'' order by x::text)),'') as sum from atelier.${t} x`,
        ),
      ),
    )
    return sums.map((r) => r.rows[0].sum).join()
  }
  const untouched = await oldTables()

  /* ---------- a folder with four changes in three chapters ---------- */
  const two = repo.at(repo.head, '2B.tas')!
  const five = repo.at(repo.head, '5S.tas')!
  const [a, b, c] = [0, 1, 2].map((i) => firstLine('2B', i))
  const inA: [string, string[]] = [a, shorter(a, 1)]
  const inB: [string, string[]] = [b, shorter(b, 2)]
  const inC: [string, string[]] = [c, ['1,D', ...shorter(c, 2)]]
  const openFive = repo.at(repo.head, '5A.tas')!.replace('Read,5S,Start,End\n', five)
  const s1 = split(five)[2].trim()
  const mine: Mine[] = [
    {
      chapter: '2B',
      text: change(two, [inA, inB, inC], 4),
      changes: [
        { room: 'r-01', frames: 1, single: 'single/2B_r-01_1f.tas', text: change(two, [inA], 1) },
        { room: 'r-02', frames: 2, single: 'single/2B_r-02_2f.tas', text: change(two, [inB], 2) },
        { room: 'r-03', frames: 1, by: '乙' },
      ],
    },
    {
      chapter: '5A',
      text: change(openFive, [[s1, shorter(s1, 1)]], 1),
      changes: [{ room: 's-01', frames: 1 }],
    },
  ]
  const words = [
    '-3f 2B 0:01.000(1) -> 0:01.000(1)',
    '-1f [r-01]: 早 1 帧起跳',
    '-2f [r-02，3 旗]: 少等 2 帧',
    '-1f 5A 0:01.000(1) -> 0:01.000(1)',
  ]
  const extra: Extra = {
    ...EXTRA,
    texts: {
      '2b-r-03': { how: '早 1 帧落地。' },
      '5a-s-01': { how: '早 1 帧起步', detail: '在被引用的文件里。' },
    },
    notes: { '2b-r-03': { alone: null, checked_with: ['2b-r-01'] } },
    leads: [
      {
        id: '3a-r-02-lead',
        chapter: '3A',
        rooms: ['r-02'],
        frames: 1,
        how: '人再高一点就接得上',
        by: ['Player A with Model X'],
        date: '2030-01-04',
        gap: '高度差 0.5 像素',
        gap_size: 0.5,
        tried: ['小改了一遍，没有。'],
        sure: '编的。',
        at: repo.commits[0].sha,
      },
    ],
  }
  const dir = mkdtempSync(join(tmpdir(), 'atelier-next-'))
  await folder(dir, repo, mine, words, ['2B', '5A'])
  const seeds = await repo.record()
  const sync = async (more: Partial<Extra> = {}, remove = false) => {
    const have = await load(db)
    const official = Object.fromEntries(
      CHAPTERS.map((id) => [id, have.official.get(id) ?? seeds.chapters[id]]),
    )
    const known = { entries: [...have.entries.values()], tracks: have.tracks }
    const rows = await build(dir, { ...extra, ...more }, official, known, repo.textAt)
    const p = plan(
      rows,
      have,
      CHAPTERS.filter((id) => !have.official.has(id)),
    )
    return {
      p,
      n: total(p, remove),
      lines: describe(p, rows, have),
      go: () => write(db, p, rows, seeds, remove),
    }
  }

  await t.test('nothing to show before the first sync', async () => {
    eq((await call('index.json?quick=1')).status, 503)
    const errors = await db.query('select count(*)::int as n from atelier.errors')
    eq(errors.rows[0].n, 0, 'the old error log is not used')
  })
  await t.test('a sync lists first, writes once, and finds nothing the second time', async () => {
    const first = await sync()
    eq(first.p.entries.add, ['2b-r-01', '2b-r-02', '2b-r-03', '5a-s-01', '3a-r-02-lead'])
    assert.match(first.lines[0], /新增 5，改 0/)
    eq((await load(db)).entries.size, 0, 'a plan writes nothing')
    await first.go()
    const again = await sync()
    eq(
      [again.n, again.lines.slice(0, 2)],
      [0, ['优化点：新增 0，改 0，清单里没有了 0', '各章：新增 0，改 0']],
    )
    await migrate(env.db)
    eq((await sync()).n, 0, 'running the migration again changes nothing')
  })
  await t.test('a sync refuses a folder that does not add up', async () => {
    const file = join(dir, '2B.tas')
    const text = readFileSync(file, 'utf8')
    const refuse = (what: RegExp, more: Partial<Extra> = {}) =>
      assert.rejects(sync(more), (e) => e instanceof Refused && what.test(e.message))
    writeFileSync(file, text + '\n')
    await refuse(/2B：2B\.tas 的 SHA-256 和清单不一致/)
    writeFileSync(file, text)
    await refuse(/2b-r-03：没有说明/, { texts: { '5a-s-01': extra.texts['5a-s-01'] } })
    await refuse(/不认识的署名：乙/, { who: [['甲会话', 'A']] })
    const [lead] = extra.leads
    await refuse(/“照抄官方”要写成“接续官方版”/, { leads: [{ ...lead, tried: ['后面照抄官方的。'] }] })
    const list = readFileSync(join(dir, 'fastest.json'), 'utf8')
    writeFileSync(join(dir, 'fastest.json'), list.replace('"房间":"r-03"', '"房间":"r-02"'))
    await refuse(/r-03 里有一处不同，清单里没有认领它的改动/)
    writeFileSync(join(dir, 'fastest.json'), list.replace('"实机":"通过 2030-01-04"', '"实机":"还没跑"'))
    await refuse(/没有写实机跑得怎么样/)
    writeFileSync(join(dir, 'fastest.json'), list)
    eq((await sync()).n, 0)
  })

  await t.test('two changes in one room are named by the list, and the newest sentences count', async () => {
    const lines = ROOMS['2B'][1][1]
    const [one, last] = [lines[0], lines.at(-1)!]
    assert(one !== last)
    const early: [string, string[]] = [one, shorter(one, 1)]
    const late: [string, string[]] = [last, shorter(last, 1)]
    const both = [
      { room: 'r-02 前一处', frames: 1, single: 'single/2B_r-02_1_1f.tas', text: change(two, [early], 1) },
      { room: 'r-02 后一处', frames: 1, single: 'single/2B_r-02_1f.tas', text: change(two, [late], 1) },
    ]
    const other = mkdtempSync(join(tmpdir(), 'atelier-next-'))
    const say = ['-2f 2B 0:01.000(1) -> 0:01.000(1)', '-1f [r-02，9 旗]: 先', '-1f [r-02]: 后，再往后照搬']
    await folder(other, repo, [{ chapter: '2B', text: change(two, [early, late], 2), changes: both }], say)
    // An older file with more in it stays where it was.
    const old = join(other, '旧_9处_各章优化说明汇总.txt')
    writeFileSync(old, say.join('\n').replaceAll('先', '旧的'))
    utimesSync(old, 1e9, 1e9)
    const none = { entries: [], tracks: new Map<string, string>() }
    const rows = await build(other, EXTRA, seeds.chapters, none, repo.textAt)
    eq(
      rows.entries.map((e) => [e.id, e.part, e.flag, e.how]),
      [
        ['2b-r-02-1', '前一处', '9 旗', '先'],
        ['2b-r-02-2', '后一处', undefined, '后，再往后接续官方版'],
      ],
    )
    eq(rows.notes, ['说明用的是 试验_3处_各章优化说明汇总.txt', '2B：收录版的路线还没导出，页面上先只比按键'])
    writeFileSync(join(other, '新_4处_各章优化说明汇总.txt'), [...say, '-7f [r-01]: 没有这一处'].join('\n'))
    utimesSync(join(other, '新_4处_各章优化说明汇总.txt'), 4e9, 4e9)
    assert.match(
      (await build(other, EXTRA, seeds.chapters, none, repo.textAt)).notes[1],
      /没用上：2B r-01 -7f/,
    )
  })

  /* ---------- what the site answers ---------- */
  await t.test('the list, one place, one chapter', async () => {
    const res = await call('index.json?quick=1')
    eq(
      ['cache-control', 'x-robots-tag', 'link', 'access-control-allow-origin'].map((h) => res.headers.get(h)),
      ['public, max-age=0, s-maxage=30', 'noindex', null, '*'],
    )
    const index = (await res.json()) as Index
    eq(
      [index.count, index.entries.map((e) => e.id)],
      [5, ['2b-r-01', '2b-r-02', '2b-r-03', '3a-r-02-lead', '5a-s-01']],
    )
    const { '2B': b2, '1A': a1, '3A': a3 } = index.chapters
    eq(
      [b2.state, b2.faster_by, b2.fastest.from, b2.fastest.game_check],
      ['faster_than_official', 4, 'atelier', 'pass'],
    )
    eq([b2.fastest.by, b2.fastest.date], ['Player A with Model X、Player B', '2030-01-04'])
    eq([a1.state, a1.fastest.by, a1.fastest.date], ['nothing_yet', 'Ada & Bo', '2030-01-02'])
    eq(a3.state, 'leads_only')

    const e = await get<Page>('2b-r-02.json')
    eq(
      [e.how, e.part, e.by, e.alone, e.official],
      ['少等 2 帧', undefined, ['Player A with Model X'], true, { state: 'unchanged' }],
    )
    eq(e.flag, '3 旗')
    const [one] = e.changes!
    eq(
      [one.room, one.file, one.old, one.new, one.fits_official_now],
      ['r-02', '2B.tas', [b], shorter(b, 2), true],
    )
    eq(split(two)[one.from - 1].trim(), b, 'the line number is the one in the official file')
    eq(e.download!.replayed, 'game')
    const third = await get<Page>('2b-r-03.json')
    eq([third.alone, third.checked_with, third.download!.replayed], [null, ['2b-r-01'], null])
    const file = await call(new URL(third.download!.url).pathname.replace('/api/next/', ''))
    const body = await file.text()
    eq(body, change(two, [inC], 1), 'put together from the official file and this change alone')
    eq(file.headers.get('content-disposition'), 'attachment; filename="2B_r-03_1f.tas"')
    eq(file.headers.get('x-sha256'), hash(body))
    assert.match(file.headers.get('cache-control')!, /immutable/)

    const inside = await get<Page>('5a-s-01.json')
    eq([inside.changes![0].file, inside.download!.needs], ['5S.tas', []])
    const lead = await get<Page>('3a-r-02-lead.json')
    eq([lead.gap, lead.tried, lead.official_lines!.length], ['高度差 0.5 像素', ['小改了一遍，没有。'], 1])
    const page = await get<ChapterPage>('chapters/1a.json')
    eq(page.steps.map((s) => [s.by, s.change]).at(-1), [
      'Ada & Bo',
      page.steps[1].frames - page.steps[0].frames,
    ])
    eq(
      [page.rooms_without_route, (await get<ChapterPage>('chapters/2b.json')).rooms_without_route],
      [null, []],
    )
    for (const bad of [
      'nope.json',
      '9z-r-01.json',
      'chapters/9c.json',
      'files/000000000000/x.tas',
      'maps/000000000000.json',
    ])
      eq((await call(bad)).status, 404, bad)
  })
  await t.test('a room can be drawn from three small answers', async () => {
    const e = await get<Page>('2b-r-02.json')
    const [place] = e.compare
    eq(
      place.versions.map((v) => v.id),
      ['official', 'new'],
    )
    const map = await get<RoomMap>(`maps/${place.map}.json`)
    eq(
      map.ents.map((x) => x.id),
      ['Spikes#1'],
      'triggers nobody sees are left out',
    )
    for (const way of place.versions) {
      const text = await get<TextPage>(`text/2b/${way.text}.json`)
      const lines = flat(text.lines, text.reads, text.path)
      const piece = await get<Piece>(`routes/${way.route}.json`)
      const from = lines.findIndex(([l]) => l === '#lvl_r-02') + 1
      const rows = lines.slice(from, from + 6).map(([l]) => l.trim())
      const drawn = unpack(
        piece,
        lines,
        rows,
        rows.map((_, i) => from + i),
      )
      // From the frame after entering the room, the keys are those of the lines as written.
      eq(drawn.keys.typed.slice(0, 20), fromText(rows).typed.slice(1, 21), way.id)
    }
    const other = await get<Page>('5a-s-01.json')
    const ours = other.compare[0].versions.find((v) => v.id === 'new')!
    const text = await get<TextPage>(`text/5a/${ours.text}.json`)
    eq(frames(flat(text.lines, text.reads)).length, frames(flat(split(mine[1].text))).length)
  })
  await t.test('official files are fetched only for commits in the history', async () => {
    repo.asked.length = 0
    eq((await call(`text/2b/${'0'.repeat(40)}.json`)).status, 404)
    eq((await call('text/2b/000000000000.json')).status, 404)
    eq(repo.asked, [], 'an unknown address does not reach GitHub')
    const h = await get<HistoryPage>('history/1a.json')
    eq([h.history.v.length, h.entries, h.commands.includes('read')], [2, [], true])
    const res = await call(`text/1a/${h.history.v[0][3]}.json`)
    assert.match(res.headers.get('cache-control')!, /immutable/)
    repo.down = true
    const failed = await call(`text/1a/${h.history.v[1][3]}.json`)
    eq([failed.status, failed.headers.get('cache-control')], [502, 'private, no-store'])
    repo.down = false
  })
  await t.test('answers with the right revision may be kept, others may not', async () => {
    const { rev } = await get<Index>('index.json?quick=1')
    const kept = async (path: string) => (await call(path)).headers.get('cache-control')
    eq(await kept('2b-r-01.json?rev=' + rev), 'public, max-age=300, s-maxage=86400')
    eq(await kept('2b-r-01.json?rev=' + (rev - 1)), 'no-store')
  })

  /* ---------- the official repository moves on ---------- */
  const late = (minutes: number) =>
    db.query("update atelier_next.state set checked=now()-$1*interval '1 minute',tried=null", [minutes])
  await t.test('it is looked at once an hour at most', async () => {
    await late(59)
    repo.asked.length = 0
    eq([await checkOfficial(db, repo.fetch), repo.asked.length], [false, 0])
    await late(61)
    const { rev } = await get<Index>('index.json?quick=1')
    eq([await checkOfficial(db, repo.fetch), repo.asked.length], [false, 1], 'nothing new: one question')
    eq((await get<Index>('index.json?quick=1')).rev, rev)
    eq([await checkOfficial(db, repo.fetch), repo.asked.length], [false, 1])
    await late(61)
    await Promise.all([checkOfficial(db, repo.fetch), checkOfficial(db, repo.fetch)])
    eq(repo.asked.length, 2, 'two visitors at once: one look')
  })
  await t.test('an update of the same room marks the change', async () => {
    // Somebody else saves two frames in r-02 of 2B, by other means, and one in r-01 of 1A.
    const theirs = change(two, [[b, ['1,L', ...shorter(b, 3)]]], 2)
    repo.commit('-2f 2B.tas (0:01.000) from Cy', { '2B.tas': theirs }, at(5), 'Tracker')
    repo.limited = true // the API is used up: the page feed says the same
    await late(61)
    const index = await get<Index>('index.json')
    const mark = (id: string) => index.entries.find((e) => e.id === id)!.official
    const own = mark('2b-r-02')
    assert.ok(own.state === 'already_has_it')
    eq([own.same_inputs, own.by, own.date, own.frames], [false, 'Cy', '2030-01-05', 2])
    eq(mark('2b-r-01').state, 'unchanged')
    const b2 = index.chapters['2B']
    eq([b2.fastest.from, b2.behind, b2.faster_by], ['atelier', true, 2])
    const page = await get<ChapterPage>('chapters/2b.json')
    eq(
      page.updates.map((u) => [u.who, u.d, u.rooms]),
      [['Cy', -2, ['r-02']]],
    )
    eq(page.rooms_without_route, null, 'the new version has no route yet')
    const e = await get<Page>('2b-r-02.json')
    eq([e.changes![0].fits_official_now, e.base.current], [false, false])
    eq(
      e.compare[0].versions.map((v) => [v.id, !!v.route]),
      [
        ['official', false],
        ['base', true],
        ['new', true],
      ],
    )
    // r-03 did not change, but its lines moved down by one.
    const moved = (await get<Page>('2b-r-03.json')).changes![0]
    eq([moved.fits_official_now, split(theirs)[moved.from - 1].trim()], [true, c])
    repo.limited = false
  })
  await t.test('the official version catches up', async () => {
    const now = repo.at(repo.head, '2B.tas')!
    const line = split(now)[2].trim()
    repo.commit('-2f 2B.tas from Di', { '2B.tas': change(now, [[line, shorter(line, 2)]], 2) }, at(6))
    await late(61)
    const b2 = (await get<Index>('index.json')).chapters['2B']
    eq(
      [b2.fastest.from, b2.fastest.by, b2.fastest.game_check, b2.faster_by],
      ['official', 'Di', 'unknown', 0],
    )
    eq([b2.overtaken.length, b2.state], [1, 'nothing_yet'])
  })
  await t.test('one chapter that cannot be read does not hold up the others', async () => {
    const save = (chapter: string) => {
      const text = repo.at(repo.head, chapter + '.tas')!
      const line = split(text)[2].trim()
      return { [chapter + '.tas']: change(text, [[line, shorter(line, 1)]], 1) }
    }
    const was = (await get<Index>('index.json?quick=1')).chapters
    const sha = repo.commit('-1f both', { ...save('4A'), ...save('4C') }, at(7), 'Eve')
    repo.broken = '4A.tas'
    repo.hidden = [sha]
    await late(61)
    const { chapters: now, official_commit } = await get<Index>('index.json')
    eq(
      [now['4A'].official.frames, now['4C'].official.frames].map(
        (n, i) => n - was[['4A', '4C'][i]].official.frames,
      ),
      [0, -1],
    )
    eq(
      [now['4C'].fastest.by, official_commit === sha],
      ['', false],
      'right today, even if no commit explains it',
    )
    repo.broken = ''
    repo.hidden = []
    await db.query('update atelier_next.state set tried=null')
    const { chapters: later } = await get<Index>('index.json')
    eq([later['4A'].official.by, later['4A'].official.frames - was['4A'].official.frames], ['Eve', -1])
  })
  await t.test('GitHub does not answer', async () => {
    repo.down = true
    await late(25 * 60)
    const index = await get<Index>('index.json')
    eq([index.maybe_outdated, index.count], [true, 5])
    const { error } = (await db.query('select error from atelier_next.state')).rows[0]
    eq(error, 'fetch failed')
    repo.down = false
    eq((await get<Index>('index.json')).maybe_outdated, true, 'not asked again within five minutes')
    await db.query('update atelier_next.state set tried=null')
    eq((await get<Index>('index.json')).maybe_outdated, false)
  })
  await t.test('a page asks for a look with a request of its own', async () => {
    await late(61)
    const no = await call('check', { method: 'POST', headers: { origin: 'https://elsewhere.example' } })
    eq(no.status, 403, 'not from another site')
    const res = await call('check', { method: 'POST', headers: { origin } })
    const answer = (await res.json()) as { changed: boolean; checked: string }
    eq(answer.changed, false)
    assert.ok(Date.now() - Date.parse(answer.checked) < 60e3)
  })

  /* ---------- the list moves on ---------- */
  await t.test('one more change: only that is written, and nothing goes by itself', async () => {
    const line = split(two)[3].trim()
    const more: [string, string[]] = [line, shorter(line, 1)]
    mine[0].text = change(two, [inA, inB, inC, more], 5)
    mine[0].changes.push({
      room: 'r-01',
      frames: 1,
      single: 'single/2B_r-01_2_1f.tas',
      text: change(two, [more], 1),
    })
    // The list was made against the version before the last two updates.
    const before = { ...repo, head: repo.commits[1].sha, at: repo.at, log: repo.log, textAt: repo.textAt }
    await folder(
      dir,
      before as typeof repo,
      mine,
      [...words.slice(0, 2), '-1f [r-01]: 又早 1 帧', ...words.slice(2)],
      ['2B', '5A'],
    )
    const next = await sync()
    eq([next.p.entries.add, next.p.entries.gone], [['2b-r-01-2'], []])
    assert.ok(next.lines.some((l) => /~ 2B：收录版 .+ -> 收录版 /.test(l)))
    await next.go()
    eq((await get<Page>('2b-r-01.json')).compare[0].others, ['2b-r-01-2'])
    const fewer = await sync({ leads: [] })
    eq([fewer.p.entries.gone, fewer.n], [['3a-r-02-lead'], 0], 'kept unless asked')
    await (await sync({ leads: [] }, true)).go()
    eq((await call('3a-r-02-lead.json')).status, 404)
    eq((await sync({ leads: [] })).n, 0)
  })
  await t.test('the old tables were never touched', async () => eq(await oldTables(), untouched))
})
