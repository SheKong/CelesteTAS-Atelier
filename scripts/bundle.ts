import { mkdirSync, readFileSync, writeFileSync, lstatSync, realpathSync } from 'node:fs'
import { resolve, relative, isAbsolute, join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { z } from 'zod'
import { byteLength, check, hash, now, parseBase, Problem, safeId, text, sha } from '../server/core.js'
import { tables, Store } from '../server/store.js'
import { ranked } from '../server/rank.js'
import { submit } from '../server/domain.js'
import { attempt, tags } from '../server/schema.js'

const file = z.strictObject({
  path: z.string(),
  sha256: sha,
  bytes: z
    .int()
    .nonnegative()
    .max(64 * 1024 * 1024),
})
type File = z.infer<typeof file>
function input(dir: string, name: string, max = 64 * 1024 * 1024) {
  check(
    /^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(name) &&
      !name.split('/').some((x) => x === '..' || x === '.'),
    'INVALID_PATH',
  )
  const root = realpathSync(dir)
  let path = root
  for (const part of name.split('/')) {
    path = join(path, part)
    check(!lstatSync(path).isSymbolicLink(), 'INVALID_PATH')
  }
  const rel = relative(root, realpathSync(path)),
    info = lstatSync(path)
  check(!isAbsolute(rel) && !rel.startsWith('..') && info.isFile() && info.size <= max, 'INVALID_PATH')
  return readFileSync(path)
}
function verify(dir: string, f: File) {
  const bytes = input(dir, f.path)
  check(bytes.length === f.bytes && hash(bytes) === f.sha256, 'HASH_MISMATCH')
  return bytes
}
function output(dir: string, name: string, content: string | Buffer) {
  writeFileSync(join(dir, name), content, { flag: 'wx', mode: 0o600 })
  return { path: name, bytes: Buffer.byteLength(content), sha256: hash(content) }
}
export function backup(db: Store, dir: string, isPublic = false) {
  const destination = resolve(dir)
  mkdirSync(destination, { mode: 0o700 })
  mkdirSync(join(destination, 'baselines'))
  const files: File[] = [],
    shown = new Set(
      db
        .rows('candidates')
        .filter((c) => c.visibility === 'published')
        .map((c) => c.id),
    )
  const visible = new Set(ranked(db).flatMap((f) => f.all.map((c) => c.opportunity)))
  for (const table of tables) {
    if (table === 'tokens' || (isPublic && ['imports', 'agents', 'accounts', 'events'].includes(table)))
      continue
    const lines: string[] = []
    for (const r of db.rows(table)) {
      if (isPublic) {
        if ((table === 'candidates' && !shown.has(r.id)) || (table === 'opportunities' && !visible.has(r.id)))
          continue
        if (
          ['reviews', 'activities'].includes(table) &&
          (!visible.has(r.opportunity) ||
            (r.candidate && !shown.has(r.candidate)) ||
            r.hidden ||
            (table === 'reviews' ? r.visibility !== 'published' : !['attempt', 'evidence'].includes(r.kind)))
        )
          continue
      }
      const { payload, ...data } = r
      if (isPublic) {
        delete data.correction
        delete data.claimed_by
      }
      if (table === 'blobs') {
        const raw = gunzipSync(payload!)
        check(hash(raw) === r.id, 'HASH_MISMATCH')
        files.push(output(dir, `baselines/${r.id}.tas`, raw))
      } else if (payload) data.encoded = payload.toString('base64')
      lines.push(JSON.stringify(data))
    }
    files.push(output(dir, table + '.jsonl.gz', gzipSync(lines.join('\n'))))
  }
  output(
    dir,
    'manifest.json',
    JSON.stringify(
      { format: isPublic ? 'atelier.public/1' : 'atelier.backup/1', time: now(), files },
      null,
      2,
    ),
  )
  return files
}
export function restore(db: Store, dir: string) {
  check(
    tables.every((t) => t === 'projects' || !db.data[t].size),
    'DATABASE_NOT_EMPTY',
  )
  const manifest = z
    .object({ format: z.literal('atelier.backup/1'), files: z.array(file) })
    .parse(JSON.parse(input(dir, 'manifest.json').toString()))
  const files = new Map(manifest.files.map((f) => [f.path, f]))
  for (const table of tables) {
    if (table === 'tokens') continue
    const raw = gunzipSync(verify(dir, files.get(table + '.jsonl.gz')!), { maxOutputLength: 268435456 })
    for (const line of raw.toString().split('\n').filter(Boolean)) {
      const { encoded, ...data } = JSON.parse(line)
      if (encoded) data.payload = Buffer.from(encoded, 'base64')
      if (table === 'blobs') data.payload = gzipSync(verify(dir, files.get(`baselines/${data.id}.tas`)!))
      const row = db.put(table, data)
      row.rev = data.rev
    }
  }
  for (const b of db.rows('baselines')) db.base(b)
  for (const c of db.rows('candidates')) if (c.visibility !== 'purged') db.materialize(c)
  return { projects: db.data.projects.size, candidates: db.data.candidates.size, ranked: ranked(db).length }
}

// All dependencies are already checked in-memory manifest entries. No path or URL resolution here.
export function expand(files: Map<string, string>, entry: string) {
  let produced = 0,
    steps = 0
  const stack = new Set<string>(),
    out: string[] = []
  function visit(name: string, from?: string, to?: string) {
    check(!stack.has(name) && stack.size < 12, 'DEPENDENCY_CYCLE')
    const data = files.get(name)
    check(data !== undefined, 'MISSING_DEPENDENCY')
    stack.add(name)
    const lines = data
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((x) => x.trim())
    const index = (label: string) => {
      const found = lines.flatMap((l, i) => (l === '#' + label ? [i] : []))
      check(found.length === 1, 'AMBIGUOUS_LABEL')
      return found[0]
    }
    const start = from ? index(from) : 0,
      end = to ? index(to) : lines.length
    check(end > start)
    const repeat: { start: number; n: number }[] = []
    for (let i = start; i < end; i++) {
      check(++steps <= 400000, 'LIMIT_EXCEEDED')
      const l = lines[i],
        [cmd, ...args] = l.split(/(?:\s*,\s*|\s+)/)
      if (/^Read$/i.test(cmd)) {
        check(args.length >= 1 && args.length <= 3)
        visit(args[0], args[1], args[2])
      } else if (/^Repeat$/i.test(cmd)) {
        check(
          args.length === 1 && /^\d+$/.test(args[0]) && +args[0] > 0 && +args[0] <= 9999 && repeat.length < 8,
          'LIMIT_EXCEEDED',
        )
        repeat.push({ start: i, n: +args[0] })
      } else if (/^EndRepeat$/i.test(cmd)) {
        const r = repeat.at(-1)
        check(r && !args.length)
        if (--r.n) i = r.start
        else repeat.pop()
      } else {
        produced += byteLength(l) + 1
        check(produced <= 2097152, 'LIMIT_EXCEEDED')
        out.push(l)
      }
    }
    check(!repeat.length)
    stack.delete(name)
  }
  visit(entry)
  return parseBase(out.join('\n'))
}
const manifestSchema = z.strictObject({
  format: z.literal('atelier.import/1'),
  source_namespace: safeId,
  batch: safeId,
  license: text(),
  approved: z.boolean(),
  files: z.array(file).max(1000),
  baselines: z.array(
    z.strictObject({
      id: safeId,
      path: z.string(),
      project: safeId,
      ticks: z.int().nonnegative(),
      timing_metric: z.enum(['chapter_time', 'file_time', 'other']),
      environment: text(),
    }),
  ),
})
export function example(dir: string) {
  mkdirSync(dir)
  mkdirSync(join(dir, 'baselines'))
  const tas = '3,R\n2,R,J\n4\n3,L\n',
    b = parseBase(tas)
  const files = [output(dir, 'baselines/vector.tas', tas)]
  const rows: Record<string, any[]> = {
    segments: b.segments.map((s) => ({ ...s, baseline_id: 'base_demo_01', mapping: 'explicit' })),
    opportunities: [
      {
        external_id: 'op01',
        project: '1B-main',
        title: '合成跳跃接续测试',
        visit_id: 'v01',
        tags: ['retention'],
      },
    ],
    candidates: [
      {
        external_id: 'c01',
        opportunity_id: 'op01',
        patch: {
          format: 'atelier.patch/1',
          baseline_id: 'base_demo_01',
          baseline_sha256: b.sha256,
          edits: [
            { segment_id: 's1', start: 3, delete: 2, insert: ['1,J'] },
            { segment_id: 's1', start: 6, delete: 1, insert: [] },
          ],
        },
        advantage_types: ['route'],
        advantage: '改变起跳输入后可能有更好的后续位置。',
        blocker: '下一次接触没有验证，后文尚未测试。',
        source: 'claim',
      },
    ],
    attempts: [
      {
        external_id: 'try01',
        candidate_id: 'c01',
        baseline_id: 'base_demo_01',
        source: 'sim',
        scope: 'room',
        outcome: 'failed',
        method: 'Move jump earlier',
        finding: 'No contact',
      },
    ],
    credits: [{ external_id: 'credit01', candidate_id: 'c01', credit: 'Atelier synthetic fixture' }],
  }
  for (const [type, records] of Object.entries(rows))
    files.push(output(dir, type + '.jsonl', records.map((x) => JSON.stringify(x)).join('\n') + '\n'))
  output(
    dir,
    'manifest.json',
    JSON.stringify(
      {
        format: 'atelier.import/1',
        source_namespace: 'synthetic',
        batch: 'vector',
        license: 'CC0',
        approved: true,
        files,
        baselines: [
          {
            id: 'base_demo_01',
            project: '1B-main',
            path: 'baselines/vector.tas',
            ticks: 12,
            timing_metric: 'chapter_time',
            environment: 'Synthetic / no replay',
          },
        ],
      },
      null,
      2,
    ),
  )
}
export function importer(db: Store, dir: string, owner: string, approval?: string) {
  const m = manifestSchema.parse(JSON.parse(input(dir, 'manifest.json', 1048576).toString()))
  const user = db.get('accounts', owner)
  check(user.role === 'admin' && !user.suspended, 'SCOPE_DENIED', 403)
  const name = m.source_namespace + ':' + m.batch
  if (!approval) {
    const preview = new Store(db.revision)
    for (const t of tables) preview.data[t] = new Map(db.data[t])
    db = preview
  }
  if (approval) check(approval === name && m.approved, 'RIGHTS_REQUIRED')
  const receipts: any[] = [],
    files = new Map<string, string>()
  for (const f of m.files) {
    try {
      check(!files.has(f.path))
      files.set(f.path, new TextDecoder('utf-8', { fatal: true }).decode(verify(dir, f)))
    } catch (e) {
      receipts.push({ file: f.path, line: 0, status: e instanceof Problem ? e.code : 'MISSING_DEPENDENCY' })
    }
  }
  const key = (type: string, id: string) => hash(m.source_namespace + ':' + type + ':' + id)
  const external = (type: string, id: string) => db.find('imports', key(type, id))?.target
  const definitions = new Map<string, any>(),
    validBases = new Set<string>(),
    mapped = new Set<string>()
  const dict = ['segments', 'opportunities', 'candidates', 'attempts', 'credits']
  function processLine(type: string, n: number, raw: string) {
    const item: any = { file: type, line: n }
    receipts.push(item)
    try {
      check(m.approved, 'RIGHTS_REQUIRED')
      const row = JSON.parse(raw),
        id =
          type === 'baselines'
            ? row.id
            : type === 'segments'
              ? `${row.baseline_id}-${row.segment_id}`
              : safeId.parse(row.external_id)
      item.external_id = id
      const ref = key(type, id),
        prior = db.find('imports', ref)
      let digest = hash(JSON.stringify(row)),
        target = ''
      if (type === 'baselines') {
        const base = expand(files, row.path),
          p = db.get('projects', row.project)
        digest = hash(digest + base.sha256)
        const existing = db.find('baselines', id)
        check(!existing || (existing.sha256 === base.sha256 && existing.project === p.id), 'HASH_MISMATCH')
        check(!prior || prior.digest === digest, 'HASH_MISMATCH')
        check(existing, 'MISSING_BASELINE')
        validBases.add(id)
        target = id
      }
      check(!prior || prior.digest === digest, 'HASH_MISMATCH')
      if (type === 'opportunities') {
        const d = z
          .strictObject({
            external_id: safeId,
            project: safeId,
            title: text(4, 96),
            visit_id: safeId,
            tags: z.array(z.enum(tags)).max(6),
          })
          .parse(row)
        definitions.set(id, d)
      }
      if (type === 'segments') {
        check(validBases.has(row.baseline_id), 'MISSING_BASELINE')
        const s = db
          .base(db.get('baselines', row.baseline_id))
          .segments.find((x) => x.segment_id === row.segment_id)
        check(
          s && row.mapping === 'explicit' && Object.entries(s).every(([k, v]) => row[k] === v),
          'MAPPING_REQUIRED',
        )
        mapped.add(id)
        target = row.baseline_id
      }
      if (prior) {
        Object.assign(item, { status: 'duplicate', target: prior.target })
        return
      }
      if (type === 'opportunities') target = id
      if (type === 'candidates') {
        const { external_id, opportunity_id, patch, ...other } = row
        check(patch, 'LEAD_ONLY')
        check(validBases.has(patch.baseline_id), 'MISSING_BASELINE')
        check(
          patch.edits.every((e: any) => mapped.has(patch.baseline_id + '-' + e.segment_id)),
          'MAPPING_REQUIRED',
        )
        const def = definitions.get(opportunity_id)
        check(def && db.get('baselines', patch.baseline_id).project === def.project, 'MISSING_DEPENDENCY')
        const found = db.find('imports', key('family', opportunity_id))
        const body = {
          ...other,
          patch,
          ...(found
            ? { opportunity_id: found.target }
            : { new_opportunity: { title: def.title, tags: def.tags, visit_id: def.visit_id } }),
        }
        const r = submit(db, { user }, body, '', false, true).body
        check('candidate_id' in r, 'DUPLICATE_PRIVATE')
        target = r.candidate_id
        item.status = r.deduplicated ? 'duplicate' : found ? 'family' : 'new'
        Object.assign(item, {
          baseline_id: patch.baseline_id,
          result_sha256: r.result_sha256,
          conversion: 'atelier.patch/1',
        })
        if (!r.deduplicated) {
          const c = db.get('candidates', target)
          db.put('candidates', {
            ...c,
            actor_type: 'tool',
            name: m.source_namespace,
            batch: name,
            external_id,
            license: m.license,
          })
          if (!found)
            db.put('imports', { id: key('family', opportunity_id), target: c.opportunity, batch: name })
        }
      }
      if (type === 'attempts' || type === 'credits') {
        const { external_id, candidate_id, ...values } = row
        const c = db.find('candidates', external('candidates', candidate_id))
        check(c && c.batch === name, 'MISSING_DEPENDENCY')
        if (type === 'attempts') {
          const a = attempt.parse(values)
          check(a.baseline_id === c.baseline && !['disproved', 'improved_chapter'].includes(a.outcome))
          target = db.put('activities', {
            ...a,
            kind: 'attempt',
            baseline: c.baseline,
            actor_type: 'tool',
            name: m.source_namespace,
            owner,
            candidate: c.id,
            opportunity: c.opportunity,
          }).id
        } else target = db.put('candidates', { ...c, source_credit: text().parse(values.credit) }).id
      }
      item.status ??= 'new'
      item.target = target
      db.put('imports', { id: ref, digest, batch: name, target, type })
    } catch (e) {
      item.status = e instanceof Problem ? e.code : 'INVALID_INPUT'
    }
  }
  m.baselines.forEach((b, i) => processLine('baselines', i + 1, JSON.stringify(b)))
  for (const type of dict) {
    const lines = files.get(type + '.jsonl')
    if (!lines && dict.indexOf(type) < 3) receipts.push({ file: type, line: 0, status: 'MISSING_DEPENDENCY' })
    lines?.split(/\r?\n/).forEach((line, i) => {
      if (line) processLine(type, i + 1, line)
    })
  }
  const counts: Record<string, number> = {}
  for (const r of receipts) counts[r.status] = (counts[r.status] || 0) + 1
  if (approval) db.event('import', name, owner, JSON.stringify(counts), { single: true })
  return { batch: name, counts, receipts }
}
export function freezeBaseline(dir: string, id: string) {
  const m = manifestSchema.parse(JSON.parse(input(dir, 'manifest.json').toString()))
  const b = m.baselines.find((x) => x.id === id)
  check(b && m.approved, 'RIGHTS_REQUIRED')
  const files = new Map(m.files.map((f) => [f.path, verify(dir, f).toString()]))
  return { base: expand(files, b.path), metadata: b, source: m.source_namespace + ' ' + m.license }
}
export function batch(db: Store, owner: string, name: string, action: string) {
  const user = db.get('accounts', owner)
  check(user.role === 'admin' && !user.suspended, 'SCOPE_DENIED', 403)
  const items = db.rows('candidates').filter((c) => c.batch === name && c.visibility !== 'purged')
  check(items.length > 0)
  for (const c of items) {
    if (action === 'publish') {
      check(c.visibility === 'pending')
      db.materialize(c)
    }
    db.put('candidates', {
      ...c,
      visibility: action === 'publish' ? 'published' : 'hidden',
      published: c.published || now(),
    })
    db.event(action, c.id, owner, name, { public: true, single: true, opportunity: c.opportunity })
  }
  return { count: items.length }
}
