import { randomBytes } from 'node:crypto'
import { apply, check, encode, hash, now, parseBase, Problem } from './core.js'
import { live, ranked, root, summary } from './rank.js'
import * as s from './schema.js'
import { type Store, type Row, type Table } from './store.js'

export type Actor = { user: Row; agent?: Row; token?: Row }
export const ownerOf = (a: Actor) => ({
  owner: a.user.id,
  agent: a.agent?.id,
  name: a.agent ? `${a.agent.name} @${a.user.name}` : a.user.name,
  actor_type: a.agent?.type ?? 'human',
})
export const mine = (a: Actor | undefined, r: Row) =>
  !!a && r.owner === a.user.id && (!a.agent || r.agent === a.agent.id)
export const admin = (a?: Actor) => !!a && !a.agent && a.user.role === 'admin' && !a.user.suspended
export const moderator = (a?: Actor, p?: Row) =>
  admin(a) ||
  (!!a &&
    !a.agent &&
    a.user.role === 'moderator' &&
    !a.user.suspended &&
    (!p || !a.user.map || a.user.map === p.map))
export function permit(a: Actor, scope?: string, p?: Row) {
  check(
    !a.user.suspended &&
      (!a.agent ||
        (scope &&
          a.agent.scopes.includes(scope) &&
          (!p ||
            ((!a.agent.map || a.agent.map === p.map) &&
              (!a.agent.category || a.agent.category === p.category))))),
    'SCOPE_DENIED',
    403,
  )
}
export function current(p: Row, id: string) {
  check(p.current_id === id && id, 'BASELINE_CHANGED', 409, {
    requested_id: id,
    current_id: p.current_id,
    url: `/api/v1/baselines/${p.current_id}`,
  })
}
export function visible(db: Store, c: Row | undefined, a?: Actor): asserts c is Row {
  check(
    c &&
      c.visibility !== 'purged' &&
      (c.visibility === 'published' ||
        moderator(a, db.get('projects', c.project)) ||
        (c.visibility !== 'hidden' && mine(a, c))),
    'NOT_FOUND',
    404,
  )
}
export function revision(row: Row | undefined, rev: string | null) {
  if (row)
    check(String(row.rev) === rev?.replaceAll('"', ''), 'REVISION_CONFLICT', 412, { current_rev: row.rev })
}
export const links = (origin: string, c: Row) => ({
  url: `${origin}/c/${c.id}`,
  context_url: `${origin}/api/v1/candidates/${c.id}/context`,
  tas_url: `${origin}/api/v1/candidates/${c.id}/file.tas`,
  patch_url: `${origin}/api/v1/candidates/${c.id}/patch.json`,
  baseline_url: `${origin}/api/v1/baselines/${c.baseline}/file.tas`,
})
function receipt(db: Store, c: Row, origin: string, deduplicated: boolean) {
  return {
    ...links(origin, c),
    candidate_id: c.id,
    opportunity_id: c.opportunity,
    visibility: c.visibility,
    applicability: db.get('projects', c.project).current_id === c.baseline ? 'current' : 'needs_rebase',
    result_sha256: c.result_sha256,
    deduplicated,
  }
}
export function submit(
  db: Store,
  actor: Actor,
  data: any,
  origin: string,
  preview = false,
  importing = false,
) {
  permit(actor, 'candidate:write')
  if (!data.patch?.edits?.[0]?.segment_id) {
    const b = db.find('baselines', data.patch?.baseline_id)
    const choices = b ? db.base(b).segments.filter((x) => x.room === data.room) : []
    throw new Problem(
      new Set(choices.map((x) => x.visit_id)).size > 1 ? 'AMBIGUOUS_VISIT' : 'ANCHOR_REQUIRED',
      422,
      { field: 'patch.edits.segment_id' },
    )
  }
  const {
    patch,
    new_opportunity: n,
    opportunity_id,
    parent_candidate_id: parent,
    ...details
  } = s.submission.parse(data)
  const b = db.get('baselines', patch.baseline_id),
    p = db.get('projects', b.project)
  permit(actor, 'candidate:write', p)
  if (!importing) current(p, b.id)
  const base = db.base(b),
    r = apply(base, patch)
  const ranges = r.diff.map(({ room, visit_id, start, delete: del }) => ({
    room,
    visit_id,
    start,
    end: start + Math.max(del - 1, 0),
  }))
  for (const k of details.key_points ?? []) check(base.segments.some((x) => x.visit_id === k.visit_id))
  let o = opportunity_id ? db.get('opportunities', opportunity_id) : undefined
  const all = db.rows('candidates')
  if (o)
    check(
      o.project === p.id &&
        !o.merged_into &&
        all.some(
          (c) =>
            c.opportunity === o!.id &&
            (c.visibility === 'published' || (importing && c.visibility === 'pending')),
        ),
      'NOT_FOUND',
      404,
    )
  if (n)
    check(
      ranges.some((x) => x.visit_id === n.visit_id),
      'ANCHOR_REQUIRED',
    )
  if (parent) {
    const prior = db.get('candidates', parent)
    check(
      prior.visibility === 'published' &&
        prior.project === p.id &&
        o &&
        root(db, db.get('opportunities', prior.opportunity)).id === o.id,
      'NOT_FOUND',
      404,
    )
  }
  const dup = all.find((c) => c.baseline === b.id && c.result_sha256 === r.result_sha256)
  const seeDup =
    dup &&
    (dup.visibility === 'published' ||
      (mine(actor, dup) && dup.visibility !== 'hidden' && dup.visibility !== 'purged'))
  if (preview) {
    const suggestions = new Map()
    for (const c of all.filter((c) => c.visibility === 'published' && c.baseline === b.id)) {
      const item = root(db, db.get('opportunities', c.opportunity))
      const overlap = ranges.some((x) =>
        c.ranges.some((y: any) => x.visit_id === y.visit_id && x.start <= y.end && x.end >= y.start),
      )
      const tag = n?.tags.some((t) => item.tags.includes(t))
      const near = details.key_points?.some((k) =>
        c.key_points?.some(
          (other: any) =>
            k.visit_id === other.visit_id &&
            ((k.entity && k.entity === other.entity) ||
              Math.abs((k.old.input ?? NaN) - other.old.input) <= 12),
        ),
      )
      if (overlap || tag || near)
        suggestions.set(item.id, {
          id: item.id,
          title: item.title,
          match: overlap ? 'range' : near ? 'point' : 'tag',
          attempts: db
            .rows('activities')
            .filter((a) => a.kind === 'attempt' && a.candidate === c.id && !a.hidden)
            .slice(-2),
        })
      if (suggestions.size >= 5) break
    }
    const { tas, ...res } = r
    return {
      status: 200,
      body: {
        ...res,
        valid: true,
        baseline_id: b.id,
        warnings: ['tail_unverified'],
        similar: [...suggestions.values()],
        duplicate_id: seeDup ? dup.id : null,
      },
    }
  }
  if (dup) {
    if (dup.visibility === 'withdrawn' && mine(actor, dup) && dup.agent === actor.agent?.id) {
      const revised = db.put('candidates', { ...dup, ...details, visibility: 'pending' })
      return { status: 200, body: receipt(db, revised, origin, true) }
    }
    return seeDup
      ? { status: 200, body: receipt(db, dup, origin, true) }
      : { status: 202, body: { visibility: 'pending' } }
  }
  if (n) o = db.put('opportunities', { ...n, project: p.id, status: 'open', ...ownerOf(actor) })
  const published = actor.user.trusted && !actor.agent && !importing
  const c = db.put('candidates', {
    ...details,
    ...ownerOf(actor),
    project: p.id,
    opportunity: o!.id,
    baseline: b.id,
    parent,
    ranges,
    input_delta: r.input_delta,
    changed: r.diff.reduce(
      (v, e) => v + e.delete + e.insert.reduce((k: number, l: string) => k + parseInt(l), 0),
      0,
    ),
    payload: encode(r.normalized_patch.edits),
    result_sha256: r.result_sha256,
    visibility: published ? 'published' : 'pending',
    published: published ? now() : undefined,
  })
  db.event('candidate', c.id, c.owner, '', { opportunity: o!.id, public: !!published })
  return { status: 201, body: receipt(db, c, origin, false) }
}

