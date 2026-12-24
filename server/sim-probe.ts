// Measures how the simulator runs on this server, before anything depends on it. Only an administrator can
// ask, and only while the switch in atelier_sim.state is not off. The answer is numbers, nothing that the
// simulator says.
import { readFileSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { availableParallelism, tmpdir, totalmem } from 'node:os'
import type { Context, Hono } from 'hono'
import { check } from './core.js'
import { admin, type Actor } from './domain.js'
import { requestBody } from './session.js'
import { depot, simState } from './sim-store.js'
import { Simulator, judge, type File } from './sim.js'
import type { DB } from './store.js'

/** One of the shortest and one of the longest. */
const CHAPTERS = ['8B', '7A']
const MB = (bytes: number) => Math.round(bytes / 1e5) / 10
/** What Linux knows about a process that still runs: the most memory it had, and its time on a processor. */
function spent(pid?: number) {
  try {
    const peak = /VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))
    const [user, system] = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ').slice(11, 13)
    return { peak: MB(Number(peak?.[1]) * 1024), cpu: (Number(user) + Number(system)) * 10 }
  } catch {
    return { peak: null, cpu: null }
  }
}

export function probeRoute(
  app: Hono,
  db: DB,
  /** Who is signed in, at a page of this site or with a token. */
  writer: (c: Context) => Promise<Actor>,
  /** The official file of a chapter. */
  official: (chapter: string) => Promise<File>,
) {
  let busy = false
  app.post('/api/next/sim/probe', async (c) => {
    const { mode, version } = await simState(db.pool)
    if (mode === 'off') return c.notFound()
    const a = await writer(c)
    check(admin(a), 'SCOPE_DENIED', 403, { say: '只有管理员能量。' })
    const { chapter, again } = await requestBody(c, 1024)
    check(CHAPTERS.includes(chapter), 'INVALID_INPUT', 422, {
      say: `chapter 只能是 ${CHAPTERS.join('、')}。`,
    })
    await db.quota(a.user.id, 'sim-probe', 30, 3600)
    check(!busy, 'BUSY', 409, { say: '正在量，等它跑完。' })
    busy = true
    let sim: Simulator | undefined
    try {
      const start = performance.now()
      let last = start
      const lap = () => {
        const ms = Math.round(performance.now() - last)
        last = performance.now()
        return ms
      }
      const kept = await depot(db.pool.options.connectionString!, version, again === true)
      const ref = kept.references[chapter]
      check(ref, 'NOT_FOUND', 404, { say: `这一版里没有 ${chapter}。` })
      const file = await official(chapter)
      lap()
      sim = new Simulator(kept.program)
      // Nothing to press: the time until it answers is what it takes to start.
      await sim.play(ref.parts[0].start, []).catch(() => {})
      const ready = lap()
      const verdict = await judge(sim, ref, file)
      const play = lap()
      const { peak, cpu } = spent(sim.pid)
      const disk = await statfs(tmpdir())
      return c.json({
        chapter,
        verdict: verdict.is,
        ...(verdict.is === 'unsure' && { why: verdict.why, missing: sim.missing }),
        cold: kept.cold,
        bytes: kept.cold ? kept.bytes : 0,
        ms: {
          ...(kept.cold && kept.ms),
          start: ready,
          play,
          processor: cpu,
          all: Math.round(performance.now() - start),
        },
        mb: {
          simulator: peak,
          server: MB(process.memoryUsage().rss),
          memory: MB(Math.min(totalmem(), process.constrainedMemory() || Infinity)),
          disk_free: MB(disk.bavail * disk.bsize),
        },
        processors: availableParallelism(),
        server_age: Math.round(process.uptime()),
        region: process.env.VERCEL_REGION ?? null,
        node: `${process.version} ${process.arch}`,
      })
    } finally {
      sim?.close()
      busy = false
    }
  })
}
