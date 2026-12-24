// Who is ahead, told by place: the second player is somewhere now, and the first one gets there some frames
// later or was there some frames ago. Keys cannot tell this, because the same keys come back many times in
// a room. Time is the chapter timer, which stands still during a freeze.
import { AUTO } from './keys.js'
import type { Route } from './route.js'

/** One tile. Players that never come this close to each other are not on the same way. */
const TILE = 8
/** What changing the lead costs, in pixels of distance: once, and for every frame it changes by. */
const CHANGE = 3
const FRAME = 0.5
/** Leads to consider, beyond the difference at the exit. */
const ROOM = 60
/** Frames for which a number has to hold. */
const BLIP = 4

/** The first row that shows each value of the timer. */
function ticks(v: Route) {
  const rows: number[] = []
  v.timed.forEach((time, row) => (rows[time] ??= row))
  return rows
}

/** The pictures to step through, as a row of each route. Both are always at the same time: while one of them
 *  is frozen the other one waits, and whoever has left the room stays at the exit. */
export function moments(a: Route | null, b: Route | null): [a: number, b: number][] {
  if (!a || !b) return Array.from({ length: (a ?? b)?.rows ?? 1 }, (_, row) => [row, row])
  const [p, q] = [ticks(a), ticks(b)]
  const span = (v: Route, rows: number[], time: number) =>
    time < rows.length ? [rows[time], (rows[time + 1] ?? v.rows) - 1] : [v.rows - 1, v.rows - 1]
  const out: [number, number][] = []
  for (let time = 0; time < Math.max(p.length, q.length); time++) {
    const [i, j] = span(a, p, time)
    const [k, l] = span(b, q, time)
    for (let n = 0; n <= Math.max(j - i, l - k); n++) out.push([Math.min(i + n, j), Math.min(k + n, l)])
  }
  return out
}

/** Place and movement at every value of the timer. */
function track(v: Route) {
  const rows = ticks(v)
  const x = Float64Array.from(rows, (r) => v.x[r])
  const y = Float64Array.from(rows, (r) => v.y[r])
  const move = (p: Float64Array) =>
    p.map((_, i) => (p[Math.min(p.length - 1, i + 1)] - p[Math.max(0, i - 1)]) / 2)
  /** The game is paused. The timer runs on, nobody moves. */
  const paused = rows.map((r) => v.keys.typed[r - 1] === AUTO)
  return { n: rows.length, x, y, dx: move(x), dy: move(y), paused, rows }
}
type Track = ReturnType<typeof track>

/** How far the second player at time t is from the line the first one draws within half a frame of time u. */
function gap(a: Track, b: Track, t: number, u: number) {
  const x = b.x[t] - a.x[u]
  const y = b.y[t] - a.y[u]
  let best = x * x + y * y
  for (let q = Math.max(0, u - 1); q <= Math.min(a.n - 1, u + 1); q += 2) {
    const dx = (a.x[q] - a.x[u]) / 2
    const dy = (a.y[q] - a.y[u]) / 2
    const long = dx * dx + dy * dy
    // Nobody runs thirty pixels in a frame: that is a jump to another place, not a line.
    if (!long || long > 225) continue
    const s = Math.max(0, Math.min(1, (x * dx + y * dy) / long))
    best = Math.min(best, (x - dx * s) ** 2 + (y - dy * s) ** 2)
  }
  return Math.sqrt(best)
}

/**
 * The lead at every value of the second one's timer. Of all ways to follow the first route while the second
 * one goes along, this is the one that stays closest and changes the lead least often. They enter the room
 * together and leave it together.
 */
