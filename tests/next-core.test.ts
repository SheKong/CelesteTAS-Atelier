import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chapterState,
  check,
  fastest,
  fingerprints,
  flat,
  gameCheck,
  mark,
  rooms,
  split,
  strange,
  whichChapter,
  type Fingerprint,
  type Update,
  type Version,
} from '../next/core.js'
import { action, fromText, match } from '../next/keys.js'
import { apply, diff, whole } from '../scripts/next-diff.js'
import { cut, type Track } from '../scripts/next-routes.js'
import { CHAPTERS } from '../server/next-official.js'
import { change, world } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const version = (src: Version['src'], frames: number, more: Partial<Version> = {}): Version => ({
  src,
  kind: '章节计时',
  time: '',
  frames,
  sig: src === 'official' ? 'a' : 'ours',
  real: true,
  base: { sig: 'a' },
  ...more,
})
const official = (frames: number, more = {}) => version('official', frames, more)
const ours = (frames: number, more = {}) => version('atelier', frames, more)

test('the fastest version of a chapter', async (t) => {
  await t.test('ours, when it is faster and passed in the real game', () => {
    const f = fastest([official(100), ours(98)])
    eq([f.best.src, f.behind], ['atelier', false])
  })
  await t.test('the official one as soon as it is faster; ours is kept as history', () => {
    const f = fastest([official(97, { sig: 'b' }), ours(98)])
    eq([f.best.src, f.beaten.length], ['official', 1])
  })
  await t.test('the official one on a tie', () => {
    eq(fastest([official(98), ours(98)]).best.src, 'official')
  })
  await t.test('not one that only passed on the simulator', () => {
    const f = fastest([official(100), ours(95, { real: false }), ours(98)])
    eq([f.best.frames, f.waiting.map((v) => v.frames)], [98, [95]])
  })
  await t.test('never compared across two kinds of timing', () => {
    eq(fastest([official(100), ours(50, { kind: '文件计时' })]).best.src, 'official')
  })
  await t.test('still ours after an official update that is not faster, and marked as behind', () => {
    const f = fastest([official(99, { sig: 'b' }), ours(98)])
    eq([f.best.src, f.behind], ['atelier', true])
  })
})
test('the colour of a chapter', () => {
  const done = { status: 'verified' }
  const lead = { status: 'lead' }
  eq(chapterState([official(100), ours(99)], [done, lead]), 'fast')
  eq(chapterState([official(100)], [lead]), 'lead')
  eq(chapterState([official(100), ours(99, { real: false })], [{ status: 'unverified' }]), 'lead')
  eq(chapterState([official(100), ours(100)], [done]), 'none', 'the official version caught up')
  eq(chapterState([official(100)], []), 'none')
})
test('the result in the real game', () => {
  const tested = { sig: 'a' }
  eq(gameCheck(tested, official(100)), 'yes')
  eq(gameCheck(tested, official(100, { sig: 'b' })), 'not', 'a new official version has not run yet')
  eq(gameCheck({ ...tested, note: 'could not be judged' }, official(100)), 'not')
  eq(gameCheck({ ...tested, failed: true }, official(100)), 'no')
  eq(gameCheck(tested, ours(99)), 'yes')
  eq(gameCheck(tested, ours(99, { real: false })), 'not')
  eq(gameCheck(tested, ours(99, { real: false, failed: true })), 'no')
})
test('what an official update means for a change', () => {
  const change = {
    frames: 3,
    before: [['b', 'old']] as Fingerprint[],
    after: [['b', 'ours']] as Fingerprint[],
  }
  const update = (d: number, rooms: string[]): Update => ({ date: '', who: '', commit: '', d, rooms })
  const now = (h: string): Fingerprint[] => [
    ['a', 'x'],
    ['b', h],
  ]
  eq(mark(change, now('old'), [update(-5, ['a'])]), null, 'another room')
  const same = mark(change, now('ours'), [update(-3, ['b'])])!
  eq([same.kind, same.kind === 'has' && same.same], ['has', true], 'the same keys')
  const own = mark(change, now('z'), [update(-3, ['b'])])!
  eq([own.kind, own.kind === 'has' && own.same], ['has', false], 'saved as much there, another way')
  eq(mark(change, now('z'), [update(0, ['b'])])!.kind, 'moved', 'rewritten without saving')
  eq(mark(change, now('z'), [update(-9, ['a', 'b'])])!.kind, 'moved', 'not only this room')
})

