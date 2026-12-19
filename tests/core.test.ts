import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBase, apply, encode, decode, run } from '../server/core.js'
import { rank } from '../server/rank.js'
import type { Row } from '../server/store.js'
test('AT06 multi-room edit, original bytes stay stable across reapplication', () => {
  const base = parseBase('#lvl_01\n5,R\n#lvl_01b\n4,L\n# Completed\nFileTime: 10')
  const original = base.canonical
  const result = apply(base, {
    ...patch(edit(7, 2, ['2,J'], 's2'), edit(3, 1, ['5,V'])),
    baseline_sha256: base.sha256,
  })
  assert.equal(result.tas, '#lvl_01\n2,R\n5,V\n2,R\n#lvl_01b\n1,L\n2,J\n1,L\n')
  assert.equal(base.canonical, original)
  assert.equal(apply(base, result.normalized_patch).result_sha256, result.result_sha256)
})
const b = parseBase('3,R\r\n2,J,R\r\n4\r\n3,L')
const edit = (start: number, n: number, insert: string[], segment_id = 's1') => ({
  start,
  delete: n,
  insert,
  segment_id,
})
const patch = (...edits: any[]) => ({
  format: 'atelier.patch/1',
  baseline_id: 'base_demo_01',
  baseline_sha256: b.sha256,
  edits,
})
test('AT04 vector + independent input clock', () => {
  assert.equal(b.sha256, '49b95883e5f63840bb3ebb52feb53d9b82713fe6464533b3342b12509ee9ed48')
  for (const edits of [
    [edit(3, 2, ['1,J']), edit(6, 1, [])],
    [edit(6, 1, []), edit(2, 3, ['1,r', '1,J'])],
  ]) {
    const r = apply(b, patch(...edits))
    assert.equal(r.result_sha256, '556d5569412bbd2f9bae8eb7972925f35e6669c3409608378374b12bd4cd4201')
    assert.equal(r.tas, '2,R\n1,J\n1,R,J\n3\n3,L\n')
    assert.deepEqual([r.input_count, r.input_delta, r.lead_ticks], [10, -2, null])
    assert.deepEqual(decode(encode(r.normalized_patch.edits)), r.normalized_patch.edits)
  }
})
test('AT06 visits, protected ranges and lossless axis', () => {
  const base = parseBase('#lvl_01\n2,J\nStunPause\n1\nEndStunPause\n#lvl_01\n4\nChapterTime: 1')
  const doEdit = (...edits: any[]) => apply(base, { ...patch(...edits), baseline_sha256: base.sha256 })
  const r = doEdit(edit(3, 0, ['2,F,000.10000001,0']), edit(5, 1, [], 's3'))
  assert.equal(r.tas, '#lvl_01\n2,J\n2,F,0.10000001,0\nStunPause\n1\nEndStunPause\n#lvl_01\n3\n')
  assert.deepEqual(decode(encode(r.normalized_patch.edits)), r.normalized_patch.edits)
  assert.deepEqual(
    r.diff.map((d) => d.visit_id),
    ['v01', 'v02'],
  )
  assert.throws(() => doEdit(edit(3, 1, [], 's2')), /PROTECTED/)
  assert.throws(() => doEdit(edit(2, 2, [])), /PROTECTED/)
})
test('AT07 no commands, unsupported keys, overlap, excessive runs or spoofed attributes', () => {
  for (const s of [
    'Read foo',
    'console load 1',
    '2,F,360',
    '2,F,3,1.00000001',
    '1,F,1e2',
    '2,R,L',
    '2,A',
    '2,J,J',
    '2,',
    '1\n',
    '2'.repeat(140),
  ])
    assert.throws(() => run(s))
  assert.throws(() => apply(b, patch(edit(1, 1, ['4097']))), /LIMIT/)
  assert.throws(() => apply(b, patch(edit(1, 2, []), edit(2, 0, ['1']))), /OVERLAP/)
  assert.throws(() => apply(b, { ...patch(edit(2, 1, [])), owner: 'fake' }))
  assert.throws(() => parseBase('Unsafe\n1'))
})
test('AT06 AT07 reviewed B/C starts, pause commands and legacy feather spans stay baseline-only', () => {
  const text =
    'console hearts 15\nconsole hard 9\n#lvl_01\n3,R\nStunPause\nSkipInput,3,1\n2,J\nEndStunPause\n2,F,\n1,L\n'
  const base = parseBase(text)
  assert.equal(base.canonical, text)
  assert.deepEqual(
    base.segments.map((s) => s.editable),
    [true, false, false, true],
  )
  assert.equal(parseBase('console rmx2 6\n1,J').input_count, 1)
  assert.throws(() => parseBase('console clrsav\n1'), /UNSUPPORTED_COMMAND/)
  assert.throws(() => parseBase('SkipInput,3,1\n1'), /UNSUPPORTED_COMMAND/)
  assert.throws(() => run('2,F,'))
  assert.throws(
    () => apply(base, { ...patch(edit(6, 1, ['1,J'], 's3')), baseline_sha256: base.sha256 }),
    /PROTECTED_RANGE/,
  )
})
test('AT11 priority-v1 and owner override', () => {
  const votes: Row[] = [],
    score = (n: number) => rank(n, votes, new Set(['author']), new Map())
  assert.equal(score(29).P, 40.55)
  const vote = (owner: string, grade: string, agent?: string) =>
    votes.push({ id: 'r' + votes.length, time: '', rev: 1, visibility: 'published', owner, agent, grade })
  vote('one', 'S')
  vote('two', 'D', 'a')
  assert.equal(score(75).P, 67.95)
  vote('two', 'S', 'b')
  assert.equal(score(75).P, 68.85)
  vote('two', 'B')
  vote('author', 'S')
  assert.equal(score(75).P, 68)
  assert.equal(score(75).counts.excluded, 3)
})
