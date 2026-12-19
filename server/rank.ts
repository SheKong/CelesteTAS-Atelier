import { Decimal } from 'decimal.js'
import { check } from './core.js'
import type { Store, Row } from './store.js'
export const grades: Record<string, number> = { S: 100, A: 80, B: 60, C: 35, D: 10 }
export const views = [
  'priority',
  'near',
  'explore',
  'human',
  'ai',
  'unreviewed',
  'disputed',
  'recent',
  'solutions',
  'history',
  'rebase',
]
export const group = <T>(rows: T[], key: (r: T) => string) => Object.groupBy(rows, key)
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0)
const mean = (ns: number[]) => (ns.length ? sum(ns) / ns.length : null)
export function rank(
  O: number,
  reviews: Row[],
  authors: Set<string>,
  accounts: Map<string, Row>,
  target?: string,
) {
  const exclusions: Record<string, string> = {},
    votes: { owner: string; value: number; kind: string; indirect: boolean; weight: number }[] = []
  const active = reviews.filter((r) => {
    const owner = accounts.get(r.owner)
    const reason = authors.has(r.owner)
      ? 'author'
      : owner?.suspended
        ? 'suspended'
        : r.visibility !== 'published'
          ? 'inactive'
          : null
    if (reason) exclusions[r.id] = reason
    return !reason
  })
  for (const [owner, rs] of Object.entries(group(active, (r) => r.owner))) {
    if (!rs) continue
    const human = rs.some((r) => !r.agent)
    const values: number[] = []
    let indirect = true
    for (const items of Object.values(group(rs, (r) => r.agent || owner))) {
      if (!items) continue
      if (human && items[0].agent) {
        for (const r of items) exclusions[r.id] = 'human_override'
        continue
      }
      const direct = items.filter((r) => (target ? r.target === target : !r.candidate))
      if (direct.length) {
        const latest = direct.sort((a, b) => b.time.localeCompare(a.time))[0]
        values.push(grades[latest.grade])
        indirect = false
        for (const r of items) if (r !== latest) exclusions[r.id] = 'direct_override'
      } else values.push(mean(items.map((r) => grades[r.grade]))!)
    }
    votes.push({
      owner,
      value: mean(values)!,
      kind: human ? 'human' : 'ai',
      indirect,
      weight: human && accounts.get(owner)?.trusted ? 1.5 : 1,
    })
  }
  const human = votes.filter((v) => v.kind === 'human'),
    ai = votes.filter((v) => v.kind === 'ai')
  const H = new Decimal(100)
    .plus(sum(human.map((v) => v.value * v.weight)))
    .div(2 + sum(human.map((v) => v.weight)))
  const A = new Decimal(200).plus(sum(ai.map((v) => v.value))).div(4 + ai.length)
  const P = H.plus(O).mul(0.45).plus(A.mul(0.1))
  const hv = human.map((v) => v.value),
    av = ai.map((v) => v.value)
  const disputed =
    (hv.some((v) => v >= 80) && hv.some((v) => v <= 35)) ||
    (hv.length >= 2 && av.length >= 2 && Math.abs(mean(hv)! - mean(av)!) >= 30)
  const distribution = (kind: string) =>
    Object.fromEntries(
      Object.keys(grades).map((g) => [
        g,
        active.filter(
          (r) => !exclusions[r.id] && r.grade === g && r.actor_type === kind && (target || !r.candidate),
        ).length,
      ]),
    )
  return {
    O,
    H: H.toNumber(),
    A: A.toNumber(),
    P: P.toDecimalPlaces(2).toNumber(),
    raw: P.toNumber(),
    votes,
    disputed,
    exclusions,
    counts: {
      human: human.length,
      ai: ai.length,
      direct: votes.filter((v) => !v.indirect).length,
      indirect: votes.filter((v) => v.indirect).length,
      excluded: Object.keys(exclusions).length,
    },
    means: { human: mean(hv), ai: mean(av) },
    distribution: { human: distribution('human'), ai: distribution('ai') },
    score_version: 'priority-v1',
  }
}
export type Score = ReturnType<typeof rank>
export function summary(s: Score) {
  return {
    P: s.P,
    H: s.H,
    A: s.A,
    O: s.O,
    counts: s.counts,
    score_version: s.score_version,
    disputed: s.disputed,
  }
}
export function objective(c: Row, evidence: Row[]) {
  const D = c.blocker && c.next_step && c.ranges?.length ? 4 : 0
  let best = { E: 0, L: 0, R: 0, T: 0, D, O: 25 + D, evidence_id: null as string | null }
  for (const e of evidence) {
    if (e.status !== 'reviewed' || e.source === 'claim' || e.candidate !== c.id) continue
    const E = e.reproduced ? 25 : e.source === 'native' ? 18 : 10
    const L = e.local || 0,
      R = e.resources || 0,
      T = e.persistence || 0
    const O = 25 + E + L + R + T + D
    if (O > best.O) best = { E, L, R, T, D, O, evidence_id: e.id }
  }
  return best
}
export function root(db: Store, o: Row) {
  const seen = new Set()
  while (o.merged_into) {
    check(!seen.has(o.id))
    seen.add(o.id)
    o = db.get('opportunities', o.merged_into)
  }
  return o
}
export const live = (r: Row) => r.kind === 'work' && Date.parse(r.until) > Date.now() && !r.closed
export function families(db: Store) {
  const family = (id: string) => root(db, db.get('opportunities', id)).id
  const cs = group(
    db.rows('candidates').filter((c) => c.visibility === 'published'),
    (c) => family(c.opportunity),
  )
  const reviews = group(
    db.rows('reviews').filter((r) => r.visibility === 'published'),
    (r) => family(r.opportunity),
  )
  const actions = group(
    db.rows('activities').filter((r) => r.opportunity && !r.hidden),
    (r) => family(r.opportunity),
  )
  return Object.entries(cs).flatMap(([id, all]) => {
    const o = db.get('opportunities', id),
      p = db.get('projects', o.project)
    const authors = new Set(all!.flatMap((c) => [c.owner, ...(c.credits || [])]))
    const byBase = group(all!, (c) => c.baseline)
    return Object.entries(byBase).map(([baseline, items]) => {
      const b = db.get('baselines', baseline),
        current = p.current_id === baseline
      const ids = new Set(items!.map((c) => c.id))
      const visible = (r: Row) => !r.candidate || ids.has(r.candidate)
      const rs = (reviews[id] || []).filter((r) => r.baseline === baseline && visible(r))
      const acts = (actions[id] || []).filter((a) => visible(a) && (!a.baseline || a.baseline === baseline))
      const work = acts.filter(live),
        attempts = acts.filter((a) => a.kind === 'attempt')
      const variants = items!
        .map((c) => {
          const evidence = acts.filter((a) => a.kind === 'evidence' && a.candidate === c.id)
          const objective_score = objective(c, evidence)
          const score = rank(
            objective_score.O,
            rs.filter((r) => r.target === c.id),
            authors,
            db.data.accounts,
            c.id,
          )
          return { c, evidence, objective_score, score }
        })
        .sort(
          (a, b) => b.score.raw - a.score.raw || a.c.changed - b.c.changed || a.c.id.localeCompare(b.c.id),
        )
      const rep = variants.find((v) => v.c.id === o.rep) ?? variants[0]
      const best = variants.reduce((a, b) => (a.score.O >= b.score.O ? a : b))
      const score = rank(best.score.O, rs, authors, db.data.accounts)
      const published = items!.map((c) => c.published || c.time).sort()[0]
      const status = o.status === 'solved' && o.adopted !== p.current_id ? 'open' : o.status
      const applicability = current
        ? 'current'
        : !byBase[p.current_id] && status === 'open'
          ? 'needs_rebase'
          : 'historical'
      return {
        o,
        p,
        b,
        all: all!,
        authors,
        variants,
        rep,
        best,
        score,
        rs,
        acts,
        work,
        attempts,
        applicability,
        current,
        published,
        status,
      }
    })
  })
}
export type Family = ReturnType<typeof families>[number]
const cache = new WeakMap<Store, { revision: number; time: number; rows: Family[] }>()
export function ranked(db: Store) {
  const hit = cache.get(db)
  if (!db.dirty.size && hit && hit.revision === db.revision && hit.time > Date.now()) return hit.rows
  const rows = families(db)
  if (!db.dirty.size)
    cache.set(db, {
      revision: db.revision,
      rows,
      time: Math.min(Date.now() + 60000, ...rows.flatMap((r) => r.work.map((w) => Date.parse(w.until)))),
    })
  return rows
}
export function select(db: Store, q: URLSearchParams) {
  const view = q.get('view') || 'priority',
    sort = q.get('sort')
  check(views.includes(view) && (!sort || ['priority', 'newest', 'updated', 'attempts_asc'].includes(sort)))
  const has = (k: string, v: any) => !q.has(k) || q.getAll(k).includes(String(v))
  const any = (k: string, vs: any[]) => !q.has(k) || vs.some((v) => has(k, v))
  const range = q.has('input_from') || q.has('input_to')
  const from = +(q.get('input_from') || 1),
    to = +(q.get('input_to') || 999999)
  check(
    !range ||
      ((q.has('project_id') || q.has('baseline_id')) &&
        Number.isInteger(from) &&
        Number.isInteger(to) &&
        from > 0 &&
        to >= from),
  )
  const selected = ranked(db).flatMap((f) => {
    const { o, p, b, current, score, variants, status, attempts } = f
    const history = view === 'history' || q.has('baseline_id') || q.has('status')
    if (
      view === 'rebase'
        ? f.applicability !== 'needs_rebase'
        : view === 'history'
          ? current && ['open', 'proposed_solution'].includes(status) && !q.has('baseline_id')
          : !history &&
            (!current ||
              !(view === 'solutions'
                ? status === 'proposed_solution'
                : status === 'open' || (view === 'near' && status === 'proposed_solution')))
    )
      return []
    if (
      !has('baseline_id', b.id) ||
      !has('project_id', p.id) ||
      !has('status', status) ||
      !has('working', !!f.work.length) ||
      !has('has_attempts', !!attempts.length) ||
      !any('map', [p.map, ...(p.map === '9' ? ['9A'] : [])]) ||
      !any('tag', o.tags) ||
      !(q.has('category') ? has('category', p.category) : p.category === 'main') ||
      score.raw < Number(q.get('min_priority'))
    )
      return []
    if (
      view === 'near' &&
      !variants.some(
        (v) =>
          (v.objective_score.L >= 16 && v.objective_score.R >= 5) ||
          v.evidence.some((e) => e.status === 'reviewed' && e.solution),
      )
    )
      return []
    if (
      view === 'explore' &&
      !variants.some(
        (v) =>
          o.tags.includes('rewrite') ||
          v.c.advantage_types.some((a: string) => ['route', 'resource'].includes(a)) ||
          (v.objective_score.L > 0 && v.objective_score.L < 24),
      )
    )
      return []
    if (
      ((view === 'human' || view === 'ai') && !score.counts[view]) ||
      (view === 'unreviewed' && score.counts.human) ||
      (view === 'disputed' && !score.disputed)
    )
      return []
    const term = q.get('q')?.toLowerCase()
    const match = [f.rep, ...variants].find(({ c, evidence }) => {
      const loc = [
        ...c.ranges,
        ...(c.key_points || []).map((k: any) => ({
          visit_id: k.visit_id,
          room: db.base(b).segments.find((s) => s.visit_id === k.visit_id)?.room,
          start: k.old?.input,
          end: k.old?.input,
        })),
      ]
      return (
        loc.some(
          (r) =>
            has('room', r.room) &&
            has('visit_id', r.visit_id) &&
            (!range || (r.start <= to && r.end >= from)),
        ) &&
        any('author', [c.owner, c.name]) &&
        any('advantage', c.advantage_types) &&
        [{ source: c.source, scope: c.scope }, ...evidence].some(
          (e) => has('source', e.source) && has('scope', e.scope),
        ) &&
        (!term ||
          [c.id, o.id, o.title, ...o.tags, ...loc.map((r) => r.room)].join(' ').toLowerCase().includes(term))
      )
    })
    return match ? [{ ...f, match, independent: attempts.some((a) => !f.authors.has(a.owner)) }] : []
  })
  return selected.sort((a, b) => {
    const by = sort || view
    const first =
      by === 'human'
        ? b.score.H - a.score.H
        : by === 'ai'
          ? b.score.A - a.score.A
          : by === 'attempts_asc'
            ? a.attempts.length - b.attempts.length
            : by === 'updated'
              ? (b.o.updated || b.published).localeCompare(a.o.updated || a.published)
              : by === 'newest' || by === 'recent'
                ? b.published.localeCompare(a.published)
                : by === 'unreviewed'
                  ? a.published.localeCompare(b.published)
                  : by === 'explore'
                    ? +a.independent - +b.independent
                    : 0
    return (
      first ||
      b.score.raw - a.score.raw ||
      b.score.O - a.score.O ||
      b.published.localeCompare(a.published) ||
      a.o.id.localeCompare(b.o.id) ||
      a.b.id.localeCompare(b.b.id)
    )
  })
}