const lines = (text: string) => split(text).map((l, i) => [l, 'x.tas', i + 1] as [string, string, number])
test('rooms of a file', () => {
  const [a, b] = ['#lvl_a\n 5,R,J\n 5,J,R\n\n#lvl_b\n 3,L', '#lvl_a\n10,J,R\n#note\n#lvl_b\n1,L\n2,L'].map(
    (t) => fingerprints(rooms(lines(t))),
  )
  eq(a, b, 'spacing, notes, split lines and the order of keys do not count')
  const twice = rooms(lines('#lvl_a\n1,R\n#lvl_b\n1,L\n#lvl_a\n2,R'))
  eq(
    twice.map((r) => [r.id, r.n]),
    [
      ['a', 1],
      ['b', 1],
      ['a#2', 2],
    ],
  )
  const loop = rooms(lines('#lvl_a\nRepeat 3\n2,R\nRepeat 2\n1,L\nEndRepeat\nEndRepeat'))
  eq(loop[0].n, 12)
  const read = flat(split('#lvl_a\n1,R\nRead,part,from,to\n2,L'), {
    'part.tas': split('9,X\n#from\n#lvl_p\n4,U\n#to\n9,X'),
  })
  eq(
    rooms(read).map((r) => [r.id, r.n, r.file, r.line]),
    [
      ['a', 1, '', 2],
      ['p', 6, 'part.tas', 4],
    ],
  )
})
test('a file handed in is compared with the version it was made from', async () => {
  const repo = world()
  const { chapters } = await repo.record()
  const known = CHAPTERS.map((id) => ({
    id,
    rooms: chapters[id].now.rooms.map(([r, h]): Fingerprint => [r, h]),
  }))
  for (const id of CHAPTERS) {
    const { lines: l, reads } = await repo.textAt(repo.head, id + '.tas')
    const now = rooms(flat(l, reads, id + '.tas'))
    eq(whichChapter(now, known), id)
    const k = check(l.join('\n'), { ...chapters[id].now, rooms: now }, chapters[id].history, reads)
    eq([k.current, k.yours.length, k.saved], [true, 0, 0], id)
  }
  const text = repo.at(repo.head, '1A.tas')!
  const old = repo.at(repo.commits[0].sha, '1A.tas')!
  const now = { ...chapters['1A'].now, rooms: rooms(lines(text)) }
  const line = split(text)[2].trim()
  const mine = check(change(text, [[line, ['1,R', line]]], 2), now, chapters['1A'].history, {})
  eq([mine.current, mine.yours.map((r) => r.id), mine.saved], [true, ['r-01'], 2])
  const late = check(change(old, [[line, ['1,R', line]]], 2), now, chapters['1A'].history, {})
  eq([late.current, late.base!.date, late.yours.map((r) => r.id)], [false, '2030-01-01', ['r-01']])
  eq(late.moved, ['r-02'], 'the room the official version changed later')
  for (const bad of ['', 'hello', '1,R\n2,L\n', '#lvl_zz\n 10,R\n'])
    eq(whichChapter(rooms(lines(bad)), known), null)
  eq(strange(['  10,R', 'EvalLua, x = 1', '#note', 'Read,5S'], ['read']), [[2, 'EvalLua, x = 1']])
})

