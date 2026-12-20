import assert from 'node:assert/strict'
import { test } from 'node:test'
import { align, calls } from '../scripts/review.js'

const source = (rows: string[]) => `export const x = [\n${rows.join(',\n')}\n]`

test('review: extracts t() pairs, including template literals and line numbers', () => {
  const found = calls(
    'a.tsx',
    source(["t('提交', 'Submit')", 't(`${n} 个`, `${n} items`)', 't(a, b)', "label('x')"]),
  )
  assert.deepEqual(
    found.map((c) => [c.line, c.zh, c.en]),
    [
      [2, ['提交'], ['Submit']],
      [3, ['', { hole: 'n' }, ' 个'], ['', { hole: 'n' }, ' items']],
    ],
  )
})

test('review: pairs changed strings and reports added and removed ones', () => {
  const before = calls(
    'a.tsx',
    source(["t('候选', 'Candidates')", "t('变体', 'Variants')", "t('报解', 'Solutions')", "t('旧', 'Old')"]),
  )
  const after = calls(
    'a.tsx',
    source([
      "t('候选', 'Candidates')",
      "t('改法', 'Variants')",
      "t('跑通', 'Results')",
      "t('新', 'New')",
      "t('再新', 'Newer')",
    ]),
  )
  const pairs = align(before, after).map(([a, b]) => [a?.zh[0] ?? null, b?.zh[0] ?? null])
  assert.deepEqual(pairs, [
    ['变体', '改法'],
    ['报解', '跑通'],
    ['旧', '新'],
    [null, '再新'],
  ])
  assert.deepEqual(
    align(before, before.slice(0, 2)).map(([a, b]) => [a?.zh[0] ?? null, b?.zh[0] ?? null]),
    [
      ['报解', null],
      ['旧', null],
    ],
  )
})
