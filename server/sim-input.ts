// From a .tas file to the keys the simulator is fed, frame by frame. Follows tasfile.py and tas.py of
// https://github.com/fluency753/Celeste-TAS-Finder (MIT, Copyright (c) 2026 fluency753), and through them
// the AnalogHelper of CelesteTAS (MIT). scripts/sim-compare.ts holds the two against each other. Nothing in
// a file is run: lines the simulator has no use for are left out, lines it cannot follow are named.
import type { Reads } from '../next/core.js'

/** The file says something the simulator cannot be told. That says nothing about how good it is. */
export class Unreadable extends Error {}

/* ---------- one flat list of lines ---------- */
const KEEP = /^(StunPause|EndStunPause|StunPauseMode|SkipInput|SkipAutoInput|SaveAndQuitReenter)\b/i
const ANALOG = /^Analog(?:ue)?Mode\b/i
const TIMING = /^(ChapterTime|FileTime)\s*:\s*[0-9:.]+\s*\(\d+\)\s*$/i
const FRAME = /^\d+\s*(,.*)?$/
/** Longer than any chapter by far. */
const MOST = { lines: 60_000, frames: 200_000 }

/** Name and arguments. Split at commas when the first separator is one, else at spaces, like CelesteTAS. */
function command(line: string): [name: string, args: string[]] {
  const m = /(\s*,\s*)|(\s+)/.exec(line)
  if (!m) return [line, []]
  const rest = line.slice(m.index + m[0].length)
  const args = m[1] ? rest.split(',').map((a) => a.trim()) : rest.split(/\s+/).filter(Boolean)
  return [line.slice(0, m.index), args]
}
/** Which line a `Read` means: its number, or the first comment that says exactly this. */
function labelled(lines: string[], label: string) {
  if (/^-?\d+$/.test(label)) return +label
  return lines.findIndex((l) => l.trim()[0] === '#' && l.trim().slice(1).trim() === label) + 1 || null
}
/** The file it means: the one of that name, else the first whose name starts with it. */
function target(reads: Reads, name: string) {
  const names = Object.keys(reads).sort()
  const want = name.toLowerCase()
  const full = want.endsWith('.tas') ? want : want + '.tas'
  return names.find((n) => n.toLowerCase() === full) ?? names.find((n) => n.toLowerCase().startsWith(want))
}
/** `Read` and `Repeat` written out. Every other line stays one line, so that lines can be counted. */
export function flatten(
  lines: string[],
  reads: Reads = {},
  from = 1,
  to = lines.length,
  inside: string[] = [],
): string[] {
  const out: string[] = []
  const last = Math.min(to, lines.length)
  const put = (more: string[]) => {
    if (out.length + more.length > MOST.lines) throw new Unreadable('too many lines')
    for (const l of more) out.push(l)
  }
  for (let i = Math.max(from, 1); i <= last; i++) {
    const raw = lines[i - 1].trimEnd()
    const s = raw.trim()
    if (!s || s[0] === '#' || [FRAME, KEEP, ANALOG, TIMING].some((p) => p.test(s))) {
      put([raw])
      continue
    }
    const [name, args] = command(s)
    if (/^read$/i.test(name) && args.length) {
      const file = target(reads, args[0])
      if (!file) throw new Unreadable(`line ${i}: nothing to read`)
      const a = args[1] ? labelled(reads[file], args[1]) : 1
      const b = args[2] ? labelled(reads[file], args[2]) : reads[file].length
      const key = `${file} ${a} ${b}`
      if (a === null || b === null || inside.includes(key)) throw new Unreadable(`line ${i}: nothing to read`)
      put([`#>> ${s}`, ...flatten(reads[file], reads, a, b, [...inside, key]), '#<<'])
    } else if (/^repeat$/i.test(name)) {
      let depth = 0
      let close = 0
      for (let j = i + 1; j <= last && !close; j++) {
        const t = lines[j - 1].trim()
        if (!t || t[0] === '#' || FRAME.test(t)) continue
        const other = command(t)[0].toLowerCase()
        if (other === 'repeat') depth++
        else if (other === 'endrepeat' && depth-- === 0) close = j
      }
      if (!close || !/^\d+$/.test(args[0] ?? '')) throw new Unreadable(`line ${i}: Repeat without an end`)
      const body = flatten(lines, reads, i + 1, close - 1, inside)
      put([`#>> ${s}`])
      for (let n = 1; n <= +args[0]; n++) put([`# ${n}/${args[0]}`, ...body])
      put(['#<<'])
      i = close
    } else put(['#! ' + s])
  }
  return out
}

