import { z } from 'zod'
import { byteLength, patchSchema, safeId as id, sha, text } from './core.js'
export const tags = [
  'retention',
  'corner',
  'boost',
  'resource',
  'phase',
  'binding',
  'cross_room',
  'rewrite',
] as const
export const advantages = [
  'position',
  'velocity',
  'resource',
  'contact',
  'earlier_exit',
  'rejoin',
  'route',
  'other',
] as const
export const scopes = ['candidate:write', 'review:write', 'attempt:write', 'discussion:write'] as const
export const profile = z.strictObject({
  name: z.string().regex(/^[\p{L}\p{N}_-]{2,32}$/u),
  display_name: text(1, 64).optional(),
  notifications: z.boolean(),
})
export const sources = ['claim', 'sim', 'native'] as const
export const ranges = ['point', 'segment', 'room', 'chapter'] as const
export const outcomes = [
  'failed',
  'partial',
  'tied',
  'improved_local',
  'improved_chapter',
  'disproved',
  'inconclusive',
] as const
const str = text().optional(),
  num = z.int().nonnegative(),
  decimal = z.string().regex(/^-?\d{1,12}(\.\d{1,16})?$/)
const point = z.strictObject({
  input: num.min(1).optional(),
  observed_input: num.optional(),
  x: decimal.optional(),
  y: decimal.optional(),
  vx: decimal.optional(),
  vy: decimal.optional(),
  dashes: num.optional(),
  state: str,
  facing: str,
  stamina: decimal.optional(),
  crouch: z.boolean().optional(),
  clock: num.optional(),
})
const keyPoint = z
  .strictObject({
    kind: z.enum(['peak', 'loss', 'gate', 'death', 'rejoin', 'exit']),
    visit_id: id,
    basis: z.enum(['room', 'chapter', 'input', 'observed_input']),
    clock: num.optional(),
    position_space: z.enum(['world', 'room']).optional(),
    old: point,
    new: point,
    source: z.enum(sources),
    scope: z.enum(ranges),
    notes: str,
    entity: str,
    updates: num.optional(),
  })
  .refine(
    (k) =>
      k.clock !== undefined ||
      k.old.input !== undefined ||
      k.old.observed_input !== undefined ||
      k.old.clock !== undefined,
  )
const details = {
  advantage: text(8),
  blocker: text(8),
  next_step: str,
  tested_until: str,
  advantage_types: z.array(z.enum(advantages)).min(1).max(8),
  source: z.enum(sources),
  scope: z.enum(ranges).optional(),
  key_points: z
    .array(keyPoint)
    .max(4)
    .refine((v) => byteLength(v) <= 8192)
    .optional(),
  assisted: z.boolean().optional(),
  model: text(1, 128).optional(),
  tool: text(1, 128).optional(),
  effort: str,
  budget: str,
}
export const submission = z
  .strictObject({
    ...details,
    new_opportunity: z
      .strictObject({ title: text(4, 96), visit_id: id, tags: z.array(z.enum(tags)).max(6) })
      .optional(),
    opportunity_id: id.optional(),
    parent_candidate_id: id.nullish(),
    patch: patchSchema,
  })
  .refine((v) => !!v.new_opportunity !== !!v.opportunity_id)
export const correction = z.strictObject({ advantage: text(8), blocker: text(8), next_step: str })
const version = { baseline_id: id }
export const review = z.strictObject({
  ...version,
  candidate_id: id.optional(),
  grade: z.enum(['S', 'A', 'B', 'C', 'D']),
  reason: text(8),
  basis: z.enum(['inspection', 'attempted', 'replayed', 'other']),
  effort_hint: str,
  direction: str,
  attempt_id: id.optional(),
  input: num.optional(),
  model: str,
})
const observation = { ...version, source: z.enum(sources), scope: z.enum(ranges) }
export const attempt = z.strictObject({
  ...observation,
  method: text(),
  finding: text(),
  outcome: z.enum(outcomes),
  not_tried: str,
  divergence: str,
  retained: str,
  cost: str,
  changed_range: str,
  successor_id: id.optional(),
  evidence_id: id.optional(),
  baseline_ticks: num.optional(),
  result_ticks: num.optional(),
  result_sha256: sha.optional(),
})
const metric = z.enum(['chapter_time', 'file_time', 'other'])
export const evidence = z.strictObject({
  ...observation,
  conclusion: text(),
  url: z
    .url({ protocol: /^https$/ })
    .max(512)
    .optional(),
  receipt: text()
    .refine((v) => byteLength(v) <= 1024)
    .optional(),
  tool_version: str,
  baseline_sha256: sha.optional(),
  result_sha256: sha.optional(),
  solution: z.boolean().optional(),
  timing_metric: metric.optional(),
  ticks: num.optional(),
  ruleset: id.optional(),
  complete: z.boolean().optional(),
  deaths: num.optional(),
  collectibles: str,
})
export const comment = z.strictObject({
  body: text(),
  reply_to: id.optional(),
  target: id.optional(),
  input: num.optional(),
})
export const work = z.strictObject({ direction: text(), hours: num.min(1).max(168).default(72) })
export const flag = z.strictObject({
  target: id,
  kind: z.enum(['archive', 'report', 'appeal']),
  reason: z.enum(['duplicate', 'outdated', 'invalid', 'unsafe', 'spam', 'rights', 'other']),
  body: text(),
  duplicate_id: id.optional(),
})
export const agent = z.strictObject({
  name: text(1, 48),
  type: z.enum(['ai', 'tool']),
  model: text(1, 128).optional(),
  scopes: z.array(z.enum(scopes)).min(1).max(4),
  map: id.optional(),
  category: id.optional(),
  days: num.min(1).max(365).default(30),
})
export const release = z.strictObject({
  project: id,
  current_id: id.nullable(),
  script: z.string().optional(),
  rollback_id: id.optional(),
  environment: text(),
  timing_metric: metric,
  ticks: num,
  source: text(),
  reason: str,
  rights: z.literal(true),
  rules: z.literal(true),
  usable: z.literal(true),
  confirm: z.boolean().optional(),
  adopt: id.optional(),
})
export const decision = z.strictObject({
  target: id,
  action: z.enum([
    'approve',
    'reject',
    'request',
    'hide',
    'restore',
    'archive',
    'invalid',
    'superseded',
    'reopen',
    'merge',
    'split',
    'represent',
    'reviewed',
    'disputed',
    'claim',
    'resolve',
    'purge',
    'trust',
    'untrust',
    'admit',
    'suspend',
    'resume',
    'moderator',
    'contributor',
    'admin',
  ]),
  reason: text(),
  related: id.optional(),
  local: z.union([z.literal(0), z.literal(8), z.literal(16), z.literal(24)]).optional(),
  resources: z.union([z.literal(0), z.literal(5), z.literal(10)]).optional(),
  persistence: z.union([z.literal(0), z.literal(6), z.literal(12)]).optional(),
  reproduced: z.boolean().optional(),
  confirm: z.boolean().optional(),
  map: id.optional(),
})