test('the lines a change replaces', () => {
  const main = '#lvl_a\n1,R\n2,L\n3,U\n\nRead,part,Start,End\n#lvl_z\n7,R\n8,L\nChapterTime: 0:00.357(21)'
  const files = {
    name: 'x.tas',
    lines: split(main),
    reads: { 'part.tas': split('#Start\n#lvl_p\n4,D\n5,R\n#End') },
  }
  const one = main.replace('2,L', '1,L,J').replace('(21)', '(20)').replace('0:00.357', '0:00.340')
  const [b, ...none] = diff(files, split(one))
  eq([b.room, b.file, b.from, b.to, b.old, b.new, none], ['a', 'x.tas', 3, 3, ['2,L'], ['1,L,J'], []])
  eq(apply(files, [b]).lines[2], '   1,L,J')
  eq(whole(files, [b], 21, 20).join('\n'), one.replace('1,L,J', '   1,L,J'))
  // A change inside a file that is read: our file has it opened, the block names the right file.
  const open = main.replace('Read,part,Start,End', '#Start\n#lvl_p\n4,D\n3,R\n#End')
  const inside = diff(files, split(open))
  eq(
    inside.map((x) => [x.room, x.file, x.from, x.old, x.new]),
    [['p', 'part.tas', 4, ['5,R'], ['3,R']]],
  )
  assert.match(whole(files, inside, 21, 19).join('\n'), /#lvl_p\n4,D\n {3}3,R/)
  assert.throws(() => apply(files, [{ ...b, from: 4, to: 4 }]), /BLOCK_DOES_NOT_FIT/)
})

test('a route is cut at the doors, and each piece knows its lines', () => {
  const text = '#lvl_a\n4,R\n2,R,J\n#lvl_b\n3,L\n3,L,X\n#lvl_c\n12,U'
  const l = lines(text)
  const row = (c: string) => c.repeat(18)
  const track = {
    n: 18,
    tas展开后行数: 24,
    段: [{ 行: [0, 17] }],
    房间: [
      ['a', 0, 6],
      ['b', 7, 17],
    ],
    行号: [
      [0, 0],
      [9, 7],
    ],
    // Two frames the pause command adds: they belong to no line.
    插入: [[7, 2]],
    事件: [[5, 'room', 'b']],
    t: row('1'),
    px: [100, ...Array(17).fill(1)],
    py: [50, ...Array(17).fill(0)],
    sx: Array(18).fill(0.25),
    sy: Array(18).fill(0),
    vx: Array(18).fill(60),
    vy: Array(18).fill(0),
    st: [
      [0, 'Normal'],
      [8, 'Dash'],
    ],
    d: row('1'),
    g: row('1'),
    f: row('1'),
    boxes: [[8, 11, -4, -11, 8, 9, -4, -11]],
    bx: [[0, 0]],
    pn: { j: row('0'), jk: [[4, '地面跳']], s: [[0, 110]] },
    mv: {
      b: {
        'Block#3': {
          s: [
            [0, 5, 5],
            [9, 6, 5],
          ],
          e: 12,
        },
      },
    },
  } as unknown as Track
  const { visits, labels, without } = cut(track, l, new Map())
  eq(
    visits.map((v) => [v.name, v.body.px.length, v.body.px[0]]),
    [
      ['a', 6, 100],
      ['b', 11, 107],
    ],
    'a visit ends on the frame the next room begins',
  )
  eq(visits[1].body.st, [
    [1, 'Normal'],
    [10, 'Dash'],
  ])
  eq(visits[1].body.mv['Block#3'], [
    [0, 5, 5],
    [2, 6, 5],
  ])
  eq(visits[1].body.gone, { 'Block#3': 5 })
  eq(visits[1].body.runs[0], [1, -1], 'a frame nobody pressed')
  eq(labels, { a: 0, b: 1, c: 1 })
  eq(without, [], 'eight frames are not worth a note')
  const long = lines(text.replace('12,U', '40,U'))
  const more = cut({ ...track, tas展开后行数: 52, 行号: [[0, 0]] } as Track, long, new Map())
  eq(more.without, [], 'the end of a room that was begun does not count either')
  assert.throws(() => cut({ ...track, tas展开后行数: 5 } as Track, l, new Map()), /ROUTE_DOES_NOT_FIT/)
})

test('keys in words, and how two versions line up', () => {
  eq(action('R,D,X'), '右下，冲刺1')
  eq(action('F,45.5,0.7,J'), '摇杆 45.5 度，跳1')
  eq(action('AL,G'), '只管冲刺方向：左，抓1')
  eq(action(''), '不按')
  const a = fromText(['3,R', '2,R,J', '4,L'])
  const b = fromText(['3,R', '1,R,J', '4,L'])
  eq([a.count, a.rows[1]], [10, { text: '2,R,J', start: 3, end: 5 }])
  eq([...match(a.keys, b.keys).b], [0, 1, 2, 3, 5, 6, 7, 8])
  eq([...match(a.keys, b.keys).a], [0, 1, 2, 3, -1, 4, 5, 6, 7])
})