/* ---------- the stick ---------- */
type Mode = 'Ignore' | 'Circle' | 'Square' | 'Precise'
const MODES: Mode[] = ['Ignore', 'Circle', 'Square', 'Precise']
const single = Math.fround
const DEAD_ZONE = 0.239532471
const FULL = 32767
const LOWEST = 7849
const WEAKEST = single(0.25 * (1 - DEAD_ZONE) * (1 - DEAD_ZONE))

/** The shortest text that reads back as this single, the way C# writes it. */
export function singleText(value: number) {
  let digits = 1
  while (digits < 9 && single(+value.toPrecision(digits)) !== value) digits++
  const size = Math.abs(value)
  if (size >= 1e-5 && size < 1e15) return String(+value.toPrecision(digits))
  const [digit, power] = value.toExponential(digits - 1).split('e')
  return `${digit}E${power[0]}${power.slice(1).padStart(2, '0')}`
}
const toEven = (x: number) => {
  const down = Math.floor(x)
  const rest = x - down
  return rest < 0.5 || (rest === 0.5 && down % 2 === 0) ? down : down + 1
}
/** The stick position with these whole numbers whose angle is the closest. */
function closest(x: number, y: number, precision: number, top: number): [number, number] {
  if (y < 1e-10) return [top, 0]
  const slope = y / x
  const edge = top / FULL
  let least = slope
  let best: [number, number] = [top, 0]
  for (let sy = LOWEST; ; sy++) {
    const ys = sy / FULL - DEAD_ZONE
    const xx = Math.min(DEAD_ZONE + (x / y) * ys, edge)
    const at = Math.floor(xx * FULL)
    for (const sx of at < top ? [at, at + 1] : [at]) {
      const xs = sx / FULL - DEAD_ZONE
      const error = Math.abs(ys / xs - slope)
      if (xs * xs + ys * ys >= WEAKEST && (error < least || error <= precision)) {
        least = error
        best = [sx, sy]
      }
    }
    if (xx >= edge) return best
  }
}
function pushed(x: number, y: number, precision: number, limit: number, mode: Mode): [number, number] {
  if (x < 0) {
    const [a, b] = pushed(-x, y, precision, limit, mode)
    return [-a, b]
  }
  if (y < 0) {
    const [a, b] = pushed(x, -y, precision, limit, mode)
    return [a, -b]
  }
  if (x < y) {
    const [a, b] = pushed(y, x, precision, limit, mode)
    return [b, a]
  }
  if (mode === 'Ignore') return [x, y]
  const whole = (f: number) => toEven((f * (1 - DEAD_ZONE) + DEAD_ZONE) * FULL)
  let stick: [number, number]
  if (mode === 'Circle') stick = [whole(x), whole(y)]
  else if (mode === 'Square')
    stick = x === 0 ? [0, 0] : [whole(single(x / x)), whole(single(y / x))] // x is the larger one
  else {
    const top = Math.floor(Math.min(Math.max(single(limit * FULL), LOWEST), FULL) + 0.5)
    stick = closest(x, y, precision, top)
  }
  const back = (s: number) => single(Math.max(s / FULL - DEAD_ZONE, 0) / (1 - DEAD_ZONE))
  return [back(stick[0]), back(stick[1])]
}
const STRAIGHT = new Map([
  [0, [0, 1]],
  [90, [1, 0]],
  [180, [0, -1]],
  [270, [-1, 0]],
  [360, [0, 1]],
])
/** What `F,angle,magnitude` writes to the stick, as the simulator reads it. Clockwise from up, y up. */
export function stick(angle: number, magnitude = 1, mode: Mode = 'Ignore') {
  const a = single(Math.min(Math.max(angle, 0), 360))
  const m = single(Math.min(Math.max(magnitude, 0), 1))
  const digits = /\d+\.\d*/.exec(singleText(a))?.[0].length ?? 0
  const precision = a === 0 ? single(1e-6) : single(+`0.5E-${digits + 2}`)
  const [sx, sy] = STRAIGHT.get(a) ?? [
    single(Math.sin((a / 180) * Math.PI)),
    single(Math.cos((a / 180) * Math.PI)),
  ]
  const [x, y] = mode === 'Precise' ? [sx, sy] : [single(sx * m), single(sy * m)]
  return pushed(x, y, precision, m, mode)
    .map((v) => (v === 0 ? '0' : singleText(v)))
    .join(':')
}

