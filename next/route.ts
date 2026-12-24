// A route in one room, unpacked: where the player is on every frame, and what the status panel says.
import type { Piece } from './api.js'
import { AUTO, action, book, type Book } from './keys.js'
import type { Line } from './core.js'

/** Row r of the picture shows what was pressed on frame r - 1. */
export const LAG = 1

export type Route = Piece & {
  /** Position with sub-pixels. */
  x: number[]
  y: number[]
  rows: number
  /** Frames of the chapter timer since entering the room. */
  timed: number[]
  states: string[]
  jumpOn: Map<number, string>
  jumps: number[]
  dashes: number[]
  keys: Book
}
const sums = (deltas: number[]) => {
  let v = 0
  return deltas.map((d) => (v += d))
}
export function unpack(p: Piece, lines: Line[], rows: string[], at: number[]): Route {
  const px = sums(p.px)
  const py = sums(p.py)
  const n = px.length
  const timed = [0]
  for (let i = 1; i < n; i++) timed[i] = timed[i - 1] + +p.t[i - 1]
  // The visit starts and ends a few frames away from the label, so some lines belong to the next room.
  const row = new Map(at.map((line, i) => [line, i]))
  const { b, put } = book(rows)
  for (const [frames, line] of p.runs) {
    const keys = line < 0 ? AUTO : lines[line][0].trim().replace(/^\d+\s*,?/, '')
    put(row.get(line) ?? -1, frames, keys.trim())
  }
  const dash = [...p.pn.d]
  return {
    ...p,
    px,
    py,
    x: px.map((v, i) => v + p.sx[i]),
    y: py.map((v, i) => v + p.sy[i]),
    rows: n,
    timed,
    states: p.st.flatMap(([frames, state]) => Array<string>(frames).fill(state)),
    jumpOn: new Map(p.pn.jk),
    jumps: p.pn.jk.map(([r]) => r).filter(Boolean),
    dashes: dash.flatMap((c, i) =>
      i && parseInt(String(c), 36) > parseInt(String(dash[i - 1]), 36) ? [i] : [],
    ),
    keys: b,
  }
}
/** The entry of a [row, …] list in force on a row. */
export function last<T extends [number, ...unknown[]]>(runs: T[], row: number): T | undefined {
  let a = 0
  let b = runs.length - 1
  while (a < b) {
    const m = (a + b + 1) >> 1
    if (runs[m][0] <= row) a = m
    else b = m - 1
  }
  return runs[a] && runs[a][0] <= row ? runs[a] : undefined
}

const STATE: Record<string, string> = {
  Normal: '普通',
  Dash: '冲刺',
  Climb: '攀爬',
  Swim: '游泳',
  Boost: '泡泡',
  RedDash: '红泡泡',
  Launch: '弹飞',
  Pickup: '拾取',
  DreamDash: '梦境冲刺',
  StarFly: '羽毛',
  SummitLaunch: '山顶弹射',
  Attract: '被吸住',
  Dummy: '剧情',
  HitSquash: '撞扁',
  IntroJump: '跳进房间',
  IntroRespawn: '重生',
  IntroWakeUp: '醒来',
  none: '没有人物',
}
type Runs = [row: number, value: any][]
/** A count of frames written as one character. */
const frames = (v: Route, k: string, r: number) => parseInt((v.pn[k] as string)[r], 36)
const value = (v: Route, k: string, r: number) => {
  const runs = v.pn[k] as Runs
  return (last(runs, r) ?? runs[0] ?? [0, 0])[1]
}
const two = (x: number) => x.toFixed(2)
const left = (n: number) => (n > 0 ? String(n) : '')
/** Text, or text in grey. null is the sub-pixel square. */
export type Cell = string | { faint: string }

/** Items, order and rounding follow the panel of Celeste Studio (CelesteTAS 3.47.1). */
export const PANEL: [name: string, what: string, cell: ((v: Route, r: number) => Cell) | null][] = [
  [
    '按键',
    '',
    (v, r) => {
      const keys = v.keys.typed[r - LAG] ?? ''
      return !keys ? '不按' : keys === AUTO ? action(keys) : `${keys}　${action(keys)}`
    },
  ],
  ['Pos', '位置', (v, r) => `${v.x[r].toFixed(8)}\n${v.y[r].toFixed(8)}`],
  ['亚像素', '', null],
  ['Speed', '速度', (v, r) => `${two(v.vx[r])}, ${two(v.vy[r])}`],
  [
    'Vel',
    '实际移动',
    (v, r) => {
      const [x, y] = r ? [v.x[r - 1], v.y[r - 1]] : v.x0
      return `${two((v.x[r] - x) * 60)}, ${two((v.y[r] - y) * 60)}`
    },
  ],
  [
    'Retained',
    '保留速度',
    (v, r) => {
      const n = frames(v, 'r', r)
      return n ? `${n}，${two(value(v, 'rv', r))}` : ''
    },
  ],
  [
    'LiftBoost',
    '平台速度',
    (v, r) => {
      const n = frames(v, 'l', r)
      return n ? `${n}，${[value(v, 'lb', r)].flat().map(two).join(', ')}` : ''
    },
  ],
  ['Stamina', '体力', (v, r) => two(value(v, 's', r))],
  [
    'Wall',
    '能蹬的墙',
    (v, r) => [v.pn.wr[r] === '1' ? 'R 右' : '', v.pn.wl[r] === '1' ? 'L 左' : ''].filter(Boolean).join('，'),
  ],
  ['状态', '', (v, r) => `St${v.states[r]} ${STATE[v.states[r]] || ''}`],
  ['Frozen', '冻结', (v, r) => left(frames(v, 'z', r))],
  ['CanDash', '能冲刺', (v, r) => (v.pn.cd[r] === '1' ? '能' : '')],
  ['DashCD', '冲刺冷却', (v, r) => left(frames(v, 'd', r))],
  ['剩余冲刺', '', (v, r) => v.d[r]],
  ['Coyote', '狼跳', (v, r) => left(frames(v, 'c', r))],
  [
    '起跳',
    '',
    (v, r) => {
      const now = v.jumpOn.get(r)
      if (now) return now
      const before = frames(v, 'j', r) ? last(v.pn.jk, r) : undefined
      return before ? { faint: `${before[1]}，${r - before[0]} 帧前` } : ''
    },
  ],
  ['Jump', '按住跳', (v, r) => left(frames(v, 'j', r))],
  [
    'MaxFall',
    '下落上限',
    (v, r) => (v.states[r] === 'Normal' && v.vy[r] > 0 ? String(+value(v, 'mf', r)) : ''),
  ],
  [
    'ForceMove',
    '强制走动',
    (v, r) => {
      const n = frames(v, 'm', r)
      const way = value(v, 'mv', r)
      return n ? `${way > 0 ? 'R 右' : way < 0 ? 'L 左' : 'N 不动'}，${n}` : ''
    },
  ],
  ['计时', '进房起', (v, r) => String(v.timed[r])],
]