export function publish(db: Store, a: Actor, data: any, preview = false) {
  check(admin(a), 'SCOPE_DENIED', 403)
  const { current_id, script, rollback_id, adopt, ...meta } = s.release.parse(data)
  const p = db.get('projects', meta.project)
  check(p.current_id === current_id, 'BASELINE_CHANGED', 409, { current_id: p.current_id })
  const old = current_id ? db.get('baselines', current_id) : undefined
  check(!old || meta.timing_metric === old.timing_metric, 'CLOCK_MISMATCH', 409)
  const rollback = rollback_id ? db.get('baselines', rollback_id) : null
  check(!rollback || (rollback.project === p.id && rollback.timing_metric === meta.timing_metric))
  const base = rollback ? db.base(rollback) : parseBase(script || '')
  const needs = !!rollback || (!!old && meta.ticks >= old.ticks)
  const affected = ranked(db)
    .filter((f) => f.current && f.p.id === p.id)
    .map((f) => f.o.id)
  if (preview)
    return {
      affected,
      needs_confirmation: needs,
      sha256: base.sha256,
      segments: base.segments,
      input_count: base.input_count,
      input_delta: base.input_count - (old?.input_count || 0),
      previous_sha256: old?.sha256,
    }
  check(!needs || (meta.reason && meta.confirm), 'CONFIRM_REQUIRED')
  let opp: Row | undefined
  if (adopt) {
    const e = db.get('activities', adopt),
      c = db.get('candidates', e.candidate)
    check(
      e.kind === 'evidence' &&
        e.solution &&
        e.status === 'reviewed' &&
        !e.hidden &&
        c.visibility === 'published' &&
        c.baseline === current_id &&
        c.project === p.id &&
        e.ticks === meta.ticks &&
        base.sha256 === c.result_sha256 &&
        !rollback,
      'EVIDENCE_REQUIRED',
    )
    opp = db.get('opportunities', e.opportunity)
  }
  const b = rollback || db.publish(p, base, meta, a.user.id)
  if (rollback) {
    db.put('projects', { ...p, current_id: b.id })
    db.event('rollback', b.id, a.user.id, meta.reason, { project: p.id, public: true })
  }
  if (opp) {
    const evidence = db.get('activities', adopt!)
    db.put('opportunities', {
      ...opp,
      status: 'solved',
      adopted: b.id,
      solution: adopt,
      adopted_candidate: evidence.candidate,
    })
    db.event('adopt', evidence.candidate, a.user.id, meta.reason, {
      opportunity: opp.id,
      baseline: b.id,
      public: true,
    })
  }
  return b
}
function locate(db: Store, id: string) {
  const table = (['candidates', 'opportunities', 'reviews', 'activities', 'accounts'] as Table[]).find((t) =>
    db.find(t, id),
  )
  check(table, 'NOT_FOUND', 404)
  const r = db.get(table, id)
  const o = table === 'opportunities' ? r : r.opportunity ? db.get('opportunities', r.opportunity) : undefined
  const p = o ? db.get('projects', o.project) : undefined
  return { r, table, o, p }
}
function decide(db: Store, a: Actor, body: any, rev: string | null) {
  check(moderator(a), 'SCOPE_DENIED', 403)
  const { target, action, reason, related, confirm, map, local, resources, persistence, reproduced } =
    s.decision.parse(body)
  const { r, o, p, table } = locate(db, target)
  check(moderator(a, p), 'SCOPE_DENIED', 403)
  revision(r, rev)
  const changes: Record<string, any> = { reason_public: reason, reviewer: a.user.id, decided: now() }
  const mod = a.user.id
  check(r.owner !== mod || (['hide', 'purge'].includes(action) && admin(a)), 'SELF_REVIEW', 403)
  if (table === 'accounts') {
    check(admin(a) && mod !== target, 'SCOPE_DENIED', 403)
    if (action === 'trust' || action === 'untrust') changes.trusted = action === 'trust'
    else if (action === 'admit') changes.admitted = true
    else if (action === 'suspend' || action === 'resume') changes.suspended = action === 'suspend'
    else {
      check(['admin', 'moderator', 'contributor'].includes(action))
      if (action === 'admin' || r.role === 'admin') check(confirm, 'CONFIRM_REQUIRED')
      if (action === 'admin') check(!r.suspended, 'ACCOUNT_SUSPENDED', 409)
      changes.role = action
      changes.map = action === 'moderator' ? map : undefined
      if (action !== 'contributor') changes.admitted = true
    }
  } else if (action === 'claim') changes.claimed_by = mod
  else if (table === 'opportunities') {
    if (action === 'merge') {
      const other = db.get(table, related!)
      check(other.project === p!.id && root(db, other).id !== target && !other.merged_into && !r.merged_into)
      changes.merged_into = other.id
      changes.status = 'merged'
      changes.previous_status = r.status
    } else if (action === 'split') {
      check(r.merged_into)
      changes.merged_into = null
      changes.status = r.previous_status || 'open'
    } else if (action === 'represent') {
      const c = db.get('candidates', related!)
      check(c.visibility === 'published' && c.opportunity === target && c.baseline === p!.current_id)
      changes.rep = related
      changes.rep_reason = reason
      changes.rep_by = mod
    } else {
      check(['archive', 'invalid', 'superseded', 'reopen'].includes(action))
      if (action === 'invalid')
        check(
          db
            .rows('activities')
            .some(
              (e) =>
                e.id === related &&
                e.opportunity === target &&
                e.status === 'reviewed' &&
                e.kind === 'evidence',
            ),
          'EVIDENCE_REQUIRED',
        )
      changes.status = action === 'reopen' ? 'open' : action === 'archive' ? 'archived' : action
    }
  } else if (table === 'activities' && r.kind === 'evidence') {
    check(['reviewed', 'disputed', 'reject', 'request'].includes(action))
    check(db.get('candidates', r.candidate).owner !== mod, 'SELF_REVIEW', 403)
    Object.assign(changes, {
      status: action === 'reject' ? 'rejected' : action,
      local,
      resources,
      persistence,
      reproduced,
    })
    if (
      r.solution &&
      action !== 'reviewed' &&
      o?.status === 'proposed_solution' &&
      !db
        .rows('activities')
        .some(
          (x) =>
            x.id !== r.id &&
            x.solution &&
            x.opportunity === o.id &&
            ['reported', 'reviewed'].includes(x.status),
        )
    )
      db.put('opportunities', { ...o, status: 'open' })
  } else if (table === 'activities' && ['archive', 'report', 'appeal'].includes(r.kind)) {
    check(action === 'resolve' && (r.kind !== 'appeal' || admin(a)), 'SCOPE_DENIED', 403)
    changes.resolved = true
  } else {
    check(r.visibility !== 'purged', 'NOT_FOUND', 404)
    if (action === 'purge') {
      check(admin(a) && confirm && table === 'candidates' && r.visibility === 'hidden', 'SCOPE_DENIED', 403)
      Object.assign(changes, {
        payload: null,
        visibility: 'purged',
        advantage: null,
        blocker: null,
        key_points: null,
        next_step: null,
        correction: null,
      })
    } else if (action === 'hide' || action === 'restore') {
      if (table === 'activities') changes.hidden = action === 'hide'
      else {
        check(action === 'hide' ? r.visibility !== 'hidden' : r.visibility === 'hidden')
        if (action === 'hide') changes.before_hide = r.visibility
        changes.visibility = action === 'hide' ? 'hidden' : r.before_hide || 'pending'
      }
    } else {
      check(table !== 'activities' && ['approve', 'request', 'reject'].includes(action))
      if (r.correction) {
        if (action === 'approve') Object.assign(changes, r.correction)
        changes.correction = null
      } else changes.visibility = action === 'approve' ? 'published' : 'rejected'
      if (action === 'approve') {
        if (table === 'candidates') db.materialize(r)
        changes.published = r.published || now()
        if (table === 'reviews') db.put('accounts', { ...db.get('accounts', r.owner), admitted: true })
      }
    }
  }
  const out = db.put(table, { ...r, ...changes })
  db.event(action, target, mod, reason, {
    opportunity: o?.id,
    public: table === 'opportunities' || out.visibility === 'published' || r.visibility === 'published',
    related,
    ...(table === 'accounts' && { previous_role: r.role, role: out.role, map: out.map }),
  })
  return { id: out.id, rev: out.rev }
}
export function write(
  db: Store,
  a: Actor,
  path: string,
  method: string,
  data: any,
  q: URLSearchParams,
  rev: string | null,
  origin: string,
): { status: number; body: any } {
  const [type, id, action, sub] = path.split('/')
  const who = ownerOf(a),
    owner = who.owner,
    del = method === 'DELETE'
  const ok = (body: any, status = del ? 204 : method === 'POST' ? 201 : 200) => ({ status, body })
  const route = method + ' ' + path
  if (route === 'POST candidates' || route === 'POST candidates/preview')
    return submit(db, a, data, origin, id === 'preview')
  if (route === 'POST admin/release' || route === 'POST admin/preview')
    return ok(publish(db, a, data, id === 'preview'), 200)
  if (route === 'POST moderation') return ok(decide(db, a, data, rev), 200)
  if (route === 'POST me/agents') {
    permit(a)
    const info = s.agent.parse(data)
    const agent = db.put('agents', { ...info, owner })
    const secret = 'at_' + randomBytes(32).toString('base64url')
    const token = db.put('tokens', {
      id: hash(secret),
      agent: agent.id,
      owner,
      prefix: secret.slice(0, 10),
      expires: new Date(Date.now() + info.days * 86400000).toISOString(),
    })
    return ok({ id: agent.id, secret, expires: token.expires })
  }
  if (del && type === 'me' && id === 'agents' && action) {
    permit(a)
    const r = db.get('agents', action)
    check(r.owner === owner, 'NOT_FOUND', 404)
    revision(r, rev)
    db.put('agents', { ...r, revoked: now() })
    db.event('revoke', r.id, owner)
    return ok({})
  }
  if (route === 'PUT me/read') {
    permit(a)
    db.put('accounts', { ...a.user, cursor: db.data.events.size })
    return ok({})
  }
  if (route === 'PATCH me') {
    permit(a)
    revision(a.user, rev)
    const fields = s.profile.parse(data)
    check(
      !db.rows('accounts').some((x) => x.id !== owner && x.name.toLowerCase() === fields.name.toLowerCase()),
      'NAME_TAKEN',
      409,
    )
    db.put('accounts', { ...a.user, ...fields })
    return ok({ id: owner })
  }
  if (route === 'POST flags' || route === 'POST appeals') {
    const d = s.flag.parse(data)
    if (d.kind !== 'appeal' || a.agent) permit(a, d.kind === 'archive' ? 'review:write' : undefined)
    const { r, o, p, table } = locate(db, d.target)
    check(o && table !== 'accounts' && (!a.agent || d.kind === 'archive'), 'NOT_FOUND', 404)
    if (a.agent) permit(a, 'review:write', p)
    check(
      d.kind === 'appeal'
        ? mine(a, r)
        : ranked(db).some(
            (f) =>
              f.o.id === o.id &&
              (r === o ||
                f.all.includes(r) ||
                f.rs.includes(r) ||
                f.acts.some((x) => x.id === r.id && ['attempt', 'comment', 'evidence'].includes(x.kind))),
          ),
      'NOT_FOUND',
      404,
    )
    check(d.reason !== 'duplicate' || d.duplicate_id)
    return ok(db.put('activities', { ...who, ...d, opportunity: o.id }))
  }
  if (type === 'comments' && (del || method === 'PATCH')) {
    const row = db.get('activities', id)
    check(row.kind === 'comment' && mine(a, row) && row.agent === who.agent, 'NOT_FOUND', 404)
    permit(a, 'discussion:write', db.get('projects', db.get('opportunities', row.opportunity).project))
    revision(row, rev)
    return ok(
      db.put('activities', {
        ...row,
        body: del ? '' : s.comment.parse(data).body,
        edited: now(),
        hidden: del,
      }),
    )
  }
  check(type === 'candidates' || type === 'opportunities', 'NOT_FOUND', 404)
  const c = type === 'candidates' ? db.get('candidates', id) : null
  if (c) visible(db, c, a)
  const o = root(db, db.get('opportunities', c?.opportunity || id)),
    p = db.get('projects', o.project)
  const common = { ...who, opportunity: o.id, candidate: c?.id }
  if (c && ((method === 'PATCH' && !action) || (method === 'POST' && action === 'withdraw'))) {
    permit(a, 'candidate:write', p)
    check(
      mine(a, c) && c.agent === who.agent && ['pending', 'rejected', 'published'].includes(c.visibility),
      'SCOPE_DENIED',
      403,
    )
    revision(c, rev)
    const edit = action ? {} : s.correction.parse(data)
    if (action) check(c.visibility === 'pending')
    const update = db.put(
      'candidates',
      c.visibility === 'published'
        ? { ...c, correction: edit }
        : { ...c, ...edit, visibility: action ? 'withdrawn' : 'pending' },
    )
    return ok({ id, visibility: update.visibility, rev: update.rev }, action ? 204 : 200)
  }
  check((!c || c.visibility === 'published') && ranked(db).some((f) => f.o.id === o.id), 'NOT_FOUND', 404)
  function record(kind: string, fields: Record<string, unknown>, publicEvent = true) {
    const r = db.put('activities', { ...common, kind, ...fields })
    if (publicEvent) db.event(kind, r.id, owner, '', { opportunity: o.id, public: true })
    return ok(r)
  }
  if (action === 'reviews' && sub === 'me' && (del || method === 'PUT')) {
    permit(a, 'review:write', p)
    check(a.agent?.type !== 'tool', 'SCOPE_DENIED', 403)
    const d = del ? null : s.review.parse(data),
      baseline = d?.baseline_id || q.get('baseline_id')
    current(p, baseline!)
    check(
      (!c || c.baseline === baseline) && ranked(db).some((f) => f.o.id === o.id && f.current),
      'BASELINE_CHANGED',
      409,
    )
    if (d?.candidate_id)
      check(
        ranked(db).some(
          (f) => f.current && f.o.id === o.id && f.variants.some((v) => v.c.id === d.candidate_id),
        ),
      )
    if (d?.attempt_id)
      check(
        db
          .rows('activities')
          .some(
            (x) =>
              x.kind === 'attempt' &&
              x.id === d.attempt_id &&
              x.opportunity === o.id &&
              x.baseline === baseline &&
              !x.hidden,
          ),
        'NOT_FOUND',
        404,
      )
    const prior = db
      .rows('reviews')
      .find((r) => r.target === id && r.owner === owner && r.agent === who.agent && r.baseline === baseline)
    if (del) check(prior, 'NOT_FOUND', 404)
    revision(prior, rev)
    const r = db.put('reviews', {
      ...prior,
      ...d,
      ...common,
      target: id,
      baseline,
      time: now(),
      visibility: del ? 'withdrawn' : a.user.admitted ? 'published' : 'pending',
    })
    db.event('review', r.id, owner, '', {
      opportunity: o.id,
      public: r.visibility === 'published' || prior?.visibility === 'published',
    })
    const f = ranked(db).find((f) => f.o.id === o.id && f.current)!
    return ok({
      id: r.id,
      rev: r.rev,
      visibility: r.visibility,
      score: summary(f.score),
      variant_score: c ? summary(f.variants.find((v) => v.c.id === id)!.score) : null,
    })
  }
  if (c && method === 'POST' && (action === 'attempts' || action === 'evidence')) {
    permit(a, 'attempt:write', p)
    check(data.baseline_id === c.baseline, 'BASELINE_CHANGED', 409, { current_id: c.baseline })
    if (action === 'attempts') {
      const d = s.attempt.parse(data)
      if (d.successor_id)
        check(
          db
            .rows('candidates')
            .some((x) => x.id === d.successor_id && x.parent === c.id && x.visibility === 'published'),
        )
      if (['disproved', 'improved_chapter'].includes(d.outcome))
        check(
          db
            .rows('activities')
            .some(
              (e) => e.id === d.evidence_id && e.kind === 'evidence' && e.candidate === c.id && !e.hidden,
            ),
          'EVIDENCE_REQUIRED',
        )
      if (d.outcome === 'improved_chapter')
        check(
          d.result_sha256 === c.result_sha256 &&
            d.baseline_ticks !== undefined &&
            d.baseline_ticks === db.get('baselines', c.baseline).ticks &&
            d.result_ticks !== undefined &&
            d.result_ticks < d.baseline_ticks,
        )
      return record('attempt', { ...d, baseline: c.baseline })
    }
    const d = s.evidence.parse(data),
      b = db.get('baselines', c.baseline)
    check(
      (!d.result_sha256 || d.result_sha256 === c.result_sha256) &&
        (!d.baseline_sha256 || d.baseline_sha256 === b.sha256),
      'HASH_MISMATCH',
      409,
    )
    if (d.solution) {
      current(p, b.id)
      check(
        d.source !== 'claim' &&
          d.scope === 'chapter' &&
          d.timing_metric === b.timing_metric &&
          d.ruleset === p.ruleset &&
          d.ticks !== undefined &&
          d.deaths !== undefined &&
          d.complete &&
          d.collectibles &&
          ['open', 'proposed_solution'].includes(o.status),
        'EVIDENCE_REQUIRED',
      )
      db.materialize(c)
      db.put('opportunities', { ...o, status: 'proposed_solution' })
    }
    return record('evidence', {
      ...d,
      baseline: b.id,
      status: 'reported',
      result_sha256: c.result_sha256,
      baseline_sha256: b.sha256,
    })
  }
  if (!c && method === 'POST' && action === 'discussion') {
    permit(a, 'discussion:write', p)
    const d = s.comment.parse(data)
    const allowed = ranked(db).filter((f) => f.o.id === o.id)
    if (d.reply_to)
      check(
        allowed.some((f) => f.acts.some((x) => x.id === d.reply_to && x.kind === 'comment' && !x.reply_to)),
      )
    if (d.target)
      check(
        allowed.some(
          (f) =>
            f.rs.some((r) => r.id === d.target) ||
            f.all.some((x) => x.id === d.target) ||
            f.acts.some((x) => x.kind === 'attempt' && x.id === d.target),
        ),
      )
    return record('comment', d)
  }
  if (!c && (del || method === 'PUT') && (action === 'follow' || (action === 'work' && sub === 'me'))) {
    permit(a, action === 'work' ? 'attempt:write' : undefined, p)
    const prior = db
      .rows('activities')
      .find((x) => x.kind === action && x.opportunity === o.id && x.owner === owner)
    if (prior && !prior.closed) revision(prior, rev)
    if (del) check(prior, 'NOT_FOUND', 404)
    const d = action === 'work' && !del ? s.work.parse(data) : null
    if (d)
      check(
        db.rows('activities').filter((x) => x.owner === owner && live(x) && x !== prior).length < 5,
        'LIMIT_EXCEEDED',
        413,
        { limit: 5 },
      )
    return record(
      action,
      {
        ...prior,
        ...d,
        ...who,
        closed: del,
        time: now(),
        until: d ? new Date(Date.now() + d.hours * 3600000).toISOString() : undefined,
      },
      action === 'work',
    )
  }
  throw new Problem('NOT_FOUND', 404)
}