function follow(a: Track, b: Track, quiet: boolean[]) {
  const middle = Math.abs(a.n - b.n) + ROOM
  const wide = 2 * middle + 1
  const none = () => new Float64Array(wide).fill(Infinity)
  // Two sums for each lead: going along, and waiting, where the second one takes frames the first does not.
  let going = none()
  let waiting = none()
  going[middle] = 0
  // For the way back: where `going` came from, whether `waiting` had begun before, and which one was cheaper.
  const from = new Int16Array(b.n * wide)
  const begun = new Uint8Array(b.n * wide)
  const waited = new Uint8Array(b.n * wide)
  for (let t = 1; t < b.n; t++) {
    const [g, w] = [none(), none()]
    let best = Infinity
    let at = 0
    for (let l = 0; l < wide; l++) {
      const here = Math.min(going[l], waiting[l])
      waited[(t - 1) * wide + l] = +(waiting[l] < going[l])
      const u = t + l - middle
      if (u >= 0 && u < a.n) {
        const turn = 0.5 * Math.sqrt((a.dx[u] - b.dx[t]) ** 2 + (a.dy[u] - b.dy[t]) ** 2)
        const far = Math.min(3 * TILE, gap(a, b, t, u) + Math.min(3, turn))
        // The last bit prefers "now" when standing still leaves the choice open.
        const cost = (quiet[t] ? 0.05 : 1) * far + 0.001 * Math.abs(l - middle)
        g[l] = Math.min(here, best) + cost
        from[t * wide + l] = best < here ? at : l
        const stop = l + 1 < wide ? going[l + 1] + CHANGE : Infinity
        const stay = l + 1 < wide ? waiting[l + 1] : Infinity
        w[l] = Math.min(stop, stay) + FRAME + cost
        begun[t * wide + l] = +(stay < stop)
      }
      if (here + CHANGE <= best) {
        best = here + CHANGE
        at = l
      }
      best += FRAME
    }
    going = g
    waiting = w
  }
  let l = a.n - b.n + middle
  let held = waiting[l] < going[l]
  const lead = new Int32Array(b.n)
  for (let t = b.n - 1; t >= 0; t--) {
    lead[t] = l - middle
    if (!t) break
    const cell = t * wide + l
    if (held) {
      held = !!begun[cell]
      l++
    } else {
      l = from[cell]
      held = !!waited[(t - 1) * wide + l]
    }
  }
  return lead
}

/** How many frames earlier than the first route the second one is where it is, for every value of its
 *  timer. Below zero it is later. null: the first one does not come by there. */
export function ahead(first: Route, second: Route): (number | null)[] {
  const a = track(first)
  const b = track(second)
  // Frames that say little: a pause, and a cutscene that shakes the player at random.
  const quiet = b.paused.map((still, t) => still || second.states[b.rows[t]] === 'Dummy')
  const lead = follow(a, b, quiet)
  const far = Array.from(lead, (n, t) => gap(a, b, t, t + n))
  const out = Array.from(lead, (n, t): number | null => (far[t] <= TILE ? n : null))
  // Pausing to wait for something. A lead that changes on the way means that they pause in different places.
  const still = b.paused.map((on, t) => on || !!a.paused[t])
  for (let s = still.indexOf(true); s >= 0; s = still.indexOf(true, s)) {
    let end = s
    for (let t = s; t < b.n && t < end + 20; t++) if (still[t]) end = t + 1
    if (lead.subarray(s, end).some((n) => n !== lead[s])) out.fill(null, s, end)
    s = end
  }
  // A number has to hold for a moment. One that keeps changing means that the two do different things.
  const holds: boolean[] = []
  for (let s = 0; s < b.n;) {
    let e = s
    while (e < b.n && out[e] === out[s]) e++
    holds.push(...Array<boolean>(e - s).fill(e - s >= BLIP))
    s = e
  }
  for (let s = 0; s < b.n; s++) {
    if (holds[s]) continue
    let e = s
    while (e < b.n && !holds[e]) e++
    if (s && e < b.n) {
      const [before, after] = [out[s - 1], out[e]]
      const passing = out
        .slice(s, e)
        .every((n) => n !== null && before !== null && after !== null && (n - before) * (after - n) >= 0)
      if (e - s >= BLIP) out.fill(null, s, e)
      else if (before === after || !passing) out.fill(after, s, e)
    }
    s = e
  }
  // On one spot at the same moment, after being even: still even.
  for (let t = 1; t < b.n; t++)
    if (out[t - 1] === 0 && t < a.n && a.x[t] === b.x[t] && a.y[t] === b.y[t]) out[t] = 0
  return out
}