/* ---------- frames ---------- */
/** Buttons of the game that each key of CelesteTAS is bound to, in the letters of the simulator. */
const BUTTONS: Record<string, string[]> = {
  L: ['L'],
  R: ['R'],
  U: ['U'],
  D: ['D'],
  J: ['J', 'C'],
  K: ['K'],
  X: ['X', 'T', 'B'],
  C: ['Y', 'B'],
  Z: ['Z'],
  V: ['V'],
  G: ['G'],
  H: ['G'],
  S: ['P'],
  O: ['C'],
  N: ['N', 'T'],
}
/** Buttons that two keys press. */
const SHARED = Object.entries(
  Object.entries(BUTTONS).reduce<Record<string, string[]>>((all, [key, buttons]) => {
    for (const b of buttons) (all[b] ??= []).push(key)
    return all
  }, {}),
).filter(([, keys]) => keys.length > 1)
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/
const MENU = /^\s*1\s*,\s*J\s*,\s*F\s*,\s*180\s*$/i
/** Frames the screen takes to go black after Save and Quit is confirmed. */
const LEAVING = 31

/** One frame: the keys in the order they are written, then the stick. */
type Held = { keys: string[]; stick?: string; /** Not something the simulator can press. */ odd?: true }
export type Source = {
  frames: Held[]
  /** The flat line each frame comes from. */
  lines: number[]
  /** Where the level is left and entered again: how many frames came before. */
  leaves: number[]
  /** Frames the file does not have. The simulator picks from a menu and confirms in two steps. */
  added: number[]
}

function press(content: string, mode: Mode): [count: number, held: Held] {
  const [n, ...parts] = content.split(',').map((t) => t.trim())
  if (!/^\d+$/.test(n)) return [0, { keys: [] }]
  const keys = new Set<string>()
  let push: string | undefined
  let odd = false
  for (let i = 0; i < parts.length; i++) {
    const key = parts[i].toUpperCase()
    if (key === 'F') {
      const next = () => (NUMBER.test(parts[i + 1] ?? '') ? +parts[++i] : undefined)
      const angle = next()
      push = stick(angle ?? 0, angle === undefined ? 1 : (next() ?? 1), mode)
    } else if (key) {
      odd ||= !(key in BUTTONS)
      keys.add(key)
    }
  }
  if (push && ['L', 'R', 'U', 'D'].some((k) => keys.has(k))) odd = true
  return [+n, { keys: [...keys], ...(push && { stick: push }), ...(odd && { odd }) }]
}

