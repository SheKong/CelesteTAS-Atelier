import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ahead, moments } from '../next/lead.js'
import type { Route } from '../next/route.js'

/** One frame of an invented route: where the player is, how long the game freezes on it, what is pressed. */
type Frame = { x: number; y?: number; freeze?: number; keys?: string; state?: string }
function route(frames: Frame[]): Route {
  const rows = frames.flatMap((f) => Array<Frame>(1 + (f.freeze ?? 0)).fill(f))
  const timed: number[] = []
  frames.forEach((f, time) => timed.push(...Array<number>(1 + (f.freeze ?? 0)).fill(time)))
  return {
    rows: rows.length,
    timed,
    x: rows.map((f) => f.x),
    y: rows.map((f) => f.y ?? 0),
    states: rows.map((f) => f.state ?? 'Normal'),
    // Row r shows what was pressed on frame r - 1.
    keys: { typed: rows.slice(1).map((f) => f.keys ?? 'R') },
  } as Route
}
/** Running right, three pixels a frame. */
const run = (from: number, frames: number, more: Partial<Frame> = {}): Frame[] =>
  Array.from({ length: frames }, (_, i) => ({ x: from + i * 3, ...more }))
const wait = (x: number, frames: number, more: Partial<Frame> = {}): Frame[] =>
  Array.from({ length: frames }, () => ({ x, ...more }))
/** The numbers in order, without how long each holds. */
const story = (a: Frame[], b: Frame[]) =>
  ahead(route(a), route(b)).filter((n, i, all) => !i || n !== all[i - 1])

test('the same place at the same time is even, whatever is pressed', () => {
  // The second one presses its keys at other times. Lining up the keys used to call this a lead of 18.
  const a = [...run(0, 20, { keys: 'R,J' }), ...run(60, 20, { keys: 'R' })]
  const b = [...run(0, 2, { keys: 'R,J' }), ...run(6, 38, { keys: 'R' })]
  assert.deepEqual(story(a, b), [0])
})

test('a frame saved on the way counts from where it was saved', () => {
  const a = [...run(0, 30), ...wait(90, 3), ...run(93, 30)]
  const b = [...run(0, 30), ...run(90, 31)]
  assert.deepEqual(story(a, b), [0, 2])
  assert.deepEqual(story(b, a), [0, -1, -2])
  assert.equal(ahead(route(a), route(b))[29], 0)
  assert.equal(ahead(route(a), route(b))[33], 2)
})

test('arriving early at something that opens at its own time saves nothing', () => {
  const a = [...run(0, 20), ...wait(60, 40), ...run(63, 20)]
  const b = [...run(0, 10), ...run(36, 9), ...wait(60, 41), ...run(63, 20)]
  const leads = ahead(route(a), route(b))
  assert.equal(leads[5], 0)
  assert.equal(leads[15], 2)
  assert.deepEqual([...new Set(leads.slice(24))], [0])
})

test('far away from the other route there is no number', () => {
  const over = run(0, 60).map((f, i) => ({ ...f, y: i > 15 && i < 45 ? -40 : 0 }))
  assert.deepEqual(story(run(0, 60), over), [0, null, 0])
})

test('coming back through the same place is not a lead', () => {
  const there = run(0, 30)
  const back = run(0, 30).map(({ x }) => ({ x: 87 - x }))
  assert.deepEqual(story([...there, ...back], [...there, ...back]), [0])
  // One frame is lost at the turn.
  assert.deepEqual(story([...there, ...back], [...there, { x: 87 }, ...back]), [0, -1])
})

test('a cutscene that shakes the player does not shake the number', () => {
  const shake = (seed: number) =>
    Array.from({ length: 60 }, () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return { x: 58 + (Math.floor(seed / 65536) % 5), state: 'Dummy' }
    })
  const a = [...run(0, 20), { x: 60 }, ...shake(1), ...run(63, 20)]
  const b = [...run(0, 20), ...shake(4), ...run(63, 20)]
  assert.deepEqual(story(a, b), [0, 1])
})

test('pausing in another way cannot be compared, pausing a frame earlier can', () => {
  const pauses = (steps: number[]) => {
    let x = 60
    return steps.flatMap((n) => [...run((x += 3), n), ...wait((x += 3 * (n - 1)), 12, { keys: '*' })])
  }
  const a = [...run(0, 21), ...pauses([4, 2, 2, 2])]
  const b = [...run(0, 21), ...pauses([2, 2, 2, 4])]
  const tail = run(93, 20)
  assert.deepEqual(story([...a, ...tail], [...b, ...tail]), [0, null, 0])
  const late = [...run(0, 10), { x: 27 }, ...run(30, 11), ...pauses([4, 2, 2, 2]), ...tail]
  assert.deepEqual(story(late, [...a, ...tail]), [0, 1])
})

test('both are drawn at the same time, and every frame of a freeze is a step of its own', () => {
  const a = route(run(0, 10).map((f, i) => ({ ...f, freeze: i === 4 ? 3 : 0 })))
  const b = route(run(0, 9).map((f, i) => ({ ...f, freeze: i === 6 ? 3 : 0 })))
  const steps = moments(a, b)
  assert.equal(steps.length, 10 + 3 + 3)
  for (const [i, j] of steps) assert.equal(Math.min(a.timed[i], 8), b.timed[j])
  assert.equal(new Set(steps.map(([i]) => i)).size, a.rows)
  assert.equal(new Set(steps.map(([, j]) => j)).size, b.rows)
  assert.deepEqual(moments(a, null).at(-1), [12, 12])
  assert.deepEqual(moments(null, null), [[0, 0]])
})
