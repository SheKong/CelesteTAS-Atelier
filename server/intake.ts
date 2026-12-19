import { z } from 'zod'
import { check, hash, now, parseBase, safeId, sha, text } from './core.js'
import { admin, submit, type Actor } from './domain.js'
import { submission, tags } from './schema.js'
import { Store, tables } from './store.js'

const source = z.strictObject({
  project: safeId,
  id: safeId,
  sha256: sha,
  script: z.string().max(2097152),
  timing_metric: z.enum(['chapter_time', 'file_time', 'other']),
  ticks: z.int().nonnegative(),
  source: text(),
  environment: text(),
})
const item = z
  .strictObject(submission.shape)
  .omit({ new_opportunity: true, opportunity_id: true, parent_candidate_id: true })
  .extend({
    external_id: safeId,
    family: safeId,
    title: text(4, 96),
    tags: z.array(z.enum(tags)).max(6),
    visit_id: safeId,
    result_sha256: sha,
    credit: text(),
  })
const chunk = z.strictObject({
  namespace: safeId,
  batch: safeId,
  baseline: source,
  items: z.array(item).max(150),
  publish: z.boolean(),
  rights: z.boolean(),
  rules: z.boolean(),
  usable: z.boolean(),
})

// Each chunk is atomic. All client-provided IDs are scoped to the source, not
// used as database IDs except for a new, fingerprint-bound baseline.
export function intake(store: Store, a: Actor, raw: unknown, preview = false) {
  check(admin(a), 'SCOPE_DENIED', 403)
  const { namespace, batch, baseline: b, items, publish, rights, rules, usable } = chunk.parse(raw)
  check(namespace !== 'synthetic' && !b.id.startsWith('base_demo_'), 'DEMO_ONLY')
  if (!preview) check(rights && rules && usable, 'CONFIRM_REQUIRED')
  let db = store
  if (preview) {
    db = new Store(store.revision)
    for (const table of tables) db.data[table] = new Map(store.data[table])
  }
  const p = db.get('projects', b.project)
  check(!p.current_id || p.current_id === b.id, 'BASELINE_CHANGED', 409, { current_id: p.current_id })
  const base = parseBase(b.script)
  check(base.sha256 === b.sha256, 'HASH_MISMATCH', 409)
  check(!/[\w]:[\\/]|\/(?:Users|home)\/|\.local[\\/]|ExportGameInfo/i.test(b.script), 'PRIVATE_DATA')
  const existing = db.find('baselines', b.id)
  const name = `${namespace}:${batch}`
  if (existing) {
    check(
      existing.project === p.id &&
        p.current_id === b.id &&
        existing.sha256 === b.sha256 &&
        existing.ticks === b.ticks &&
        existing.timing_metric === b.timing_metric,
      'HASH_MISMATCH',
      409,
    )
  } else {
    check(!p.current_id, 'BASELINE_CHANGED', 409)
    const { script, ...metadata } = b
    db.publish(
      p,
      base,
      { ...metadata, rights, rules, usable, batch: name, reason: 'Initial import' },
      a.user.id,
    )
  }
  let added = 0,
    duplicates = 0,
    created = 0,
    promoted = 0
  const key = (kind: string, id: string) => hash(`intake:${namespace}:${b.id}:${kind}:${id}`)
  for (const row of items) {
    const { external_id, family, credit, result_sha256, title, tags, visit_id, ...details } = row
    check(
      details.patch.baseline_id === b.id && details.patch.baseline_sha256 === b.sha256,
      'HASH_MISMATCH',
      409,
    )
    const id = key('row', external_id),
      prior = db.find('imports', id)
    const digest = hash(JSON.stringify(row))
    if (prior) {
      check(digest === prior.digest, 'IMPORT_CONFLICT', 409, { external_id })
      const c = db.get('candidates', prior.target)
      if (publish && c.visibility === 'pending') {
        check(c.batch === name && c.rev === prior.candidate_rev, 'IMPORT_CONFLICT', 409, { external_id })
        db.materialize(c)
        db.put('candidates', { ...c, visibility: 'published', published: now() })
        db.event('publish', c.id, a.user.id, name, { opportunity: c.opportunity, public: true, single: true })
        promoted++
      }
      duplicates++
      continue
    }
    const familyKey = key('family', family)
    const group = db.find('imports', familyKey)
    const response = submit(
      db,
      a,
      {
        ...details,
        ...(group ? { opportunity_id: group.target } : { new_opportunity: { title, tags, visit_id } }),
      },
      '',
      false,
      true,
    )
    const receipt = response.body
    check('candidate_id' in receipt && receipt.result_sha256 === result_sha256, 'HASH_MISMATCH', 409, {
      external_id,
    })
    const c = db.get('candidates', receipt.candidate_id)
    check(c.baseline === b.id && (!group || c.opportunity === group.target), 'IMPORT_CONFLICT', 409, {
      external_id,
    })
    if (receipt.deduplicated) {
      duplicates++
      continue
    }
    if (!group) {
      db.put('imports', { id: familyKey, batch: name, target: c.opportunity })
      const o = db.get('opportunities', c.opportunity)
      db.put('opportunities', { ...o, name: namespace, actor_type: 'tool' })
      created++
    }
    const imported = db.put('candidates', {
      ...c,
      batch: name,
      name: namespace,
      actor_type: 'tool',
      external_id,
      source_credit: credit,
      visibility: publish ? 'published' : 'pending',
      published: publish ? now() : undefined,
    })
    db.materialize(imported)
    db.put('imports', { id, batch: name, digest, target: c.id, candidate_rev: imported.rev })
    if (publish)
      db.event('publish', c.id, a.user.id, name, { opportunity: c.opportunity, public: true, single: true })
    added++
  }
  if (added || promoted || !existing)
    db.event('import', name, a.user.id, `${added} candidates, ${promoted} released`, {
      project: p.id,
      single: true,
    })
  return {
    baseline_id: b.id,
    new_baseline: !existing,
    added,
    duplicates,
    promoted,
    opportunities: created,
    preview,
  }
}
