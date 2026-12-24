import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { split, type Kind } from '../next/core.js'
import { Unreadable, flatten, frames, inputs, singleText, stick } from '../server/sim-input.js'
import { Simulator, judge, refer, type File, type Reference } from '../server/sim.js'
import { tas } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const keys = (...lines: string[]) => inputs(frames(flatten(lines))).inputs

/* ---------- from a file to keys ---------- */
test('lines become keys: Read, Repeat, comments and what the simulator has no use for', () => {
  const part = split('#Start\n   3,R\n#Middle\n   4,L\n#End\n   5,U')
  const flat = flatten(
    split('#lvl_a\nconsole load 1\n   2,R,J\nRead,part,Start,Middle\nRepeat 2\n   1,G\nEndRepeat\n   1'),
    { 'part.tas': part },
  )
  eq(flat, [
    '#lvl_a',
    '#! console load 1',
    '   2,R,J',
    '#>> Read,part,Start,Middle',
    '#Start',
    '   3,R',
    '#Middle',
    '#<<',
    '#>> Repeat 2',
    '# 1/2',
    '   1,G',
    '# 2/2',
    '   1,G',
    '#<<',
    '   1',
  ])
  eq(inputs(frames(flat)), { inputs: ['2,R,J,C', '3,R', '2,G', '1'], whole: true })
  // From a line on: the frames before it are left out.
  eq(inputs(frames(flat, 6)).inputs, ['3,R', '2,G', '1'])
  eq(keys('2,R', '2,R', '0,L', 'ChapterTime: 0:00.068(4)'), ['4,R'])
  for (const text of ['Read,nothing', 'Read,part,Nowhere', 'Repeat 2\n1,R', 'Repeat x\n1,R\nEndRepeat'])
    assert.throws(() => flatten(split(text), { 'part.tas': part }), Unreadable, text)
  // A file that reads itself, and one that would become endless.
  assert.throws(() => flatten(['Read,a'], { 'a.tas': ['Read,a'] }), Unreadable)
  assert.throws(() => flatten(['Repeat 99999', '1,R', 'EndRepeat']), Unreadable)
  assert.throws(() => frames(['200001,R']), Unreadable)
})
test('two keys for one button: it is let go for a frame, so that the second press is one', () => {
  eq(keys('3,J', '2,O'), ['2,J,C', '1,J', '2,C'])
  eq(keys('3,J', '1', '2,J'), ['3,J,C', '1', '2,J,C'])
  eq(keys('2,X', '2,C'), ['1,X,T,B', '1,X,T', '2,Y,B'])
})
test('directions of the stick are the ones CelesteTAS makes', () => {
  // Worked out with the Python version, see scripts/sim-compare.ts.
  eq(stick(90), '1:0')
  eq(stick(180, 0.5), '0:-0.5')
  eq(stick(45), '0.70710677:0.70710677')
  eq(stick(400), '0:1')
  for (const mode of ['Circle', 'Square', 'Precise'] as const) {
    const [x, y] = stick(30, 1, mode).split(':').map(Number)
    assert(Math.abs((Math.atan2(x, y) * 180) / Math.PI - 30) < 0.01, mode)
  }
  eq(keys('AnalogMode,Square', '1,F,45', '1,R,F,45,0.5').slice(0, 1), ['1,A:1:1'])
  eq([singleText(Math.fround(0.1)), singleText(Math.fround(1e-7))], ['0.1', '1E-07'])
})
test('a key the simulator does not have ends the keys there', () => {
  eq(inputs(frames(['2,R', '1,Q', '2,R'])), { inputs: ['2,R'], whole: false })
  eq(inputs(frames(['2,R', '1,L,F,30', '2,R'])), { inputs: ['2,R'], whole: false })
})
test('StunPause is written out, and Save and Quit takes the frames of the simulator', () => {
  eq(keys('StunPause', '3,R', 'EndStunPause'), ['1,P,N,T', '10,C', '2,R', '1,P,N,T', '10,C', '1,R'])
  assert.throws(() => frames(['StunPause', '3,R']), Unreadable)
  assert.throws(() => frames(['StunPause real', '3,R', 'EndStunPause']), Unreadable)
  const left = frames(['2,R', '1,J,F,180', 'SaveAndQuitReenter', '1,R'])
  eq([left.leaves, left.added, left.frames.length], [[35], [3], 36])
  eq(inputs(left).inputs, ['2,R', '1,A:0:-1', '1,D,J,C', '31', '1,R'])
})

