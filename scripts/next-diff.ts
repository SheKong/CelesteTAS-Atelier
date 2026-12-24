// Which lines of the official files a changed .tas replaces, as blocks that stay inside one room.
import { INP, READ, TIME, clock, flat, rooms, type Line, type Reads } from '../next/core.js'
import { pad } from '../next/keys.js'
import { check } from '../server/core.js'

export type Block = {
  room: string
  file: string
  /** Lines from…to of `file` are replaced by `new`. */
  from: number
  to: number
  old: string[]
  new: string[]
}
/** A chapter's official files: the main one by name, the others by the name `Read` uses. */
export type Files = { name: string; lines: string[]; reads: Reads }

const LABEL = /^\s*#\s*lvl_(.+?)\s*$/i
const isInput = (s: string) => INP.test(s)
const isLabel = (s: string) => LABEL.test(s)

/** Longest-match-first comparison (Ratcliff and Obershelp), the way Python's difflib does it. */
function changes(a: string[], b: string[]) {
  const where = new Map<string, number[]>()
  b.forEach((line, j) => where.set(line, [...(where.get(line) ?? []), j]))
  const longest = (alo: number, ahi: number, blo: number, bhi: number) => {
    let best = [alo, blo, 0]
    let before = new Map<number, number>()
    for (let i = alo; i < ahi; i++) {
      const row = new Map<number, number>()
      for (const j of where.get(a[i]) ?? []) {
        if (j < blo) continue
        if (j >= bhi) break
        const k = (before.get(j - 1) ?? 0) + 1
        row.set(j, k)
        if (k > best[2]) best = [i - k + 1, j - k + 1, k]
      }
      before = row
    }
    return best
  }
  const matches: number[][] = []
  const todo = [[0, a.length, 0, b.length]]
  while (todo.length) {
    const [alo, ahi, blo, bhi] = todo.pop()!
    const [i, j, k] = longest(alo, ahi, blo, bhi)
    if (!k) continue
    matches.push([i, j, k])
    if (alo < i && blo < j) todo.push([alo, i, blo, j])
    if (i + k < ahi && j + k < bhi) todo.push([i + k, ahi, j + k, bhi])
  }
  matches.sort((x, y) => x[0] - y[0] || x[1] - y[1])
  const out: [a0: number, a1: number, b0: number, b1: number][] = []
  let i = 0
  let j = 0
  for (const [x, y, k] of [...matches, [a.length, b.length, 0]]) {
    if (i < x || j < y) out.push([i, x, j, y])
    i = x + k
    j = y + k
  }
  return out
}