/** Every frame of a flat file, from one of its lines on. What was set before that line still counts. */
export function frames(flat: string[], from = 1): Source {
  const out: Source = { frames: [], lines: [], leaves: [], added: [] }
  let mode: Mode = 'Ignore'
  let pausing = 'input'
  /** Inside StunPause: frames until the game is paused again, and what SkipInput asked for. */
  let stun: { left: number; next: boolean; skip: number; wait: number } | undefined
  const add = (held: Held, n: number, line: number) => {
    if (out.frames.length + n > MOST.frames) throw new Unreadable('too many frames')
    for (let i = 0; i < n; i++) {
      out.frames.push(held)
      out.lines.push(line)
    }
  }
  /** Pauses and goes on: one frame to open the menu, ten to confirm, a jump that is held stays held. */
  const pause = (line: number) => {
    const held = new Set(out.frames.at(-1)?.keys)
    const keep = held.has('J') ? (held.has('K') ? ['J', 'K'] : ['J']) : held.has('K') ? ['K', 'O'] : ['O']
    add({ keys: ['S', 'N'] }, 1, line)
    add({ keys: keep }, 10, line)
  }
  const cannot = (line: number, what: string): never => {
    throw new Unreadable(`flat line ${line}: ${what}`)
  }
  flat.forEach((text, i) => {
    const line = i + 1
    const content = text.split('#', 1)[0].trim()
    if (!content || TIMING.test(content)) return
    const analog = /^Analog(?:ue)?Mode[\s,]+(\w+)\s*$/i.exec(content)?.[1].toLowerCase()
    if (analog) {
      mode = MODES.find((m) => m.toLowerCase() === analog) ?? cannot(line, 'unknown AnalogMode')
      return
    }
    const m = new RegExp(KEEP.source + '[\\s,]*(.*)$', 'i').exec(content)
    if (m) {
      const args = m[2].split(/[\s,]+/).filter(Boolean)
      const name = m[1].toLowerCase()
      if (name === 'stunpausemode') pausing = args[0]?.toLowerCase() ?? ''
      if (line < from || name === 'stunpausemode') return
      if (name === 'stunpause') {
        if (stun || (args[0]?.toLowerCase() ?? pausing) !== 'input') cannot(line, 'StunPause')
        stun = { left: 2, next: false, skip: 0, wait: 0 }
        pause(line)
      } else if (name === 'endstunpause') {
        if (!stun) cannot(line, 'EndStunPause')
        stun = undefined
      } else if (name === 'saveandquitreenter') {
        if (stun) cannot(line, 'SaveAndQuitReenter')
        add({ keys: [] }, LEAVING, line)
        out.leaves.push(out.frames.length)
      } else {
        if (!stun || !args.every((a) => /^\d+$/.test(a)) || args[0] === '0') return cannot(line, 'SkipInput')
        Object.assign(stun, { next: !args.length, skip: +(args[0] ?? 0), wait: +(args[1] ?? 0) })
      }
      return
    }
    if (line < from) return
    if (MENU.test(content)) {
      const after = flat.slice(line).find((l) => l.trim() && l.trim()[0] !== '#')
      if (/^saveandquitreenter/i.test(after?.trim() ?? '')) {
        add(press('1,F,180', mode)[1], 1, line)
        out.added.push(out.frames.length)
        add({ keys: ['D', 'J'] }, 1, line)
        return
      }
    }
    const [n, held] = press(content, mode)
    if (!stun || stun.next) {
      if (stun) stun.next = false
      add(held, n, line)
      return
    }
    for (let k = 0; k < n; k++) {
      if (stun.skip > 0 && --stun.wait === -1) {
        stun.left += stun.skip
        stun.skip = stun.wait = 0
      }
      if (stun.left === 0) {
        pause(line)
        stun.left = 2
      }
      add(held, 1, line)
      stun.left--
    }
  })
  if (stun) throw new Unreadable('StunPause without an end')
  return out
}

/** Two keys can press the same button, and the game sees a press when the second goes down while the first is
 *  held. The simulator has one letter for the button, so it is let go one frame before. */
function presses(held: Held[], letters: string[][]) {
  for (const [button, keys] of SHARED) {
    let before: string[] = []
    let pressed = false
    held.forEach((h, i) => {
      const now = keys.filter((k) => h.keys.includes(k))
      const down = now.some((k) => !before.includes(k))
      if (down && i && !pressed) letters[i - 1] = letters[i - 1].filter((l) => l !== button)
      before = now
      pressed = down
    })
  }
}
/** Frames as the simulator takes them: ["12,R", "1,R,J,C", …]. Stops before one it cannot press. */
export function inputs(s: Pick<Source, 'frames' | 'leaves'>, from = 0) {
  const odd = s.frames.findIndex((h, i) => i >= from && h.odd)
  const end = odd < 0 ? s.frames.length : odd
  const out: string[] = []
  for (let at = from; at < end;) {
    const to = Math.min(s.leaves.find((n) => n > at) ?? end, end)
    // One more, because its press is told on the frame before it.
    const held = s.frames.slice(at, to + 1)
    const letters = held.map((h) => [...new Set(h.keys.flatMap((k) => BUTTONS[k] ?? []))])
    presses(held, letters)
    let last = ''
    let n = 0
    const put = () => n && out.push(last ? `${n},${last}` : `${n}`)
    for (let i = 0; i < to - at; i++) {
      const keys = [...letters[i], ...(held[i].stick ? ['A:' + held[i].stick] : [])].join(',')
      if (keys !== last || !n) {
        put()
        last = keys
        n = 0
      }
      n++
    }
    put()
    at = to
  }
  return { inputs: out, whole: odd < 0 }
}