/* ---------- does a file do what it says ---------- */
const home = mkdtempSync(join(tmpdir(), 'atelier-pretend-'))
after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
mkdirSync(join(home, 'starts'))
const state = (name: string, d: object) => {
  writeFileSync(join(home, 'starts', name + '.json'), JSON.stringify(d))
  return 'starts/' + name + '.json'
}
const program = {
  command: [process.execPath, fileURLToPath(new URL('pretend-sim.mjs', import.meta.url))],
  maps: home,
  home,
}
const file = (rooms: [string, string[]][], time: number, kind?: string): File => ({
  lines: split(tas(rooms, time, kind)),
  reads: {},
})
async function verdict(ref: Reference, f: File, caps?: { ms: number; bytes: number }) {
  const sim = new Simulator(program, caps)
  try {
    return await judge(sim, ref, f)
  } finally {
    sim.close()
  }
}
const made = async (f: File, kind: Kind, parts: { start: string; line: number }[]) => {
  const sim = new Simulator(program)
  try {
    return await refer(sim, f, kind, parts, 'abc')
  } finally {
    sim.close()
  }
}

test('one part: what a file claims against what comes out', async () => {
  // 5 frames to get in that nobody replays, then 40 steps with 6 frames of standing around.
  const start = state('one', { rooms: [['r-01', 20], ['r-02', 20]] }) // prettier-ignore
  const room1 = ['3', '10,R', '10,R,J']
  const room2 = ['2', '10,L', '1', '10,R,U']
  const rooms = (a: string[], b: string[]): [string, string[]][] => [['start', ['5']], ['r-01', a], ['r-02', b]] // prettier-ignore
  const official = file(rooms(room1, room2), 46)
  const ref = await made(official, '章节计时', [{ start, line: 5 }])
  eq(ref, {
    commit: 'abc',
    kind: '章节计时',
    frames: 46,
    parts: [{ start, between: ['5'], frames: 46, end: 'complete  r-02', leaves: 0 }],
  })
  eq(await verdict(ref, official), { is: 'good', frames: 46 })
  const faster = ['1', '10,R', '10,R,J']
  eq(await verdict(ref, file(rooms(faster, room2), 44)), { is: 'good', frames: 44 })
  // One frame more or less than it is.
  for (const written of [43, 45])
    eq(await verdict(ref, file(rooms(faster, room2), written)), { is: 'off', written, frames: 44 })
  // The room and the frame are those of the simulator, whatever the labels say.
  eq(await verdict(ref, file(rooms(faster, ['4,L', '1,V', '30,L']), 40)), {
    is: 'dead',
    room: 'r-02',
    frame: 4,
  })
  eq(await verdict(ref, file(rooms(['2', '1,V', '30,R'], room2), 40)), { is: 'dead', room: 'r-01', frame: 2 })
  eq(await verdict(ref, file(rooms(faster, ['5,L']), 26)), { is: 'unfinished', room: 'r-02' })
  // Keys nobody replays have to be the official ones, however they are written.
  const before = (lines: string[]) => file([['start', lines], ['r-01', ['20,R']], ['r-02', room2]], 43) // prettier-ignore
  eq(await verdict(ref, before(['2', '3'])), { is: 'good', frames: 43 })
  eq(await verdict(ref, before(['4', '1,R'])), { is: 'unsure', why: 'between', room: 'start' })
  eq(await verdict(ref, before(['4'])), { is: 'unsure', why: 'between', room: 'r-01' })
  // Nobody can tell: a key it does not have, something to read that is not there, no time.
  const unreadable = { is: 'unsure', why: 'unreadable' }
  eq(await verdict(ref, file(rooms(['1,Q', ...faster], room2), 45)), unreadable)
  eq(await verdict(ref, file(rooms(['Read,nothing', ...faster], room2), 44)), unreadable)
  const untimed = file(rooms(faster, room2), 44)
  untimed.lines = untimed.lines.filter((l) => !l.startsWith('ChapterTime'))
  eq(await verdict(ref, untimed), unreadable)
  // A death that would come after the end does not count, and neither do the frames there.
  eq(await verdict(ref, file(rooms(faster, [...room2, '3,V']), 44)), { is: 'good', frames: 44 })
  eq(await verdict({ ...ref, parts: [{ ...ref.parts[0], end: 'scene x r-02' }] }, official), {
    is: 'unsure',
    why: 'unsupported',
  })
})

