import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'

export class Problem extends Error {
  constructor(
    public code: string,
    public status = 422,
    public details: Record<string, unknown> = {},
  ) {
    super(code)
  }
}
export function check(
  value: unknown,
  code = 'INVALID_INPUT',
  status = 422,
  details: Record<string, unknown> = {},
): asserts value {
  if (!value) throw new Problem(code, status, details)
}
export const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
export const uid = (prefix: string) => prefix + '_' + randomBytes(9).toString('base64url')
export const now = () => new Date().toISOString()
export const byteLength = (data: unknown) =>
  Buffer.byteLength(typeof data === 'string' ? data : JSON.stringify(data))
export const safeId = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
export const text = (min = 1, max = 600) =>
  z
    .string()
    .trim()
    .refine(
      (s) =>
        [...s].length >= min &&
        [...s].length <= max &&
        !/[\x00-\x08\x0b-\x1f\x7f]|[A-Za-z]:[\\/]|\/(?:Users|home)\//.test(s),
      `Expected ${min}-${max} characters without private paths`,
    )
export const sha = z.string().regex(/^[a-f0-9]{64}$/)
const buttons = 'LRUDJKXCZVGHSON'
const uint = z.int().min(0)
export const patchSchema = z.strictObject({
  format: z.literal('atelier.patch/1'),
  baseline_id: safeId,
  baseline_sha256: sha,
  edits: z
    .array(
      z.strictObject({
        segment_id: safeId,
        start: uint.min(1),
        delete: uint.max(4096),
        insert: z.array(z.string().max(128)).max(1024),
      }),
    )
    .min(1)
    .max(32),
})
export type Patch = z.infer<typeof patchSchema>
export type Segment = {
  segment_id: string
  visit_id: string
  room: string
  start: number
  length: number
  editable: boolean
  reason?: string
}
type Block = { control: string } | { segment: Segment; frames: string[] }
export function run(line: string, field = 'line') {
  const invalid = { field, limit: 128 }
  check(
    typeof line === 'string' && line.length <= 128 && /^[ -~]+$/.test(line),
    'INVALID_INPUT',
    422,
    invalid,
  )
  const [n, ...tokens] = line.trim().toUpperCase().split(',')
  check(/^\d+$/.test(n), 'UNSUPPORTED_COMMAND', 422, invalid)
  check(+n >= 1 && +n <= 9999, 'INVALID_INPUT', 422, invalid)
  let mask = 0,
    analog = ''
  for (let i = 0; i < tokens.length; i++) {
    const k = tokens[i]
    if (k === 'F') {
      const axis = tokens.slice(i + 1)
      check(axis.length === 1 || axis.length === 2, 'INVALID_INPUT', 422, invalid)
      analog =
        ',F,' +
        axis
          .map((s, j) => {
            check(/^\d{1,16}(?:\.\d{1,8})?$/.test(s), 'INVALID_INPUT', 422, invalid)
            const [a, b = ''] = s.split('.'),
              f = b.replace(/0+$/, '')
            check(j === 0 ? +a < 360 : +a === 0 || (+a === 1 && !f), 'INVALID_INPUT', 422, invalid)
            return String(+a) + (f ? '.' + f : '')
          })
          .join(',')
      break
    }
    const at = buttons.indexOf(k)
    check(k.length === 1 && at >= 0 && !(mask & (1 << at)), 'INVALID_INPUT', 422, invalid)
    mask |= 1 << at
  }
  check((mask & 3) !== 3 && (mask & 12) !== 12 && !(analog && mask & 15), 'INVALID_INPUT', 422, invalid)
  return { n: +n, mask, analog, key: keys(mask) + analog }
}
function keys(mask: number) {
  return [...buttons].map((k, i) => (mask & (1 << i) ? ',' + k : '')).join('')
}
export function compress(frames: string[]) {
  const lines: string[] = []
  for (let i = 0, j = 0; i < frames.length; i = j) {
    j = i + 1
    while (j < frames.length && j - i < 9999 && frames[j] === frames[i]) j++
    lines.push(String(j - i) + frames[i])
  }
  return lines
}
const declaration = /^(?:#\s*)?(?:ChapterTime|FileTime|Time|Completed?|Finish|RecordCount)\s*:/i
export function parseBase(raw: string) {
  check(byteLength(raw) <= 2097152, 'LIMIT_EXCEEDED', 413, { limit: 2097152 })
  const blocks: Block[] = [],
    segments: Segment[] = [],
    declarations: string[] = []
  let room = 'unknown',
    visit = 0,
    count = 0,
    locked = '',
    active: string[] | undefined
  for (const [i, l] of raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .entries()) {
    const line = l.trim(),
      field = `line ${i + 1}`
    if (!line) continue
    check(!/[\0-\x1f\x7f]/.test(line) && line.length <= 512, 'INVALID_INPUT', 422, { field })
    if (/^\d/.test(line)) {
      // Preserve legacy baseline-only feather holds exactly. Candidates must
      // still supply a numeric angle, and may not replace the ambiguous run.
      const legacy = /^([1-9]\d{0,3}),F,$/.exec(line)
      const { key, n } = legacy ? { key: ',F,', n: Number(legacy[1]) } : run(line, field)
      if (legacy) active = undefined
      check(count + n <= 200000, 'LIMIT_EXCEEDED', 413, { field, limit: 200000 })
      if (!active) {
        if (!visit) visit = 1
        const segment: Segment = {
          room,
          visit_id: `v${String(visit).padStart(2, '0')}`,
          segment_id: `s${segments.length + 1}`,
          start: count + 1,
          length: 0,
          editable: !locked && !legacy,
          reason: locked || (legacy ? 'Legacy feather' : undefined),
        }
        segments.push(segment)
        check(segments.length <= 8192, 'LIMIT_EXCEEDED', 413, { limit: 8192 })
        active = []
        blocks.push({ segment, frames: active })
      }
      segments.at(-1)!.length += n
      count += n
      for (let j = 0; j < n; j++) active.push(key)
      if (legacy) active = undefined
      continue
    }
    active = undefined
    const marker = line.match(/^#(?:lvl_|room\s+)([\w.-]{1,64})(?:\s+\(\d+\))?$/i)
    if (marker) {
      room = marker[1]
      visit++
    } else if (declaration.test(line)) declarations.push(line)
    else if (/^StunPause$/i.test(line)) {
      check(!locked)
      locked = 'StunPause'
    } else if (/^EndStunPause$/i.test(line)) {
      check(locked === 'StunPause')
      locked = ''
    } else if (
      /^SkipInput(?:[ ,]+\d+)?$/i.test(line) ||
      (locked === 'StunPause' && /^SkipInput,\d+,\d+$/i.test(line))
    ) {
      if (locked !== 'StunPause') locked = 'SkipInput'
    } else
      check(
        /^(?:#[^;]*|console\s+load(?:[abc])?\s+[\w.-]+(?:\s+[\w.-]+){0,3}|console (?:hard|rmx2) [1-9]|console hearts (?:4|15|23)|AnalogMode[ ,]+(?:Ignore|Circle|Square|Precise)|\*\*\*\d*)$/i.test(
          line,
        ),
        'UNSUPPORTED_COMMAND',
        422,
        { field },
      )
    blocks.push({ control: line })
  }
  check(count && locked !== 'StunPause', 'INVALID_INPUT')
  const canonical =
    blocks.flatMap((b) => ('control' in b ? [b.control] : compress(b.frames))).join('\n') + '\n'
  check(byteLength(canonical) <= 2097152, 'LIMIT_EXCEEDED', 413, { limit: 2097152 })
  return { canonical, sha256: hash(canonical), segments, blocks, input_count: count, declarations }
}
export type Base = ReturnType<typeof parseBase>
export function apply(base: Base, data: unknown) {
  const patch = patchSchema.parse(data)
  check(base.sha256 === patch.baseline_sha256, 'HASH_MISMATCH', 409)
  const edits: Patch['edits'] = [],
    diff: any[] = []
  let ins = 0,
    del = 0,
    lines = 0,
    last = 0,
    end = 0
  for (const [i, e] of patch.edits.sort((a, b) => a.start - b.start).entries()) {
    const field = `edits.${i}`
    const s = base.segments.find((s) => s.segment_id === e.segment_id)
    check(s, 'ANCHOR_REQUIRED', 422, { field })
    check(
      s.editable && e.start >= s.start && e.start + e.delete <= s.start + s.length,
      'PROTECTED_RANGE',
      422,
      { field },
    )
    check(e.start !== last && e.start >= end, 'EDIT_OVERLAP', 422, { field })
    last = e.start
    end = e.start + e.delete
    del += e.delete
    lines += e.insert.length
    check(lines <= 1024 && del <= 4096, 'LIMIT_EXCEEDED', 413, { field, lines: 1024, deleted: 4096 })
    check(e.delete || e.insert.length, 'NO_CHANGE', 422, { field })
    const newKeys = e.insert.flatMap((l, j) => {
      const r = run(l, `${field}.insert.${j}`)
      ins += r.n
      check(ins <= 4096, 'LIMIT_EXCEEDED', 413, { field, inserted: 4096 })
      return Array<string>(r.n).fill(r.key)
    })
    const block = base.blocks.find((b) => 'segment' in b && b.segment === s)!
    if (!('frames' in block)) throw new Problem('INVALID_INPUT')
    const start = e.start - s.start,
      old = block.frames.slice(start, start + e.delete)
    let a = 0,
      b = 0
    while (a < Math.min(old.length, newKeys.length) && old[a] === newKeys[a]) a++
    while (b < Math.min(old.length, newKeys.length) - a && old.at(-1 - b) === newKeys.at(-1 - b)) b++
    if (a + b === old.length && old.length === newKeys.length) continue
    const change = {
      segment_id: s.segment_id,
      start: e.start + a,
      delete: e.delete - a - b,
      frames: newKeys.slice(a, newKeys.length - b),
    }
    const prev = diff.at(-1)
    if (prev && prev.start === change.start && prev.segment_id !== change.segment_id)
      throw new Problem('EDIT_OVERLAP', 422, { field })
    if (prev && prev.segment_id === s.segment_id && prev.start + prev.delete === change.start) {
      prev.frames.push(...change.frames)
      prev.delete += change.delete
    } else diff.push(change)
  }
  check(diff.length, 'NO_CHANGE')
  let changed = false
  const output = base.blocks.flatMap((block) => {
    if ('control' in block)
      return declaration.test(block.control) ||
        /^#\s*(?:completed?|finished?|clear(?:ed)?|已完成|通关)(?:\s|$|:)/i.test(block.control)
        ? []
        : [block.control]
    const { frames, segment } = block,
      next = frames.slice()
    for (const e of diff.filter((e) => e.segment_id === segment.segment_id).reverse()) {
      const p = e.start - segment.start
      next.splice(p, e.delete, ...e.frames)
      e.before = compress(frames.slice(p, p + e.delete))
      e.prefix = compress(frames.slice(0, p)).slice(-8)
      e.suffix = compress(frames.slice(p + e.delete)).slice(0, 8)
      e.insert = compress(e.frames)
      delete e.frames
      Object.assign(e, { visit_id: segment.visit_id, room: segment.room })
    }
    check(next.length, 'PROTECTED_RANGE', 422, { segment: segment.segment_id })
    changed ||= next.length !== frames.length || next.some((v, i) => v !== frames[i])
    return compress(next)
  })
  check(changed, 'NO_CHANGE')
  check(base.input_count + ins - del <= 200000 && ins - del + base.input_count > 0, 'LIMIT_EXCEEDED', 413, {
    limit: 200000,
  })
  for (const { segment_id, start, delete: count, insert } of diff)
    edits.push({ segment_id, start, delete: count, insert })
  const tas = output.join('\n') + '\n'
  return {
    tas,
    diff,
    normalized_patch: { ...patch, edits },
    result_sha256: hash(tas),
    input_delta: ins - del,
    lead_ticks: null,
    input_count: base.input_count + ins - del,
    affected_segments: [...new Set(edits.map((e) => e.segment_id))],
  }
}

export function encode(edits: Patch['edits']) {
  const buf = [1, edits.length]
  function write(n: number) {
    while (n >= 128) {
      buf.push((n % 128) + 128)
      n = Math.floor(n / 128)
    }
    buf.push(n)
  }
  let cursor = 0
  for (const e of edits) {
    write(+e.segment_id.slice(1))
    write(e.start - cursor)
    cursor = e.start
    write(e.delete)
    write(e.insert.length)
    for (const line of e.insert) {
      const { n, mask, analog } = run(line)
      write(n)
      write(mask + (analog ? 32768 : 0))
      if (analog) buf.push(analog.length, ...Buffer.from(analog))
    }
  }
  return Buffer.from(buf)
}
export function decode(buf: Buffer): Patch['edits'] {
  let i = 0,
    start = 0
  function read() {
    let n = 0,
      m = 1
    for (;;) {
      check(i < buf.length && m < 2 ** 32)
      const x = buf[i++]
      n += (x % 128) * m
      if (x < 128) return n
      m *= 128
    }
  }
  check(read() === 1)
  const count = read()
  check(count <= 32)
  const result = Array.from({ length: count }, () => {
    const segment_id = `s${read()}`
    start += read()
    const del = read(),
      len = read()
    check(len <= 1024)
    const insert = Array.from({ length: len }, () => {
      const n = read(),
        mask = read()
      let axis = ''
      if (mask & 32768) {
        const l = read()
        axis = buf.toString('ascii', i, i + l)
        i += l
      }
      return String(n) + keys(mask) + axis
    })
    return { segment_id, start, delete: del, insert }
  })
  check(i === buf.length)
  return result
}
