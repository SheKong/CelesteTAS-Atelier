// Things in a room, drawn as simple shapes on top of their boxes, so that a box never hides them.
import type { Entity } from './api.js'

const flat = (e: Entity) => (e.b[0][0] === '圆' ? [0, 0, 0, 0] : (e.b[0] as number[]))
type Draw = (
  g: CanvasRenderingContext2D,
  at: { e: Entity; x: number; y: number; w: number; h: number; bx: number; by: number },
) => void

const ring = (g: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  g.moveTo(x + r, y)
  g.arc(x, y, r, 0, 7)
}
const star = (g: CanvasRenderingContext2D, x: number, y: number, inner: number, outer: number, n: number) => {
  for (let i = 0; i < n * 2; i++) {
    const a = (i * Math.PI) / n + 0.2
    const r = i % 2 ? inner : outer
    g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r)
  }
  g.closePath()
}
const frame: Draw = (g, { bx, by, w, h }) => g.strokeRect(bx + 1.5, by + 1.5, w - 3, h - 3)
const spikes: Draw = (g, { e, x, y, w, h }) => {
  if (!e.d) return
  const along = e.d === 'Up' || e.d === 'Down'
  const k = e.d === 'Up' || e.d === 'Left' ? -6 : 6
  g.beginPath()
  for (let i = 0; i < (along ? w : h); i += 4)
    if (along) {
      g.moveTo(x + i + 0.3, y)
      g.lineTo(x + i + 2, y + k)
      g.lineTo(x + i + 3.7, y)
    } else {
      g.moveTo(x, y + i + 0.3)
      g.lineTo(x + k, y + i + 2)
      g.lineTo(x, y + i + 3.7)
    }
  g.fill()
}
const spring: Draw = (g, { e, x, y }) => {
  const side = e.d === 'WallRight' ? -1 : 1
  const at = (a: number, b: number) =>
    (e.d === 'Floor' ? [x + a, y - b] : [x + side * b, y + a]) as [number, number]
  const bar = (b: number, n: number) => {
    const [p, q] = at(-8, b)
    const [r, s] = at(8, b + n)
    g.fillRect(Math.min(p, r), Math.min(q, s), Math.abs(r - p), Math.abs(s - q))
  }
  bar(0, 1.4)
  bar(4.4, 1.6)
  g.beginPath()
  for (let i = 0; i <= 6; i++) g[i ? 'lineTo' : 'moveTo'](...at(-6 + i * 2, i % 2 ? 4.4 : 1.4))
  g.stroke()
}
const platform: Draw = (g, { x, y, w }) => {
  g.fillRect(x, y, w, 2)
  for (const i of [2, w - 4]) g.fillRect(x + i, y + 2, 2, 2.5)
}
const crystal: Draw = (g, { x, y }) => {
  g.beginPath()
  star(g, x, y, 4.2, 8.2, 8)
  g.stroke()
}
const dust: Draw = (g, { x, y }) => {
  g.beginPath()
  ring(g, x, y, 5)
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6
    g.moveTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5)
    g.lineTo(x + Math.cos(a + 0.25) * 8.4, y + Math.sin(a + 0.25) * 8.4)
  }
  g.stroke()
}
/** An arrow head pointing up, for things that throw or carry you up. */
const up = (g: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  g.moveTo(x - r, y + r)
  g.lineTo(x, y)
  g.lineTo(x + r, y + r)
}