test('several parts: the sum counts, and what repeats in time is met where the file meets it', async () => {
  const from = state('two-a', { rooms: [['a', 10]], end: 'scene' })
  // The second goes on in the same level. b is deadly at every other moment.
  const to = state('two-b', { rooms: [['a2', 4], ['b', 10]], clock: 14 / 60, trap: 'b' }) // prettier-ignore
  const rooms = (a: string[], b: string[], between = ['4']): [string, string[]][] => [
    ['a', a],
    ['gap', between],
    ['b', b],
  ]
  // Lines: label, 2, 10,R, empty, label, gap, empty, label.
  const official = file(rooms(['2', '10,R'], ['14,R'], ['2']), 28)
  const ref = await made(official, '章节计时', [{ start: from, line: 2 }, { start: to, line: 8 }]) // prettier-ignore
  eq(
    ref.parts.map((p) => [p.frames, p.end, p.between, !!p.goesOn, !!p.endsAt]),
    [
      [12, 'scene  a', [], false, true],
      [14, 'complete  b', ['2'], true, false],
    ],
  )
  eq(await verdict(ref, official), { is: 'good', frames: 28 })
  eq(await verdict(ref, file(rooms(['10,R'], ['14,R'], ['2']), 26)), { is: 'good', frames: 26 })
  // One frame earlier it is the wrong moment for b.
  const early = file(rooms(['1', '10,R'], ['14,R'], ['2']), 27)
  eq(await verdict(ref, early), { is: 'dead', room: 'b', frame: 0 })
  eq(await verdict(ref, file(rooms(['1', '10,R'], ['1', '14,R'], ['2']), 28)), { is: 'good', frames: 28 })
})

test('the time of a save file: leaving the level more often than the official version cannot be told', async () => {
  const start = state('file', { rooms: [['a', 20]] })
  const f = (lines: string[], time: number) => file([['a', lines]], time, 'FileTime')
  const ref = await made(f(['5', '20,R'], 90), '文件计时', [{ start, line: 2 }])
  eq(await verdict(ref, f(['3', '20,R'], 88)), { is: 'good', frames: 88 })
  eq(await verdict(ref, f(['2', '1,D,J', '19,R'], 87)), { is: 'unsure', why: 'leaves' })
})

test('a program that is slow, loud, broken or not there: nobody can tell, and nothing of it gets out', async () => {
  const ref = (start: string): Reference => ({
    commit: 'abc',
    kind: '章节计时',
    frames: 9,
    parts: [{ start, between: [], frames: 9, end: 'complete  a', leaves: 0 }],
  })
  const f = file([['a', ['9,R']]], 9)
  const caps = { ms: 1500, bytes: 100_000 }
  for (const [does, why] of Object.entries({ nothing: 'too_slow', shout: 'too_much', leave: 'broken' }))
    eq(await verdict(ref(state(does, { does })), f, caps), { is: 'unsure', why }, does)
  const sim = new Simulator(program)
  eq(await judge(sim, ref(state('complain', { does: 'complain' })), f), { is: 'unsure', why: 'broken' })
  eq(sim.missing, ['libnothing.so.1'])
  eq(await judge(sim, ref('starts/one.json'), f), { is: 'unsure', why: 'broken' }, 'it does not come back')
  const nowhere = new Simulator({ ...program, command: [join(home, 'nothing')] })
  eq(await judge(nowhere, ref('starts/one.json'), f), { is: 'unsure', why: 'broken' })
  // The way into the database is in the environment of the server, not in that of the program.
  const was = process.env.DATABASE_URL
  process.env.DATABASE_URL = 'postgres://secret'
  try {
    eq(await verdict(ref(state('short', { rooms: [['a', 9]] })), f), { is: 'good', frames: 9 })
  } finally {
    if (was === undefined) delete process.env.DATABASE_URL
    else process.env.DATABASE_URL = was
  }
})
