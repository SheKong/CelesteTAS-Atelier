// Keys: what a line of a .tas file does, which frames each line covers, and how two versions line up.
import { INP, norm } from './core.js'

/* The keys as CelesteTAS writes them. Two letters for one action are two keys bound to it. */
const ACT: Record<string, string> = {
  J: '跳1',
  K: '跳2',
  X: '冲刺1',
  C: '冲刺2',
  Z: '蹲冲1',
  V: '蹲冲2',
  G: '抓1',
  H: '抓2',
  S: '暂停',
  Q: '快速重来',
  N: '日志',
  O: '确认',
}
const DIR: Record<string, string> = { L: '左', R: '右', U: '上', D: '下' }
/** A frame the pause command adds by itself. */
export const AUTO = '*'

/** `R,X` in words: 右，冲刺1. */
export function action(keys: string) {
  if (!keys) return '不按'
  if (keys === AUTO) return 'StunPause 自动补的暂停'
  const out: string[] = []
  const held: string[] = []
  const p = keys.split(',').map((x) => x.trim().toUpperCase())
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (DIR[c]) held.push(c)
    else if (c === 'F') {
      out.push(`摇杆 ${p[++i] ?? ''} 度`)
      if (p[i + 1] && !isNaN(+p[i + 1])) i++
    } else if (/^[AM][LRUD]+$/.test(c)) {
      const way = [...c.slice(1)].map((x) => DIR[x]).join('')
      out.push((c[0] === 'A' ? '只管冲刺方向：' : '只管走动方向：') + way)
    } else out.push(ACT[c] || c)
  }
  const pick = (s: string) =>
    held
      .filter((c) => s.includes(c))
      .map((c) => DIR[c])
      .join('')
  const way = pick('LR') + pick('UD')
  if (way) out.unshift(way)
  return out.join('，')
}
/** Frame counts are padded, as Celeste Studio does. */
export const pad = (line: string) => line.replace(/^\d+/, (n) => n.padStart(4))
const count = (line: string) => +(/^\s*(\d+)/.exec(line) || [0, 0])[1]

/** The lines of a room and the frames each of them covers. */
export type Book = {
  /** `end` is -1 for a line that is never pressed. */
  rows: { text: string; start: number; end: number }[]
  /** Keys of every frame, in one spelling, */
  keys: string[]
  /** and as written. */
  typed: string[]
  spans: [start: number, end: number][]
  /** Rows of the picture: one more than there are frames. */
  count: number
}
export function book(raw: string[]) {
  const b: Book = {
    rows: raw.map((text) => ({ text, start: -1, end: -1 })),
    keys: [],
    typed: [],
    spans: [],
    count: 1,
  }
  const put = (row: number, frames: number, keys: string) => {
    const start = b.keys.length
    const same = keys === AUTO ? keys : norm(keys)
    for (let i = 0; i < frames; i++) {
      b.keys.push(same)
      b.typed.push(keys)
    }
    const end = b.keys.length
    b.spans.push([start, end])
    b.count = end + 1
    if (b.rows[row]) {
      if (b.rows[row].start < 0) b.rows[row].start = start
      b.rows[row].end = end
    }
  }
  return { b, put }
}
/** Which frames each line covers, counted from the text alone. */
export function fromText(raw: string[]) {
  const { b, put } = book(raw)
  const loops: [start: number, left: number][] = []
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i]
    const m = INP.exec(s)
    if (m) put(i, +m[1], (m[2] || '').trim())
    else if (/^Repeat[ ,]+\d+/i.test(s)) loops.push([i, +s.match(/\d+/)![0]])
    else if (/^EndRepeat/i.test(s) && loops.length) {
      const loop = loops[loops.length - 1]
      if (--loop[1] > 0) i = loop[0]
      else loops.pop()
    }
  }
  return b
}

/** For every frame of one side, the frame of the other side with the same keys, or -1. */
export type Match = { a: Int32Array; b: Int32Array }
/** The same start and end are taken off, the longest common run is found in between, and matches that
 *  are too short to mean anything are dropped. */
export function match(x: string[], y: string[]): Match {
  const m = new Int32Array(y.length).fill(-1)
  let s = 0
  while (s < x.length && s < y.length && x[s] === y[s]) {
    m[s] = s
    s++
  }
  let e = 0
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) {
    m[y.length - 1 - e] = x.length - 1 - e
    e++
  }
  const p = x.length - s - e
  const q = y.length - s - e
  if (p > 0 && q > 0) {
    const w = q + 1
    const t = new Int16Array((p + 1) * w)
    for (let i = p - 1; i >= 0; i--)
      for (let j = q - 1; j >= 0; j--)
        t[i * w + j] =
          x[s + i] === y[s + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
    for (let i = 0, j = 0; i < p && j < q;)
      if (x[s + i] === y[s + j]) m[s + j++] = s + i++
      else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++
      else j++
    for (let j = s; j < y.length - e;) {
      let k = j
      while (k < y.length - e && m[k] >= 0 && (k === j || m[k] === m[k - 1] + 1)) k++
      if (k === j) {
        j++
        continue
      }
      if (k - j < 14 && j > s && k < y.length - e) m.fill(-1, j, k)
      j = k
    }
  }
  const back = new Int32Array(x.length).fill(-1)
  m.forEach((v, j) => {
    if (v >= 0) back[v] = j
  })
  return { a: back, b: m }
}

/**
 * One side of the two lists. A line counts as changed when its frame count or its keys differ from the
 * line across. Unchanged stretches are folded unless `whole` is set.
 */
export function list(
  el: HTMLElement,
  side: Book,
  other: Book,
  m: Int32Array,
  numbers: number[] | null,
  whole: boolean,
) {
  const owner = new Int32Array(other.keys.length).fill(-1)
  other.rows.forEach((r, i) => {
    for (let k = r.start; k >= 0 && k < r.end; k++) owner[k] = i
  })
  const changed = side.rows.map(({ text, start, end }) => {
    if (start < 0) return false
    for (let i = start; i < end; i++) if (m[i] < 0 && side.keys[i] !== AUTO) return true
    const j = owner[m[start]]
    return j >= 0 && count(other.rows[j].text) !== count(text)
  })
  const near = (i: number) => whole || changed[i] || changed[i - 1] || changed[i + 1]
  const out: HTMLElement[] = []
  const add = (n: string, text: string, is: boolean, act: string) => {
    const s = document.createElement('span')
    s.className = is ? 'c' : act ? '' : 'm'
    const no = document.createElement('i')
    const line = document.createElement('u')
    no.textContent = n
    line.textContent = text
    s.append(no, line)
    if (act) {
      const b = document.createElement('b')
      b.textContent = act
      s.append(b)
    }
    out.push(s)
  }
  for (let i = 0; i < side.rows.length;) {
    if (near(i)) {
      const { text } = side.rows[i]
      const p = INP.exec(text)
      const n = numbers ? String(numbers[i] ?? '') : ''
      add(n, p ? pad(text) : text, changed[i], p ? action((p[2] || '').trim()) : '')
      i++
      continue
    }
    let k = i
    while (k < side.rows.length && !near(k)) k++
    add('', `… 相同 ${k - i} 行`, false, '')
    i = k
  }
  el.classList.toggle('nonum', !numbers)
  el.replaceChildren(...out)
}

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Without permission, or not over https: the old way still works in most browsers.
    const area = document.createElement('textarea')
    area.value = text
    area.style.cssText = 'position:fixed;opacity:0'
    document.body.append(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}