export function diff(official: Files, ours: string[]): Block[] {
  // A Read that both have stays closed. One that our file opened, or shortened, is opened on both sides.
  const plain = (l: string) => l.replace(/\s/g, '')
  const open = (list: string[], other: string[]) => {
    const kept = new Set(other.map(plain))
    return list.flatMap((l, n): Line[] =>
      READ.test(l) && !kept.has(plain(l))
        ? flat([l], official.reads, official.name)
        : [[l, official.name, n + 1]],
    )
  }
  const lines = open(official.lines, ours)
  const a = lines.map((l) => l[0].trimEnd())
  const b = open(ours, official.lines).map((l) => l[0].trimEnd())
  const near: [number, number, number, number][] = []
  for (const [a0, a1, b0, b1] of changes(a, b)) {
    const last = near[near.length - 1]
    if (last && a0 - last[1] <= 3) {
      last[1] = a1
      last[3] = b1
    } else near.push([a0, a1, b0, b1])
  }
  const skip = (s: string) => !s.trim() || TIME.test(s)
  const out: Block[] = []
  for (let [a0, a1, b0, b1] of near) {
    while (a1 > a0 && !isInput(a[a1 - 1]) && !isLabel(a[a1 - 1])) a1--
    while (b1 > b0 && !isInput(b[b1 - 1]) && !isLabel(b[b1 - 1])) b1--
    // A block can run from one file into the next where a Read ends: cut it at the label there.
    const cuts = [a0]
    for (let i = a0 + 1; i < a1; i++) if (lines[i][1] !== lines[i - 1][1]) cuts.push(i)
    const pieces: [number, number, number, number][] = []
    let from = b0
    cuts.forEach((start, n) => {
      const end = cuts[n + 1] ?? a1
      let stop = b1
      let next = b1
      if (cuts[n + 1] !== undefined) {
        const label = a.slice(end, a1).find(isLabel)
        check(label, 'NO_LABEL_WHERE_THE_FILE_CHANGES')
        const hits = b.flatMap((l, j) => (j >= b0 && j < b1 && l.trim() === label.trim() ? [j] : []))
        check(hits.length, 'NO_LABEL_WHERE_THE_FILE_CHANGES')
        stop = hits[0]
        next = hits[hits.length - 1]
      }
      pieces.push([start, end, from, stop])
      from = next
    })
    for (const [i0, i1, j0, j1] of pieces) {
      // and at every label both sides have, so that a block stays inside one room.
      let p = i0
      let q = j0
      const parts: [number, number, number, number][] = []
      for (let i = i0; i < i1; i++) {
        if (!isLabel(a[i])) continue
        let j = q
        while (j < j1 && b[j].trim() !== a[i].trim()) j++
        if (j < j1 && (i > p || j > q)) {
          parts.push([p, i, q, j])
          p = i
          q = j
        }
      }
      parts.push([p, i1, q, j1])
      for (const [x0, x1, y0, y1] of parts) {
        const old = a.slice(x0, x1)
        const put = b.slice(y0, y1)
        if (!old.length) continue
        const [, file, line] = lines[x0]
        let shift = 0
        const same = (x?: string, y?: string) => x !== undefined && y !== undefined && x.trim() === y.trim()
        const tail = (list: string[]) => list[list.length - 1]
        while (old.length && put.length && skip(tail(old)) && skip(tail(put))) {
          old.pop()
          put.pop()
        }
        while (put.length && skip(tail(put)) && !(old.length && skip(tail(old)))) put.pop()
        while (old.length && skip(tail(old)) && !put.length) old.pop()
        const head = () => {
          while (old.length && put.length && same(old[0], put[0])) {
            old.shift()
            put.shift()
            shift++
          }
        }
        head()
        while (old.length && !old[0].trim() && put.length) {
          old.shift()
          shift++
        }
        while (put.length && old.length && !put[0].trim()) put.shift()
        head()
        while (old.length && put.length && same(tail(old), tail(put))) {
          old.pop()
          put.pop()
        }
        while (old.length && !tail(old).trim()) old.pop()
        if (![...old, ...put].some(isInput)) continue // only the timing line, or a label
        out.push({
          room: '',
          file,
          from: line + shift,
          to: line + shift + old.length - 1,
          old: old.map((s) => s.trim()),
          new: put.map((s) => s.trim()),
        })
      }
    }
  }
  const home = rooms(flat(official.lines, official.reads, official.name))
  for (const block of out) {
    const room = home.find(
      (r) => r.file === block.file && r.line <= block.from && block.from <= r.line + r.raw.length,
    )
    check(room, 'BLOCK_OUTSIDE_ANY_ROOM')
    block.room = room.id
  }
  return out
}

/** The official files with these blocks put in, frame counts padded as Celeste Studio writes them. */
export function apply(official: Files, blocks: Block[]): Files {
  const put = (name: string, lines: string[]) => {
    const out = [...lines]
    for (const b of blocks.filter((b) => b.file === name).sort((x, y) => y.from - x.from)) {
      const old = out.slice(b.from - 1, b.to).map((l) => l.trim())
      check(JSON.stringify(old) === JSON.stringify(b.old), 'BLOCK_DOES_NOT_FIT')
      out.splice(b.from - 1, b.old.length, ...b.new.map(pad))
    }
    return out
  }
  return {
    name: official.name,
    lines: put(official.name, official.lines),
    reads: Object.fromEntries(Object.entries(official.reads).map(([name, l]) => [name, put(name, l)])),
  }
}
/** The same as one file a player can run: a Read is opened only when a block falls inside it. */
export function whole(official: Files, blocks: Block[], before: number, after: number) {
  const done = apply(official, blocks)
  const inside = new Set(blocks.map((b) => b.file).filter((f) => f !== official.name))
  const out = done.lines.flatMap((l) => {
    const m = READ.exec(l)
    return m && inside.has(m[1] + '.tas') ? flat([l], done.reads, done.name).map((x) => x[0]) : [l]
  })
  let timed = 0
  const text = out.map((l) => {
    if (+(TIME.exec(l)?.[4] ?? -1) !== before) return l
    timed++
    return `${l.split(':')[0]}: ${clock(after)}(${after})`
  })
  check(timed === 1, 'TIMING_LINE_NOT_FOUND')
  return text
}