const DRAW: Record<string, Draw> = {
  Spikes: spikes,
  TriggerSpikes: spikes,
  Spring: spring,
  JumpthruPlatform: platform,
  MovingPlatform: platform,
  SinkingPlatform: platform,
  FallingBlock: frame,
  CassetteBlock: frame,
  SwitchGate: frame,
  TempleGate: frame,
  DashBlock: frame,
  ExitBlock: frame,
  LockBlock: frame,
  DashSwitch: frame,
  FinalBossMovingBlock: frame,
  ClutterBlockBase: frame,
  Cloud(g, { bx, by, w }) {
    g.beginPath()
    g.moveTo(bx, by + 5)
    for (let i = 0; i < 3; i++) g.arc(bx + (w * (i + 0.5)) / 3, by + 4, w / 6, Math.PI, 0)
    g.closePath()
    g.globalAlpha = 0.55
    g.fill()
    g.globalAlpha = 1
  },
  Refill(g, { x, y }) {
    g.beginPath()
    g.moveTo(x, y - 5)
    g.lineTo(x + 5, y)
    g.lineTo(x, y + 5)
    g.lineTo(x - 5, y)
    g.closePath()
    g.fill()
  },
  Booster(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 9)
    ring(g, x, y, 6)
    g.stroke()
  },
  Bumper(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 8)
    ring(g, x, y, 3)
    g.stroke()
  },
  BadelineBoost(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 8)
    g.moveTo(x, y - 5)
    g.lineTo(x + 4.5, y + 3)
    g.lineTo(x - 4.5, y + 3)
    g.closePath()
    g.stroke()
  },
  FinalBoss(g, { x, y }) {
    g.beginPath()
    ring(g, x, y - 6, 10)
    g.moveTo(x - 4, y - 8)
    g.lineTo(x - 1, y - 7)
    g.moveTo(x + 4, y - 8)
    g.lineTo(x + 1, y - 7)
    g.stroke()
  },
  BadelineOldsite(g, { x, y }) {
    g.beginPath()
    ring(g, x, y - 9, 3.5)
    g.moveTo(x - 2.5, y)
    g.lineTo(x, y - 5.5)
    g.lineTo(x + 2.5, y)
    g.stroke()
  },
  Seeker(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 6)
    ring(g, x, y, 2)
    g.stroke()
  },
  TouchSwitch(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 5)
    ring(g, x, y, 2)
    g.stroke()
  },
  CoreModeToggle(g, { x, y }) {
    g.beginPath()
    g.moveTo(x, y - 7)
    g.lineTo(x + 5, y)
    g.lineTo(x, y + 7)
    g.lineTo(x - 5, y)
    g.closePath()
    g.stroke()
    g.beginPath()
    g.moveTo(x, y - 7)
    g.lineTo(x + 5, y)
    g.lineTo(x, y + 7)
    g.fill()
  },
  FireBall(g, { x, y }) {
    g.beginPath()
    star(g, x, y, 4.5, 7, 6)
    g.stroke()
  },
  BladeTrackSpinner(g, { x, y }) {
    g.beginPath()
    star(g, x, y, 3.5, 8, 6)
    ring(g, x, y, 1.5)
    g.stroke()
  },
  WallBooster(g, { bx, by, w, h }) {
    g.beginPath()
    for (let i = 3; i < h - 3; i += 8) up(g, bx + w / 2, by + i, 2.5)
    g.stroke()
  },
  BounceBlock(g, { bx, by, w, h }) {
    g.strokeRect(bx + 3, by + 3, w - 6, h - 6)
    g.beginPath()
    up(g, bx + w / 2, by + h / 2 - 2, 4)
    g.stroke()
  },
  CrushBlock(g, { bx, by, w, h }) {
    g.strokeRect(bx + 1.5, by + 1.5, w - 3, h - 3)
    g.fillRect(bx + w / 2 - 6, by + h / 2 - 3, 3, 3)
    g.fillRect(bx + w / 2 + 3, by + h / 2 - 3, 3, 3)
    g.fillRect(bx + w / 2 - 5, by + h / 2 + 3, 10, 1.5)
  },
  ZipMover(g, { bx, by, w, h }) {
    g.beginPath()
    g.arc(bx + w / 2, by + h / 2, 3.5, 0, 7)
    g.stroke()
    g.strokeRect(bx + 2.5, by + 2.5, w - 5, h - 5)
  },
  SwapBlock(g, { bx, by, w, h }) {
    g.fillRect(bx + w / 2 - 2, by + h / 2 - 2, 4, 4)
    g.strokeRect(bx + 2.5, by + 2.5, w - 5, h - 5)
  },
  MoveBlock(g, { bx, by, w, h }) {
    const x = bx + w / 2
    const y = by + h / 2
    g.beginPath()
    g.moveTo(x - 4, y - 4)
    g.lineTo(x + 4, y)
    g.lineTo(x - 4, y + 4)
    g.fill()
  },
  DreamBlock(g, { bx, by, w, h }) {
    for (let i = 0; i < (w * h) / 60; i++)
      g.fillRect(bx + 2 + ((i * 37) % (w - 4)), by + 2 + ((i * 53) % (h - 4)), 1, 1)
  },
  SeekerBarrier(g, { bx, by, w, h }) {
    for (let i = 0; i < (w * h) / 40; i++)
      g.fillRect(bx + 1 + ((i * 29) % (w - 2)), by + 1 + ((i * 41) % (h - 2)), 1, 1)
  },
  CrumblePlatform(g, { bx, by, w, h }) {
    for (let i = 8; i < w; i += 8) g.fillRect(bx + i - 0.3, by, 0.6, h)
  },
  Water(g, { bx, by, w }) {
    g.beginPath()
    for (let i = 0; i <= w; i += 2) g[i ? 'lineTo' : 'moveTo'](bx + i, by + 1.5 + Math.sin(i * 0.8))
    g.stroke()
  },
  FlyFeather(g, { x, y }) {
    g.beginPath()
    g.ellipse(x, y, 3, 7, 0.6, 0, 7)
    g.moveTo(x - 4, y + 6)
    g.lineTo(x + 4, y - 6)
    g.stroke()
  },
}

/** Draws a thing at a place. The caller has set the colours and the line width. */
export function entity(g: CanvasRenderingContext2D, e: Entity, x: number, y: number) {
  const draw =
    DRAW[e.t] ?? (e.t.startsWith('CrystalStatic') ? crystal : e.t.startsWith('Dust') ? dust : undefined)
  const [w, h, ox, oy] = flat(e)
  draw?.(g, { e, x, y, w, h, bx: x + ox, by: y + oy })
}
