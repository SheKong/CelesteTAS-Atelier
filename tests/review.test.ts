import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { align, before, calls } from '../scripts/review.js'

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

test('review: builds the interface of a base commit under /__before/, without the old highlighter', async () => {
  const root = mkdtempSync(join(tmpdir(), 'atelier-review-'))
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {
        stdio: ['ignore', 'pipe', 'ignore'],
        encoding: 'utf8',
      })
    mkdirSync(join(root, 'src'))
    writeFileSync(
      join(root, 'index.html'),
      '<div id="root"></div><script type="module" src="/src/main.ts"></script>',
    )
    writeFileSync(
      join(root, 'src/main.ts'),
      "import data from 'virtual:atelier-changes'\nimport('./review.js').then((m) => m.start())\ndocument.title = 'old ' + data.base",
    )
    writeFileSync(join(root, 'src/review.ts'), "export const start = () => console.log('OLD HIGHLIGHTER')")
    git('init', '-q')
    git('add', '.')
    // Not signed: the test must not depend on the developer's signing setup.
    git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'base')
    const base = git('rev-parse', 'HEAD').trim()
    writeFileSync(join(root, 'src/main.ts'), "document.title = 'new'")
    const out = await before(root, base)
    assert.match(readFileSync(join(out, 'index.html'), 'utf8'), /src="\/__before\/assets\/[^"]+\.js"/)
    const built = readdirSync(join(out, 'assets'))
      .map((f) => readFileSync(join(out, 'assets', f), 'utf8'))
      .join('\n')
    assert.ok(built.includes('old ') && !built.includes('OLD HIGHLIGHTER'))
    assert.equal(await before(root, base), out)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
})
